import axios from "axios";
import { RedisEventBus } from "@fixserv-colauncha/shared";
import { NotificationService } from "../../application/services/notificationService";
import { UserNotifier } from "../../application/services/userNotifier";
import { EmailNotificationService } from "../../infrastructure/email/emailNotificationService";
import { JobRequestNotificationHandler } from "./jobRequestNotificationHandler";

// Turns events from the other services into in-app notifications, pushes
// and emails.
//
// Every message goes through this.notifier.notify(): the in-app notification
// and the push are sent independently and never throw, and emails run in
// their own try (sendEmail). So one failure never stops the rest.
//
// `link.screen` tells the app which screen to open when the push / in-app
// notification is tapped.

const naira = (amount: unknown) =>
  `₦${Number(amount ?? 0).toLocaleString("en-NG")}`;

export class NotificationEventHandler {
  private eventBus: RedisEventBus;
  private notificationService: NotificationService;
  private notifier: UserNotifier;
  private subscriptions: { unsubscribe: () => Promise<void> }[] = [];

  private jobRequestNotifications: JobRequestNotificationHandler;

  constructor(notificationService: NotificationService) {
    this.eventBus = RedisEventBus.instance(process.env.REDIS_URL);
    this.notificationService = notificationService;
    this.notifier = new UserNotifier(notificationService);
    this.jobRequestNotifications = new JobRequestNotificationHandler(
      notificationService,
    );
  }

  async setupSubscriptions(): Promise<void> {
    // Subscribe to user events
    const userEventsSub = await this.eventBus.subscribe(
      "user_events",
      async (evt: any) => {
        switch (evt.eventName) {
          case "UserCreatedEvent":
            await this.handleUserCreated(evt);
            break;
          case "CertificateApprovedEvent":
            await this.handleCertificateApproved(evt);
            break;
          case "WorkshopVerifiedEvent":
            await this.handleWorkshopVerified(evt);
            break;
          case "CertificateRejectedEvent":
            await this.handleCertificateRejected(evt);
            break;
          case "AccountSuspendedEvent":
            await this.handleAccountSuspended(evt);
            break;
          case "AccountUnsuspendedEvent":
            await this.handleAccountUnsuspended(evt);
            break;
        }
      },
    );
    console.log("Subscribed to user_events");
    this.subscriptions.push(userEventsSub);

    // Subscribe to review events
    const reviewEventsSub = await this.eventBus.subscribe(
      "review_events",
      async (evt: any) => {
        switch (evt.eventName) {
          // "ReviewCreated" is not notified on purpose: the review is still
          // pending and may never go live. The artisan hears about it once,
          // when it is published.
          case "ReviewPublished":
            await this.handleReviewPublished(evt);
            break;
        }
      },
    );
    this.subscriptions.push(reviewEventsSub);

    // Subscribe to order events
    const orderEventsSub = await this.eventBus.subscribe(
      "order_events",
      async (evt: any) => {
        switch (evt.eventName) {
          case "OrderCreated":
            await this.handleOrderCreated(evt);
            break;
          case "ArtisanOrderNotification":
            await this.handleArtisanOrderNotification(evt);
            break;
          case "OrderAccepted":
            await this.handleOrderAccepted(evt);
            break;
          case "OrderRejected":
            await this.handleOrderRejected(evt);
            break;
          case "OrderCompleted":
            await this.handleOrderCompleted(evt);
            break;
          case "PaymentProcessed":
            await this.handlePaymentProcessed(evt);
            break;
          case "WorkStarted":
            await this.handleWorkStarted(evt);
            break;
          case "WorkCompleted":
            await this.handleWorkCompleted(evt);
            break;
          case "OrderPaymentReleased":
            await this.handlePaymentRelease(evt);
            break;
          case "OrderCancelled":
            await this.handleOrderCancelled(evt);
            break;
          case "DisputeResolved":
            await this.handleDisputeResolved(evt);
            break;
          default:
            // Job requests, quotes and chat (mobile flow)
            await this.jobRequestNotifications
              .handle(evt)
              .catch((err) =>
                console.error(`Error handling ${evt.eventName}:`, err),
              );
        }
      },
    );
    this.subscriptions.push(orderEventsSub);

    //subscribe to service events
    const serviceEventsSub = await this.eventBus.subscribe(
      "service_events",
      async (evt: any) => {
        switch (evt.eventName) {
          case "ServiceCreated":
            await this.handleServiceCreated(evt);
            break;
        }
      },
    );
    this.subscriptions.push(serviceEventsSub);

    const walletEventsSub = await this.eventBus.subscribe(
      "wallet_events",
      async (evt: any) => {
        switch (evt.eventName) {
          case "WalletTopUp":
            await this.handleWalletTopUp(evt);
            break;
          case "WalletWithdrawal":
            await this.handleWalletWithdrawal(evt);
            break;
          case "WalletTopUpFailed":
            await this.handleWalletTopUpFailed(evt);
            break;
          case "WalletTransferReceived": // "Send to a person"
            await this.handleWalletTransferReceived(evt);
            break;
        }
      },
    );
    this.subscriptions.push(walletEventsSub);
    console.log("Notification service subscribed to all events");

    const fixpointsEventsSub = await this.eventBus.subscribe(
      "fixpoints_events",
      async (evt: any) => {
        switch (evt.eventName) {
          case "FixpointsAwarded":
            await this.handleFixpointsAwarded(evt);
            break;
          default:
            console.log(
              "Notification: Unknown fixpoints event:",
              evt.eventName,
            );
        }
      },
    );
    this.subscriptions.push(fixpointsEventsSub);
    console.log("Notification-Service: Subscribed to fixpoints_events");
  }

