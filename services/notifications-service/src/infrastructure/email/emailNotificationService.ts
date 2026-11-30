// ── NEW FILE: infrastructure/email/emailNotificationService.ts ───────────────
// Sits in notifications-service and sends transactional emails via Zoho SMTP.
// Focused on order lifecycle because that's where email adds the most value.

import nodemailer from "nodemailer";

// Reuse your existing Zoho transporter config if you already have one,
// otherwise create it here:
function createTransporter() {
  return nodemailer.createTransport({
    host: process.env.ZOHO_SMTP_HOST || "smtp.zoho.com",
    port: Number(process.env.ZOHO_SMTP_PORT) || 465,
    secure: true,
    auth: {
      user: process.env.ZOHO_FROM_EMAIL,
      pass: process.env.ZOHO_SMTP_PASSWORD,
    },
  });
}

interface EmailPayload {
  to: string;
  subject: string;
  html: string;
}

async function sendEmail(payload: EmailPayload): Promise<void> {
  try {
    const transporter = createTransporter();
    await transporter.sendMail({
      from: `"Fixserv" <${process.env.ZOHO_FROM_EMAIL}>`,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
    });
    console.log(`📧 Email sent to ${payload.to}: ${payload.subject}`);
  } catch (error: any) {
    // Non-fatal — log and move on, don't break the notification flow
    console.error(`Failed to send email to ${payload.to}:`, error.message);
  }
}

// ── Email templates ───────────────────────────────────────────────────────────
// Keep them simple and readable. Each function returns the full HTML string.

