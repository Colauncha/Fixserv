import crypto from "crypto";
import {
  redis,
  connectRedis,
  BadRequestError,
} from "@fixserv-colauncha/shared";

// Tune these here
const OTP_TTL_SECONDS = 10 * 60; // code is valid for 10 minutes
const MAX_ATTEMPTS = 5; // wrong guesses allowed per code
const RESEND_COOLDOWN_SECONDS = 60; // minimum gap between sends

const otpKey = (email: string) => `email_otp:${email}`;
const attemptsKey = (email: string) => `email_otp_attempts:${email}`;
const cooldownKey = (email: string) => `email_otp_cooldown:${email}`;

export class EmailOtpService {
  private async client() {
    await connectRedis();
    if (!redis) throw new Error("Redis is not initialised");
    return redis;
  }

  // HMAC (not a plain hash): the code space is small, so the secret matters
  private hash(email: string, otp: string): string {
    const secret = process.env.OTP_SECRET || process.env.JWT_KEY!;
    return crypto
      .createHmac("sha256", secret)
      .update(`${email}:${otp}`)
      .digest("hex");
  }

  // Generates a new code, replaces any previous one, resets attempts
  async issue(email: string): Promise<{ otp: string }> {
    const client = await this.client();

    // randomInt is cryptographically secure; padStart keeps leading zeros
    const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");

    await client.set(otpKey(email), this.hash(email, otp), {
      EX: OTP_TTL_SECONDS,
    });
    await client.del(attemptsKey(email));
    await client.set(cooldownKey(email), "1", { EX: RESEND_COOLDOWN_SECONDS });

    // if (process.env.NODE_ENV !== "production") {
    //   console.log(`[dev] Verification code for ${email}: ${otp}`);
    // }

    return { otp };
  }

  // Seconds until another code may be sent (0 = allowed now)
  async cooldownRemaining(email: string): Promise<number> {
    const client = await this.client();
    const ttl = await client.ttl(cooldownKey(email));
    return ttl > 0 ? ttl : 0;
  }

  // Throws BadRequestError if the code is wrong, expired or attempts are used up
  async verify(email: string, otp: string): Promise<void> {
    const client = await this.client();

    const stored = await client.get(otpKey(email));
    if (!stored) {
      throw new BadRequestError(
        "This code has expired or was never requested. Please request a new one.",
      );
    }

    const attempts = await client.incr(attemptsKey(email));
    if (attempts === 1) {
      await client.expire(attemptsKey(email), OTP_TTL_SECONDS);
    }
    if (attempts > MAX_ATTEMPTS) {
      await this.clear(email);
      throw new BadRequestError(
        "Too many incorrect attempts. Please request a new code.",
      );
    }

    const expected = Buffer.from(stored);
    const actual = Buffer.from(this.hash(email, otp));
    const matches =
      expected.length === actual.length &&
      crypto.timingSafeEqual(expected, actual);

    if (!matches) {
      const left = MAX_ATTEMPTS - attempts;
      throw new BadRequestError(
        `Invalid code. ${left} attempt${left === 1 ? "" : "s"} left.`,
      );
    }

    await this.clear(email); // single use
  }

  private async clear(email: string): Promise<void> {
    const client = await this.client();
    await client.del([otpKey(email), attemptsKey(email)]);
  }
}