  async cleanup(): Promise<void> {
    await Promise.all(this.subscriptions.map((sub) => sub.unsubscribe()));
    this.subscriptions = [];
  }

  // ------------------------------------------------------------------
  // Users
  // ------------------------------------------------------------------

  private async handleUserCreated(event: any): Promise<void> {
    const { userId, fullName, role, email } = event.payload ?? {};
    // In-app only: a brand-new account has no phone registered yet
    await this.notifier.notify({
      userId,
      type: "USER_CREATED",
      title: "Welcome to FixServ!",
      message: `Hello ${fullName}, welcome to our platform!`,
      data: { userRole: role, email },
      push: false,
    });
    console.log(`Welcome notification created for user: ${fullName}`);
  }

  private async handleWorkshopVerified(event: any): Promise<void> {
    const { userId, shopName, area, verifiedAt } = event.payload ?? {};
    await this.notifier.notify({
      userId,
      type: "CERTIFICATE_APPROVED",
      title: "Your workshop is verified 🏠✅",
      message: `${shopName ?? "Your workshop"} is now a Verified workshop. Clients see "Drop-off in ${area ?? "your area"}" on your profile.`,
      data: { kind: "WORKSHOP", shopName, area, verifiedAt },
      link: { screen: "Verification" },
    });
  }

  private async handleCertificateApproved(event: any): Promise<void> {
    const { userId, certificateName, approvedAt, kind = "SKILL" } =
      event.payload ?? {};
    const workshopDoc =
      kind === "WORKSHOP_PHOTO" || kind === "PROOF_OF_ADDRESS";

    await this.notifier.notify({
      userId,
      type: "CERTIFICATE_APPROVED",
      title:
        kind === "GOVERNMENT_ID"
          ? "ID approved ✅"
          : workshopDoc
            ? "Workshop document approved"
            : "Certificate Approved! ✅",
      message:
        kind === "GOVERNMENT_ID"
          ? "Your ID has been approved. You are verified on Fixserv."
          : workshopDoc
            ? `Your "${certificateName}" has been approved. We will let you know when your workshop is verified.`
            : `Great news! Your certificate "${certificateName}" has been approved. Clients now see you as certified.`,
      data: { certificateName, kind, approvedAt, isNowVerified: !workshopDoc },
      link: { screen: "Verification" },
    });
    console.log(`✅ Certificate approval notification sent to artisan ${userId}`);
  }

