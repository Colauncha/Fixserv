// =====================================================================
// Money rules for the wallet screens — change numbers here only.
//
// Three places a user's money can be:
//   • Fixserv wallet  (wallet.balance)          — spend on bookings. Top-ups,
//                                                 refunds, fixpoint redemptions
//                                                 and money from other people land here.
//   • Earnings        (wallet.earningsBalance)  — artisan's released job money
//                                                 (95%). Withdraw to bank, move to
//                                                 the Fixserv wallet, or send.
//   • SafePay         (escrow, WalletTransactionModel status LOCKED)
//                     — client money held for a booked job. Client side it is
//                       wallet.lockedBalance; artisan side it shows as
//                       "In SafePay" until the client confirms (or 24h pass),
//                       then it is released into Earnings.
// =====================================================================

export const PLATFORM_FEE_RATE = 0.05; // Fixserv keeps 5% of each job

// Withdraw to bank (from Earnings)
export const WITHDRAWAL = {
  MIN_AMOUNT: 100,
  FREE_PER_DAY: 3, // "You can make 3 free withdrawals a day" (hard cap for now)
  MAX_PAYOUT_ACCOUNTS: 3,
};

// Friday auto-withdraw of all Earnings to the default bank account
export const AUTO_PAYOUT = {
  WEEKDAY: 5, // 0 = Sunday ... 5 = Friday
  HOUR: 10, // 10:00 Lagos time
  MIN_AMOUNT: 1000, // skip tiny balances
};

// Send money to another Fixserv user (instant, can't be reversed)
export const TRANSFER = {
  MIN_AMOUNT: 100,
  MAX_AMOUNT: 200000,
  DAILY_LIMIT: 500000,
};

// Fixpoints: 500 pts = ₦1,000, 1,000 pts = ₦2,000  →  ₦2 per point
export const FIXPOINTS = {
  NAIRA_PER_POINT: 2,
  REDEEM_STEP: 500, // redeem in blocks of 500 pts (minimum 500)
};

export const FIXPOINTS_REWARDS = {
  SIGNUP_BONUS: 200,
  VERIFICATION_BONUS: 100,
  REFERRAL_REWARD: 150, // "Invite friends · earn 150 each"
  PROFILE_COMPLETION_BONUS: 100,
  FIRST_BOOKING_BONUS: 100,
  FIRST_FEEDBACK_BONUS: 50,
};

// Monthly referral leaderboard — bonus points for the top 3 (paid on the 1st)
export const LEADERBOARD_BONUS = [1000, 500, 250];

export const LAGOS_TZ = "Africa/Lagos";

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function fixpointsWorth(points: number): number {
  return points * FIXPOINTS.NAIRA_PER_POINT;
}

// What the artisan actually receives for a job of `gross`
export function artisanShare(gross: number): { fee: number; net: number } {
  const fee = roundMoney(gross * PLATFORM_FEE_RATE);
  return { fee, net: roundMoney(gross - fee) };
}

// Lagos wall-clock parts (Nigeria has no DST, UTC+1)
export function lagosNow(date = new Date()) {
  const lagos = new Date(date.getTime() + 60 * 60 * 1000);
  return {
    year: lagos.getUTCFullYear(),
    month: lagos.getUTCMonth() + 1, // 1-12
    day: lagos.getUTCDate(),
    weekday: lagos.getUTCDay(),
    hour: lagos.getUTCHours(),
    dateKey: lagos.toISOString().slice(0, 10), // YYYY-MM-DD (Lagos)
  };
}

// Start of today in Lagos, as a UTC Date
export function startOfLagosDay(date = new Date()): Date {
  const { dateKey } = lagosNow(date);
  return new Date(`${dateKey}T00:00:00+01:00`);
}

// "2026-11" → { start, end } UTC dates of that Lagos month
export function lagosMonthRange(monthKey: string): { start: Date; end: Date } {
  const [y, m] = monthKey.split("-").map(Number);
  const start = new Date(`${y}-${String(m).padStart(2, "0")}-01T00:00:00+01:00`);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const end = new Date(`${ny}-${String(nm).padStart(2, "0")}-01T00:00:00+01:00`);
  return { start, end };
}

export function monthKeyOf(date = new Date()): string {
  const { year, month } = lagosNow(date);
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function previousMonthKey(date = new Date()): string {
  const { year, month } = lagosNow(date);
  const y = month === 1 ? year - 1 : year;
  const m = month === 1 ? 12 : month - 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}
