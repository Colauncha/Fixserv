import { IEmailService } from "./emailService";

import { BadRequestError } from "@fixserv-colauncha/shared";
import transporter from "../../config/emailConfig";

export class EmailService implements IEmailService {
  async sendPasswordResetEmail(email: string, token: string): Promise<void> {
    // const resetUrl = `${process.env.BASE_URL}/api/admin/reset-password?token=${token}`;
    const resetUrl = `${process.env.FIXSERV_FRONTEND}/reset-password?token=${token}`;

    console.log("from email service", resetUrl);
    try {
      await transporter.sendMail({
        from: `"FixServ Support" <${process.env.MAIL_USERNAME}>`,
        to: email,
        subject: "Reset your FixServ password",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="text-align: center; margin-bottom: 30px;">
              <h1 style="color: #dc3545; margin: 0;">FixServ</h1>
            </div>
            
            <h2 style="color: #333; text-align: center;">Password Reset Request</h2>
            <p style="font-size: 16px; line-height: 1.6;">
              You requested a password reset for your FixServ account.
            </p>
            
            <div style="text-align: center; margin: 40px 0;">
              <a href="${resetUrl}" 
                 style="background-color: #dc3545; color: white; padding: 15px 35px; 
                        text-decoration: none; border-radius: 8px; display: inline-block;
                        font-weight: bold; font-size: 16px;">
                Reset Password
              </a>
            </div>
            
            <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin: 30px 0;">
              <p style="color: #666; font-size: 14px; margin: 0;">
                <strong>If the button doesn't work:</strong><br>
                Copy and paste this link into your browser:<br>
                <a href="${resetUrl}" style="word-break: break-all;">${resetUrl}</a>
              </p>
            </div>
            
            <div style="background-color: #fff3cd; padding: 15px; border-radius: 8px; border-left: 4px solid #ffc107;">
              <p style="color: #856404; font-size: 14px; margin: 0;">
                <strong>⚠️ Security Notice:</strong><br>
                This reset link will expire in 1 hour. If you didn't request this password reset, 
                please ignore this email and your password will remain unchanged.
              </p>
            </div>
            
            <div style="border-top: 1px solid #eee; padding-top: 20px; margin-top: 40px;">
              <p style="color: #999; font-size: 12px; text-align: center;">
                © 2025 FixServ. All rights reserved.
              </p>
            </div>
          </div>
        `,
      });

      console.log(`✅ Password reset email sent successfully to: ${email}`);
    } catch (error) {
      console.error("❌ Failed to send password reset email:", error);
      throw new BadRequestError("Failed to send password reset email");
    }
  }
  async sendVerificationEmail(email: string, token: string): Promise<void> {
    // For microservices, use the API Gateway URL or frontend URL
    const verificationUrl = `${process.env.BASE_URL}/api/users/verify-email?token=${token}`;
    // Alternative: Direct API call if you want users to hit the API directly
    // const verificationUrl = `${process.env.API_GATEWAY_URL}/auth/verify-email?token=${token}`;

    console.log("📧 Sending verification email to:", email);
    console.log("🔗 Verification URL:", verificationUrl);

    try {
      await transporter.sendMail({
        from: `"FixServ" <${process.env.MAIL_USERNAME}>`,
        to: email,
        subject: "Verify your FixServ account",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="text-align: center; margin-bottom: 30px;">
              <h1 style="color: #007bff; margin: 0;">FixServ</h1>
            </div>
            
            <h2 style="color: #333; text-align: center;">Welcome to FixServ!</h2>
            <p style="font-size: 16px; line-height: 1.6;">
              Thank you for registering with FixServ. Please verify your email address to activate your account.
            </p>
            
            <div style="text-align: center; margin: 40px 0;">
              <a href="${verificationUrl}" 
                 style="background-color: #007bff; color: white; padding: 15px 35px; 
                        text-decoration: none; border-radius: 8px; display: inline-block;
                        font-weight: bold; font-size: 16px;">
                Verify Email Address
              </a>
            </div>
            
            <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin: 30px 0;">
              <p style="color: #666; font-size: 14px; margin: 0;">
                <strong>If the button doesn't work:</strong><br>
                Copy and paste this link into your browser:<br>
                <a href="${verificationUrl}" style="word-break: break-all;">${verificationUrl}</a>
              </p>
            </div>
            
            <div style="border-top: 1px solid #eee; padding-top: 20px; margin-top: 40px;">
              <p style="color: #999; font-size: 12px; text-align: center;">
                This verification link will expire in 24 hours.<br>
                If you didn't create a FixServ account, please ignore this email.
              </p>
              <p style="color: #999; font-size: 12px; text-align: center; margin-top: 20px;">
                © 2025 FixServ. All rights reserved.
              </p>
            </div>
          </div>
        `,
      });

      console.log(`✅ Verification email sent successfully to: ${email}`);
    } catch (error: any) {
      console.error("❌ Failed to send verification email:", error.message);
      // throw new BadRequestError("Failed to send verification email");
    }
  }