  private async handleCertificateRejected(event: any): Promise<void> {
    const { userId, certificateName, rejectionReason, rejectedAt } =
      event.payload ?? {};
    await this.notifier.notify({
      userId,
      type: "CERTIFICATE_REJECTED",
      title: "Certificate Not Approved ❌",
      message: `Your certificate "${certificateName}" was not approved. Reason: ${rejectionReason}. You can upload a new certificate and resubmit.`,
      data: { certificateName, rejectionReason, rejectedAt, canResubmit: true },
      link: { screen: "Verification" },
    });
    console.log(`✅ Certificate rejection notification sent to artisan ${userId}`);
  }

  private async handleAccountSuspended(event: any): Promise<void> {
    const { userId, reason, suspendedUntil, suspendedBy } = event.payload ?? {};
    const untilText = suspendedUntil
      ? `until ${new Date(suspendedUntil).toLocaleDateString("en-NG", {
          day: "numeric",
          month: "long",
          year: "numeric",
        })}`
      : "until further notice";

    await this.notifier.notify({
      userId,
      type: "ACCOUNT_SUSPENDED",
      title: "Account Suspended",
      message: `Your Fixserv account has been suspended ${untilText}. Reason: ${reason}. If you believe this is a mistake, please contact support.`,
      data: {
        reason,
        suspendedUntil,
        suspendedBy,
        supportEmail: process.env.SUPPORT_EMAIL ?? "support@fixserv.com",
      },
      // Short push; the reason is in the app
      push: { body: `Your Fixserv account has been suspended ${untilText}.` },
    });
    console.log(`✅ Suspension notification sent to user ${userId}`);
  }

  private async handleAccountUnsuspended(event: any): Promise<void> {
    const { userId } = event.payload ?? {};
    await this.notifier.notify({
      userId,
      type: "ACCOUNT_UNSUSPENDED",
      title: "Account Reinstated ✅",
      message:
        "Your Fixserv account has been reinstated. You can now access all features again. Welcome back!",
      data: { reinstatedAt: new Date() },
    });
    console.log(`✅ Reinstatement notification sent to user ${userId}`);
  }

  // ------------------------------------------------------------------
  // Reviews
  // ------------------------------------------------------------------

  private async handleReviewPublished(event: any): Promise<void> {
    const { reviewId, artisanId, clientId, artisanRating, hasComment, comment } =
      event.payload ?? {};
    const snippet =
      hasComment && comment
        ? `: "${comment.slice(0, 80)}${comment.length > 80 ? "..." : ""}"`
        : "";

    await this.notifier.notify({
      userId: artisanId,
      type: "REVIEW_PUBLISHED",
      title: "New review ⭐",
      message: `A client rated you ${artisanRating}/5${snippet}. It is now live on your profile.`,
      data: { reviewId, clientId, artisanRating, hasComment },
      link: { screen: "Reviews", reviewId },
    });
    console.log(`✅ Review published notification sent to artisan ${artisanId}`);
  }

  // ------------------------------------------------------------------
  // Orders
  // ------------------------------------------------------------------