function baseTemplate(content: string): string {
  return `
    <!DOCTYPE html>
    <html>
    <head><meta charset="UTF-8"/></head>
    <body style="font-family:Arial,sans-serif;background:#f4f4f4;margin:0;padding:20px;">
      <table width="600" cellpadding="0" cellspacing="0" style="margin:0 auto;background:#fff;border-radius:8px;">
        <tr>
          <td style="background:#dc3545;padding:20px;text-align:center;border-radius:8px 8px 0 0;">
            <h1 style="color:#fff;margin:0;font-size:22px;">Fixserv 🛠️</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:30px;">
            ${content}
          </td>
        </tr>
        <tr>
          <td style="padding:16px;text-align:center;font-size:12px;color:#999;">
            Fixserv · fixserv.co
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;
}

export const EmailNotificationService = {
  // ── Order created — notify client ─────────────────────────────────────────
  async orderCreated(data: {
    clientEmail: string;
    clientName: string;
    orderId: string;
    serviceTitle: string;
    price: number;
  }) {
    await sendEmail({
      to: data.clientEmail,
      subject: `Order Confirmed — ${data.serviceTitle}`,
      html: baseTemplate(`
        <h2 style="color:#333;">Your order has been placed 🎉</h2>
        <p>Hi ${data.clientName},</p>
        <p>Your repair request for <strong>${data.serviceTitle}</strong> has been sent to the artisan.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;">
          <tr><td style="padding:8px;color:#666;">Order ID</td><td style="padding:8px;"><strong>${data.orderId}</strong></td></tr>
          <tr style="background:#f9f9f9;"><td style="padding:8px;color:#666;">Service</td><td style="padding:8px;">${data.serviceTitle}</td></tr>
          <tr><td style="padding:8px;color:#666;">Amount</td><td style="padding:8px;"><strong>₦${data.price.toLocaleString()}</strong></td></tr>
          <tr style="background:#f9f9f9;"><td style="padding:8px;color:#666;">Status</td><td style="padding:8px;"><span style="color:#f39c12;">⏳ Awaiting artisan response</span></td></tr>
        </table>
        <p>We'll notify you when the artisan responds. Sit tight!</p>
      `),
    });
  },

  // ── Order accepted — notify client ────────────────────────────────────────
  async orderAccepted(data: {
    clientEmail: string;
    clientName: string;
    orderId: string;
    serviceTitle: string;
    artisanName: string;
    estimatedDate?: string;
  }) {
    await sendEmail({
      to: data.clientEmail,
      subject: `Your order has been accepted ✅`,
      html: baseTemplate(`
        <h2 style="color:#28a745;">Order Accepted!</h2>
        <p>Hi ${data.clientName},</p>
        <p>Great news! <strong>${data.artisanName}</strong> has accepted your repair request for <strong>${data.serviceTitle}</strong>.</p>
        ${data.estimatedDate ? `<p>Estimated completion: <strong>${data.estimatedDate}</strong></p>` : ""}
        <p>Order ID: <strong>${data.orderId}</strong></p>
        <p>You'll receive another update when work begins.</p>
      `),
    });
  },

  // ── Order rejected — notify client ────────────────────────────────────────
  async orderRejected(data: {
    clientEmail: string;
    clientName: string;
    orderId: string;
    serviceTitle: string;
    rejectionReason: string;
  }) {
    await sendEmail({
      to: data.clientEmail,
      subject: `Order Update — ${data.serviceTitle}`,
      html: baseTemplate(`
        <h2 style="color:#dc3545;">Order Not Accepted</h2>
        <p>Hi ${data.clientName},</p>
        <p>Unfortunately the artisan was unable to accept your order for <strong>${data.serviceTitle}</strong>.</p>
        <p>Reason: ${data.rejectionReason}</p>
        <p>Order ID: <strong>${data.orderId}</strong></p>
        <p style="background:#fff3cd;padding:12px;border-radius:4px;">
          💰 Your funds have been returned to your Fixserv wallet.
        </p>
        <p>You can browse other artisans on the platform and place a new request.</p>
      `),
    });
  },

  // ── Work started — notify client ──────────────────────────────────────────
  async workStarted(data: {
    clientEmail: string;
    clientName: string;
    orderId: string;
    artisanName: string;
    deviceBrand: string;
    deviceModel: string;
  }) {
    await sendEmail({
      to: data.clientEmail,
      subject: `Work has started on your ${data.deviceBrand} ${data.deviceModel}`,
      html: baseTemplate(`
        <h2 style="color:#333;">Work in Progress 🔧</h2>
        <p>Hi ${data.clientName},</p>
        <p><strong>${data.artisanName}</strong> has started working on your <strong>${data.deviceBrand} ${data.deviceModel}</strong>.</p>
        <p>Order ID: <strong>${data.orderId}</strong></p>
        <p>We'll let you know when it's done.</p>
      `),
    });
  },

  // ── Work completed — notify client ────────────────────────────────────────
  async workCompleted(data: {
    clientEmail: string;
    clientName: string;
    orderId: string;
    serviceTitle: string;
    artisanName: string;
  }) {
    await sendEmail({
      to: data.clientEmail,
      subject: `Your repair is complete ✅`,
      html: baseTemplate(`
        <h2 style="color:#28a745;">Repair Completed!</h2>
        <p>Hi ${data.clientName},</p>
        <p><strong>${data.artisanName}</strong> has completed the repair for <strong>${data.serviceTitle}</strong>.</p>
        <p>Order ID: <strong>${data.orderId}</strong></p>
        <p>Please confirm the work is done satisfactorily in the app so payment can be released to the artisan.</p>
        <p>After confirming, don't forget to leave a review — it helps other clients!</p>
      `),
    });
  },

  // ── Payment released — notify artisan ────────────────────────────────────
  async paymentReleased(data: {
    artisanEmail: string;
    artisanName: string;
    orderId: string;
    amount: number;
  }) {
    await sendEmail({
      to: data.artisanEmail,
      subject: `Payment Received — ₦${data.amount.toLocaleString()}`,
      html: baseTemplate(`
        <h2 style="color:#28a745;">💰 Payment Released</h2>
        <p>Hi ${data.artisanName},</p>
        <p>Your payment for order <strong>${data.orderId}</strong> has been released to your Fixserv wallet.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;">
          <tr><td style="padding:8px;color:#666;">Amount</td><td style="padding:8px;"><strong>₦${data.amount.toLocaleString()}</strong></td></tr>
          <tr style="background:#f9f9f9;"><td style="padding:8px;color:#666;">Order ID</td><td style="padding:8px;">${data.orderId}</td></tr>
        </table>
        <p>You can withdraw your earnings from the Fixserv app at any time.</p>
      `),
    });
  },

  // ── Order cancelled — notify artisan ─────────────────────────────────────
  async orderCancelled(data: {
    artisanEmail: string;
    artisanName: string;
    orderId: string;
    serviceTitle: string;
  }) {
    await sendEmail({
      to: data.artisanEmail,
      subject: `Order Cancelled — ${data.serviceTitle}`,
      html: baseTemplate(`
        <h2 style="color:#dc3545;">Order Cancelled</h2>
        <p>Hi ${data.artisanName},</p>
        <p>The client has cancelled order <strong>${data.orderId}</strong> for <strong>${data.serviceTitle}</strong>.</p>
        <p>No action is needed from you.</p>
      `),
    });
  },

  // ── Dispute resolved — notify both parties ────────────────────────────────
  async disputeResolved(data: {
    recipientEmail: string;
    recipientName: string;
    orderId: string;
    resolution: "REFUND_CLIENT" | "RELEASE_TO_ARTISAN";
    isClient: boolean;
  }) {
    const message = data.isClient
      ? data.resolution === "REFUND_CLIENT"
        ? "The dispute has been resolved in your favour. Your funds have been returned to your wallet."
        : "The dispute has been resolved. Payment has been released to the artisan."
      : data.resolution === "RELEASE_TO_ARTISAN"
        ? "The dispute has been resolved in your favour. Payment has been released to your wallet."
        : "The dispute has been resolved. Funds have been returned to the client.";

    await sendEmail({
      to: data.recipientEmail,
      subject: `Dispute Resolved — Order ${data.orderId}`,
      html: baseTemplate(`
        <h2 style="color:#333;">Dispute Resolved</h2>
        <p>Hi ${data.recipientName},</p>
        <p>${message}</p>
        <p>Order ID: <strong>${data.orderId}</strong></p>
        <p>If you have any questions, contact support at support@fixserv.co.</p>
      `),
    });
  },
};