  async sendWaitlistWelcomeEmail(
    email: string,
    fullName: string,
  ): Promise<void> {
    console.log("🎉 Sending waitlist welcome email to:", email);

    try {
      await transporter.sendMail({
        from: `"FixServ Team" <${process.env.MAIL_USERNAME}>`,
        to: email,
        subject: "🎉 Welcome to FixServ",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <!-- Header -->
            <div style="text-align: center; margin-bottom: 30px;">
              <h1 style="color: #007bff; margin: 0; font-size: 32px;">🎉 FixServ</h1>
            </div>
            
            <!-- Main Content -->
            <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 40px 20px; border-radius: 12px; text-align: center; margin-bottom: 30px;">
              <h2 style="margin: 0 0 10px 0; font-size: 28px;">Welcome to FixServ!</h2>
              <p style="margin: 0; font-size: 18px; opacity: 0.95;">You're now on our exclusive platform</p>
            </div>

            <div style="padding: 0 20px;">
              <p style="font-size: 16px; line-height: 1.8; color: #333;">
                Hey ${fullName}! 👋
              </p>
              
              <p style="font-size: 16px; line-height: 1.8; color: #333;">
                Thank you for verifying your email and joining the FixServ platform! We're thrilled to have you as part of our community.
              </p>


              <div style="background-color: #fff3cd; padding: 20px; border-radius: 10px; margin: 30px 0; border-left: 4px solid #ffc107;">
                <p style="color: #856404; margin: 0; font-size: 15px;">
                  <strong>💡 Stay Tuned!</strong><br>
                  We're working hard to bring you an amazing experience. Keep an eye on your inbox for exciting updates, 
                  exclusive sneak peeks, and early access opportunities.
                </p>
              </div>

              <p style="font-size: 16px; line-height: 1.8; color: #333;">
                Have questions or feedback? We'd love to hear from you! Simply reply to this email.
              </p>

              <p style="font-size: 16px; line-height: 1.8; color: #333; margin-top: 30px;">
                Best regards,<br>
                <strong>The FixServ Team</strong>
              </p>
            </div>

            <!-- Social Links (Optional) -->
            <div style="text-align: center; margin: 40px 0; padding: 20px; background-color: #f8f9fa; border-radius: 10px;">
              <p style="color: #666; font-size: 14px; margin-bottom: 15px;">Follow us for updates:</p>
              <div style="display: inline-block;">
                <!-- Add your social media links here -->
                <a href="#" style="margin: 0 10px; color: #007bff; text-decoration: none;">Twitter</a>
                <a href="#" style="margin: 0 10px; color: #007bff; text-decoration: none;">LinkedIn</a>
                <a href="#" style="margin: 0 10px; color: #007bff; text-decoration: none;">Instagram</a>
              </div>
            </div>

            <!-- Footer -->
            <div style="border-top: 1px solid #eee; padding-top: 20px; margin-top: 40px;">
              <p style="color: #999; font-size: 12px; text-align: center; margin: 5px 0;">
                You're receiving this email because you joined the FixServ waitlist.
              </p>
              <p style="color: #999; font-size: 12px; text-align: center; margin: 5px 0;">
                © 2025 FixServ. All rights reserved.
              </p>
            </div>
          </div>
        `,
      });

      console.log(`✅ Waitlist welcome email sent successfully to: ${email}`);
    } catch (error: any) {
      console.error("❌ Failed to send waitlist welcome email:", error.message);
      // Don't throw - email is optional, don't block the verification process
    }
  }

  async sendNewsletter(data: {
    to: string;
    subject: string;
    htmlContent: string;
    unsubscribeToken: string;
  }): Promise<void> {
    const unsubscribeUrl = `${process.env.BASE_URL}/api/newsletter/unsubscribe?token=${data.unsubscribeToken}`;

    const htmlWithFooter = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
      <title>${data.subject}</title>
    </head>
    <body style="margin:0; padding:0; background-color:#f4f4f4; font-family: Arial, sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td align="center" style="padding: 40px 20px;">
            <table width="600" cellpadding="0" cellspacing="0" border="0"
                   style="background:#ffffff; border-radius:8px; overflow:hidden;">

              <!-- Header -->
              <tr>
                <td style="background:#346DA3; padding:20px; text-align:center;">
                  <h1 style="color:#ffffff; margin:0; font-size:24px;">Fixserv 🛠️</h1>
                </td>
              </tr>

              <!-- Body content -->
              <tr>
                <td style="padding:30px;">
                  ${data.htmlContent}
                </td>
              </tr>

              <!-- Footer with unsubscribe link -->
              <tr>
                <td style="background:#f8f8f8; padding:20px; text-align:center;
                            border-top:1px solid #eeeeee;">
                  <p style="font-size:12px; color:#999999; margin:0 0 8px 0;">
                    You're receiving this because you subscribed to Fixserv updates.
                  </p>
                  <!-- ── Unsubscribe link — styled as button for max compatibility ── -->
                  <table cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;">
                    <tr>
                      <td style="border-radius:4px; border:1px solid #cccccc;">
                        <a href="${unsubscribeUrl}"
                           target="_blank"
                           rel="noopener noreferrer"
                           style="display:inline-block;
                                  padding:8px 16px;
                                  font-size:12px;
                                  color:#666666;
                                  text-decoration:none;
                                  font-family:Arial,sans-serif;">
                          Unsubscribe
                        </a>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

    await transporter.sendMail({
      from: `"Fixserv" <${process.env.MAIL_USERNAME}>`,
      to: data.to,
      subject: data.subject,
      html: htmlWithFooter,
      // Required header for email clients to show unsubscribe button natively
      headers: {
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
  }

  async sendVerificationOtpEmail(
    email: string,
    fullName: string,
    otp: string,
  ): Promise<void> {
    try {
      await transporter.sendMail({
        from: `"FixServ" <${process.env.MAIL_USERNAME}>`,
        to: email,
        subject: `${otp} is your FixServ verification code`,
        text: `Hi ${fullName}, your FixServ verification code is ${otp}. It expires in 10 minutes. If you didn't create a FixServ account, ignore this email.`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="text-align: center; margin-bottom: 30px;">
              <h1 style="color: #007bff; margin: 0;">FixServ</h1>
            </div>

            <h2 style="color: #333; text-align: center;">Verify your email</h2>
            <p style="font-size: 16px; line-height: 1.6;">
              Hi ${fullName}, enter this code in the app or on the website to verify your account:
            </p>

            <div style="text-align: center; margin: 32px 0;">
              <span style="display: inline-block; background: #f1f5f9; border-radius: 8px;
                           padding: 16px 28px; font-size: 34px; font-weight: bold;
                           letter-spacing: 10px; font-family: 'Courier New', monospace; color: #111;">
                ${otp}
              </span>
            </div>

            <p style="font-size: 14px; color: #666; text-align: center;">
              This code expires in 10 minutes.
            </p>

            <div style="border-top: 1px solid #eee; padding-top: 20px; margin-top: 40px;">
              <p style="color: #999; font-size: 12px; text-align: center;">
                If you didn't create a FixServ account, you can ignore this email.<br>
                Never share this code with anyone.
              </p>
            </div>
          </div>
        `,
      });

      console.log(`✅ Verification code email sent to: ${email}`);
    } catch (error: any) {
      console.error(
        "❌ Failed to send verification code email:",
        error.message,
      );
      throw new BadRequestError("Failed to send verification email");
    }
  }
}

/*
export class EmailService implements IEmailService {
  async sendPasswordResetEmail(email: string, token: string): Promise<void> {
    // Implementation omitted
  }
  async sendVerificationEmail(email: string, token: string): Promise<void> {
    // Implementation omitted
  }
  async sendWaitlistWelcomeEmail(
    email: string,
    fullName: string
  ): Promise<void> {
    // Implementation omitted
  }
}
*/