  private async handleOrderCreated(event: any): Promise<void> {
    const p = event.payload ?? {};
    // Orders booked from an accepted quote are announced by the
    // QuoteAccepted handler (jobRequestNotificationHandler.ts) — avoid duplicates
    if (p.source === "QUOTE") return;

    const link = { screen: "OrderDetail", orderId: p.orderId };

    // Orders confirmed from a draft also send "ArtisanOrderNotification",
    // which tells the artisan (with device details + accept/reject).
    // Only the older direct-booking path relies on this message.
    const artisanTold =
      p.source === "DRAFT"
        ? Promise.resolve()
        : this.notifier.notify({
            userId: p.artisanId,
            type: "BOOKING_CONFIRMED",
            title: "New Order Received",
            message: `You have received a new order for ${p.title}.`,
            data: { clientId: p.clientId, title: p.title, amount: p.price },
            link,
          });

    await Promise.all([
      artisanTold,
      this.notifier.notify({
        userId: p.clientId,
        type: "BOOKING_CONFIRMED",
        title: "Order Confirmed",
        message: `Your order for ${p.title} has been confirmed.`,
        data: { artisanId: p.artisanId, title: p.title, amount: p.price },
        // eventId kept for app builds that still read it
        link: { ...link, eventId: p.orderId },
        push: {
          body: `Your repair request for ${p.title} has been sent to the artisan.`,
        },
      }),
    ]);

    await this.sendEmail("OrderCreated", async () => {
      const client = await this.getUserInfo(p.clientId);
      if (!client) return;
      await EmailNotificationService.orderCreated({
        clientEmail: client.email,
        clientName: client.fullName,
        orderId: p.orderId,
        serviceTitle: p.title,
        price: p.price,
      });
    });

    console.log(`Order notifications created for order: ${p.orderId}`);
  }

  private async handleArtisanOrderNotification(event: any): Promise<void> {
    const {
      artisanId,
      orderId,
      clientId,
      serviceTitle,
      price,
      deviceType,
      deviceBrand,
      deviceModel,
      serviceRequired,
    } = event.payload ?? {};

    await this.notifier.notify({
      userId: artisanId, // targets ONLY this specific artisan
      type: "NEW_ORDER_REQUEST",
      title: "New Order Request",
      message: `A client has requested your service: ${serviceTitle}. Device: ${deviceBrand} ${deviceModel} (${deviceType}). Issue: ${serviceRequired}. Price: ${naira(price)}. Please accept or reject this order.`,
      data: {
        clientId,
        serviceTitle,
        price,
        deviceType,
        deviceBrand,
        deviceModel,
        serviceRequired,
        actionRequired: true, // useful for frontend to show action buttons
        actions: ["ACCEPT", "REJECT"],
      },
      link: { screen: "OrderDetail", orderId },
      push: {
        body: `${serviceTitle} · ${deviceBrand} ${deviceModel} · ${naira(price)}. Open the app to accept or reject.`,
      },
    });
    console.log(
      `✅ Order notification sent to artisan: ${artisanId} for order: ${orderId}`,
    );
  }

  private async handleOrderAccepted(event: any): Promise<void> {
    const { orderId, clientId, artisanId, estimatedCompletionDate, title } =
      event.payload ?? {};

    await this.notifier.notify({
      userId: clientId,
      type: "ORDER_ACCEPTED",
      title: "Order Accepted!",
      message: `Great news! Your order has been accepted by the artisan.${
        estimatedCompletionDate
          ? ` Estimated completion: ${new Date(estimatedCompletionDate).toLocaleDateString()}`
          : ""
      }`,
      data: { artisanId, estimatedCompletionDate },
      link: { screen: "OrderDetail", orderId },
      push: {
        title: "Order Accepted ✅",
        body: "The artisan has accepted your repair request.",
      },
    });

    await this.sendEmail("OrderAccepted", async () => {
      const [client, artisan] = await Promise.all([
        this.getUserInfo(clientId),
        this.getUserInfo(artisanId),
      ]);
      if (!client) return;
      await EmailNotificationService.orderAccepted({
        clientEmail: client.email,
        clientName: client.fullName,
        orderId,
        serviceTitle: title ?? "your repair",
        artisanName: artisan?.fullName ?? "Your artisan",
        estimatedDate: estimatedCompletionDate
          ? new Date(estimatedCompletionDate).toLocaleDateString("en-NG")
          : undefined,
      });
    });

    console.log(`✅ Order accepted notification sent to client: ${clientId}`);
  }

  private async handleOrderRejected(event: any): Promise<void> {
    const { orderId, clientId, artisanId, rejectionReason, rejectionNote, title } =
      event.payload ?? {};
    const note = rejectionNote ? ` Note: ${rejectionNote}` : "";
    const link = { screen: "OrderDetail", orderId };

    await Promise.all([
      this.notifier.notify({
        userId: clientId,
        type: "ORDER_REJECTED",
        title: "Order Not Accepted",
        message: `Unfortunately, the artisan could not accept your order. Reason: ${rejectionReason}.${note} Your funds have been refunded.`,
        data: { artisanId, rejectionReason, rejectionNote },
        link,
        push: {
          title: "Order Update",
          body: "Your order was not accepted. Funds returned to your wallet.",
        },
      }),
      // The artisan did this themselves: in-app record only, no push
      this.notifier.notify({
        userId: artisanId,
        type: "ORDER_REJECTED",
        title: "Order Rejected",
        message: `You rejected this order. Reason: ${rejectionReason}.${note}`,
        data: { clientId, rejectionReason, rejectionNote },
        link,
        push: false,
      }),
    ]);

    await this.sendEmail("OrderRejected", async () => {
      const client = await this.getUserInfo(clientId);
      if (!client) return;
      await EmailNotificationService.orderRejected({
        clientEmail: client.email,
        clientName: client.fullName,
        orderId,
        serviceTitle: title ?? "your repair",
        rejectionReason: rejectionNote ?? rejectionReason,
      });
    });

    console.log(`✅ Order rejected notifications sent for order: ${orderId}`);
  }

  private async handleWorkStarted(event: any): Promise<void> {
    const p = event.payload ?? {};

    await this.notifier.notify({
      userId: p.clientId,
      type: "WORK_STARTED",
      title: "Work Started",
      message: `The work on your order has started.`,
      data: {
        artisanId: p.artisanId,
        deviceType: p.deviceType,
        deviceBrand: p.deviceBrand,
        deviceModel: p.deviceModel,
        serviceRequired: p.serviceRequired,
      },
      link: { screen: "OrderDetail", orderId: p.orderId },
      push: {
        title: "Work Started 🔧",
        body: `Your ${p.deviceBrand ?? ""} ${p.deviceModel ?? "device"} is being repaired.`.trim(),
      },
    });

    await this.sendEmail("WorkStarted", async () => {
      const [client, artisan] = await Promise.all([
        this.getUserInfo(p.clientId),
        this.getUserInfo(p.artisanId),
      ]);
      if (!client) return;
      await EmailNotificationService.workStarted({
        clientEmail: client.email,
        clientName: client.fullName,
        orderId: p.orderId,
        artisanName: artisan?.fullName ?? "Your artisan",
        deviceBrand: p.deviceBrand,
        deviceModel: p.deviceModel,
      });
    });

    console.log(`✅ Work started notification sent to client: ${p.clientId}`);
  }

  private async handleWorkCompleted(event: any): Promise<void> {
    const p = event.payload ?? {};

    await this.notifier.notify({
      userId: p.clientId,
      type: "WORK_COMPLETED",
      title: "Work Completed",
      message: `The work on your order has been completed.`,
      data: {
        artisanId: p.artisanId,
        deviceType: p.deviceType,
        deviceBrand: p.deviceBrand,
        deviceModel: p.deviceModel,
        serviceRequired: p.serviceRequired,
      },
      link: { screen: "OrderDetail", orderId: p.orderId },
      push: {
        title: "Repair Complete! ✅",
        body: "Your device has been repaired. Open the app to confirm.",
      },
    });

    await this.sendEmail("WorkCompleted", async () => {
      const [client, artisan] = await Promise.all([
        this.getUserInfo(p.clientId),
        this.getUserInfo(p.artisanId),
      ]);
      if (!client) return;
      await EmailNotificationService.workCompleted({
        clientEmail: client.email,
        clientName: client.fullName,
        orderId: p.orderId,
        serviceTitle: p.serviceTitle ?? "your repair",
        artisanName: artisan?.fullName ?? "Your artisan",
      });
    });

    console.log(`✅ Work completed notification sent to client: ${p.clientId}`);
  }

  private async handlePaymentRelease(event: any): Promise<void> {
    const {
      orderId,
      artisanId,
      clientId,
      amount,
      deviceType,
      deviceBrand,
      deviceModel,
      serviceRequired,
    } = event.payload ?? {};
    const device = { deviceType, deviceBrand, deviceModel, serviceRequired };

    await Promise.all([
      this.notifier.notify({
        userId: artisanId,
        type: "PAYMENT_RELEASED",
        title: "Payment Released",
        message: `${naira(amount)} has been released to your wallet for order ${orderId}.`,
        data: { artisanId, amount, ...device },
        link: { screen: "Wallet", orderId },
        push: {
          title: "Payment Released 💰",
          body: `${naira(amount)} has been added to your wallet.`,
        },
      }),
      this.notifier.notify({
        userId: clientId,
        type: "PAYMENT_RELEASED",
        title: "Payment Released",
        message: `Your payment of ${naira(amount)} has been released to the artisan for order ${orderId}.`,
        data: { artisanId, amount, ...device },
        link: { screen: "OrderDetail", orderId },
        push: {
          title: "Payment Released 💰",
          body: `Your payment of ${naira(amount)} has been released to the artisan.`,
        },
      }),
    ]);

    await this.sendEmail("OrderPaymentReleased", async () => {
      const artisan = await this.getUserInfo(artisanId);
      if (!artisan) return;
      await EmailNotificationService.paymentReleased({
        artisanEmail: artisan.email,
        artisanName: artisan.fullName,
        orderId,
        amount,
      });
    });

    console.log(
      `✅ Payment released notifications sent for order: ${orderId}`,
    );
  }

  private async handleOrderCancelled(event: any): Promise<void> {
    const p = event.payload ?? {};
    const device = {
      cancelledAt: p.cancelledAt,
      deviceType: p.deviceType,
      deviceBrand: p.deviceBrand,
      deviceModel: p.deviceModel,
      serviceRequired: p.serviceRequired,
    };

    await Promise.all([
      this.notifier.notify({
        userId: p.artisanId,
        type: "ORDER_CANCELLED",
        title: "Order Cancelled",
        message: "The client has cancelled their order.",
        data: { clientId: p.clientId, ...device },
        link: { screen: "Orders", orderId: p.orderId },
        push: { body: "A client has cancelled their order." },
      }),
      // The client cancelled it themselves: in-app record only, no push
      this.notifier.notify({
        userId: p.clientId,
        type: "ORDER_CANCELLED",
        title: "Order Cancelled",
        message:
          "Your order has been cancelled and your funds will be refunded.",
        data: device,
        link: { screen: "Orders", orderId: p.orderId },
        push: false,
      }),
    ]);

    // Email to artisan only (client already knows — they cancelled)
    await this.sendEmail("OrderCancelled", async () => {
      const artisan = await this.getUserInfo(p.artisanId);
      if (!artisan) return;
      await EmailNotificationService.orderCancelled({
        artisanEmail: artisan.email,
        artisanName: artisan.fullName,
        orderId: p.orderId,
        serviceTitle: p.serviceTitle ?? "a repair",
      });
    });

    console.log(`✅ Order cancelled notifications sent for order: ${p.orderId}`);
  }

  private async handleDisputeResolved(event: any): Promise<void> {
    const { orderId, clientId, artisanId, resolution, note } =
      event.payload ?? {};

    const clientMessage =
      resolution === "REFUND_CLIENT"
        ? `Your dispute for order ${orderId} has been resolved. Your funds have been refunded to your wallet.`
        : `Your dispute for order ${orderId} has been resolved. Payment has been released to the artisan.`;

    const artisanMessage =
      resolution === "RELEASE_TO_ARTISAN"
        ? `The dispute for order ${orderId} has been resolved in your favour. Payment has been released to your wallet.`
        : `The dispute for order ${orderId} has been resolved. Funds have been refunded to the client.`;

    const link = { screen: "OrderDetail", orderId };
    await Promise.all([
      this.notifier.notify({
        userId: clientId,
        type: "ORDER_ACCEPTED",
        title: "Dispute Resolved",
        message: clientMessage,
        data: { resolution, note },
        link,
      }),
      this.notifier.notify({
        userId: artisanId,
        type: "ORDER_ACCEPTED",
        title: "Dispute Resolved",
        message: artisanMessage,
        data: { resolution, note },
        link,
      }),
    ]);

    console.log(`✅ Dispute resolution notifications sent for order: ${orderId}`);
  }

  // Not published by any service at the moment (kept for when it is).
  private async handleOrderCompleted(event: any): Promise<void> {
    const { orderId, clientId, artisanId } = event.payload ?? {};
    await this.notifier.notify({
      userId: clientId,
      type: "BOOKING_CONFIRMED",
      title: "Order Completed",
      message: "Your order has been completed successfully!",
      data: { artisanId },
      link: { screen: "OrderDetail", orderId },
    });
  }

  // Not published by any service at the moment (kept for when it is).
  // In-app only: payment pushes come from the wallet/escrow events.
  private async handlePaymentProcessed(event: any): Promise<void> {
    const { orderId, clientId, artisanId, amount, reference } =
      event.payload ?? {};
    await Promise.all([
      this.notifier.notify({
        userId: clientId,
        type: "PAYMENT_PROCESSED",
        title: "Payment Processed",
        message: `Your payment of ${naira(amount)} has been processed successfully.`,
        data: { amount, reference },
        link: { screen: "OrderDetail", orderId },
        push: false,
      }),
      this.notifier.notify({
        userId: artisanId,
        type: "PAYMENT_PROCESSED",
        title: "Payment Received",
        message: `You have received a payment of ${naira(amount)}.`,
        data: { amount, reference },
        link: { screen: "OrderDetail", orderId },
        push: false,
      }),
    ]);
  }

  // ------------------------------------------------------------------
  // Services
  // ------------------------------------------------------------------

  private async handleServiceCreated(event: any): Promise<void> {
    const { artisanId, serviceId, serviceName, title } = event.payload ?? {};
    // In-app only: the artisan just did this themselves
    await this.notifier.notify({
      userId: artisanId,
      type: "SERVICE_CREATED",
      title: "New Service Created",
      message: `You have created a new service: ${serviceName ?? title}.`,
      data: { serviceId, serviceName: serviceName || title },
      push: false,
    });
  }

  // ------------------------------------------------------------------
  // Wallet
  // ------------------------------------------------------------------

  private async handleWalletTopUp(event: any): Promise<void> {
    const { userId, amount, reference } = event.payload ?? {};
    await this.notifier.notify({
      userId,
      type: "WALLET_TOPUP",
      title: "Wallet Top-Up Successful",
      message: `Your wallet has been credited with ${naira(amount)}.`,
      data: { amount, reference },
      link: { screen: "Wallet" },
    });
    console.log(`Wallet top-up notification created for user: ${userId}`);
  }

  private async handleWalletWithdrawal(event: any): Promise<void> {
    const { userId, amount, accountNumber, status } = event.payload ?? {};
    const isSuccess = status === "SUCCESS";
    const last4 = String(accountNumber ?? "").slice(-4);

    await this.notifier.notify({
      userId,
      type: isSuccess ? "PAYMENT_RELEASED" : "PAYMENT_PROCESSED",
      title: isSuccess ? "Withdrawal Successful" : "Withdrawal Failed",
      message: isSuccess
        ? `${naira(amount)} has been successfully sent to your account ending in ${last4}.`
        : `Your withdrawal of ${naira(amount)} didn't go through. The money is back in your earnings.`,
      data: { amount, accountNumber: last4, status },
      link: { screen: "Wallet" },
    });
    console.log(`✅ Withdrawal notification sent to user: ${userId}`);
  }

  private async handleWalletTransferReceived(event: any): Promise<void> {
    const { userId, senderName, amount, reference, note } = event.payload ?? {};
    await this.notifier.notify({
      userId,
      type: "WALLET_TOPUP",
      title: "Money received",
      message: `${senderName} sent you ${naira(amount)}${note ? ` — "${note}"` : ""}. It's in your Fixserv wallet.`,
      data: { amount, reference, senderName },
      link: { screen: "Wallet" },
    });
    console.log(`✅ Transfer-received notification sent to user: ${userId}`);
  }

  private async handleWalletTopUpFailed(event: any): Promise<void> {
    const { userId, amount, reason } = event.payload ?? {};
    await this.notifier.notify({
      userId,
      type: "PAYMENT_PROCESSED",
      title: "Wallet Top-Up Failed",
      message: `Your wallet top-up of ${naira(amount)} failed. Reason: ${reason}. Please try again.`,
      data: { amount, reason },
      link: { screen: "Wallet" },
    });
    console.log(`✅ Failed top-up notification sent to user: ${userId}`);
  }

  // ------------------------------------------------------------------
  // Fixpoints
  // ------------------------------------------------------------------

  private async handleFixpointsAwarded(event: any): Promise<void> {
    const { userId, points, reason, totalPoints, metadata } =
      event.payload ?? {};
    const config = this.getFixpointsNotificationConfig(reason, points, totalPoints);

    await this.notifier.notify({
      userId,
      type: "FIXPOINTS_AWARDED",
      title: config.title,
      message: config.message,
      data: { points, reason, totalPoints, ...metadata },
      link: { screen: "Fixpoints" },
    });
    console.log(
      `✅ Fixpoints notification sent to user ${userId} [${reason}]: +${points}pts`,
    );
  }

  private getFixpointsNotificationConfig(
    reason: string,
    points: number,
    totalPoints: number,
  ): { title: string; message: string } {
    const remaining = Math.max(0, 1000 - totalPoints);
    const progressNote =
      totalPoints >= 1000
        ? "You can now redeem your Fixpoints for cash!"
        : `You need ${remaining} more points to redeem.`;

    const configs: Record<string, { title: string; message: string }> = {
      SIGNUP_BONUS: {
        title: "Welcome Bonus! 🎉",
        message: `You've earned ${points} Fixpoints for joining Fixserv! ${progressNote}`,
      },
      VERIFICATION_BONUS: {
        title: "Verification Bonus! ✅",
        message: `Your account is verified! You've earned ${points} Fixpoints. ${progressNote}`,
      },
      PROFILE_COMPLETION_BONUS: {
        title: "Profile Complete! 🙌",
        message: `Your profile is looking great! You've earned ${points} Fixpoints for completing it. ${progressNote}`,
      },
      FIRST_BOOKING_BONUS: {
        title: "First Booking Bonus! 🛠️",
        message: `You've earned ${points} Fixpoints for confirming your first repair booking! ${progressNote}`,
      },
      FIRST_FEEDBACK_BONUS: {
        title: "Feedback Bonus! ⭐",
        message: `Thanks for your review! You've earned ${points} Fixpoints for your first feedback. ${progressNote}`,
      },
      REFERRAL_REWARD: {
        title: "Referral Bonus! 🎁",
        message: `Someone signed up with your referral code! You've earned ${points} Fixpoints. ${progressNote}`,
      },
    };

    return (
      configs[reason] ?? {
        title: "Fixpoints Earned!",
        message: `You've earned ${points} Fixpoints. Total: ${totalPoints}pts. ${progressNote}`,
      }
    );
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  // Emails are a bonus: a failure is logged and never stops anything else
  private async sendEmail(label: string, send: () => Promise<void>) {
    try {
      await send();
    } catch (error: any) {
      console.error(`Email for ${label} failed:`, error.message);
    }
  }

  private async getUserInfo(
    userId: string,
  ): Promise<{ email: string; fullName: string } | null> {
    if (!userId) return null;
    try {
      const res = await axios.get(
        `${process.env.USER_MANAGEMENT_URL}/user/${userId}`,
        { timeout: 5000, headers: { "X-Internal-Service": "true" } },
      );
      return { email: res.data.email, fullName: res.data.fullName };
    } catch {
      return null; // non-fatal — email just won't send
    }
  }
}
