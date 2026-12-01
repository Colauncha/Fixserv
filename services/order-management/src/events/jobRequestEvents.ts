import { BaseEvent } from "@fixserv-colauncha/shared";

// Published on the "order_events" channel. notifications-service can
// subscribe to these to push "New request nearby" / "You got a quote" etc.

export class JobRequestCreatedEvent extends BaseEvent {
  eventName = "JobRequestCreated";
  version = 1;
  constructor(
    public payload: {
      requestId: string;
      clientId: string;
      artisanIds: string[]; // everyone it was sent to — notify each
      title: string;
      area?: string;
      respondBy: string;
    },
  ) {
    super(payload);
  }
}

export class QuoteSubmittedEvent extends BaseEvent {
  eventName = "QuoteSubmitted";
  version = 1;
  constructor(
    public payload: {
      requestId: string;
      clientId: string; // notify the client
      artisanId: string;
      quoteId: string;
      total: number;
      isEdit: boolean;
      expiresAt: string;
    },
  ) {
    super(payload);
  }
}

export class QuoteAcceptedEvent extends BaseEvent {
  eventName = "QuoteAccepted";
  version = 1;
  constructor(
    public payload: {
      requestId: string;
      orderId: string;
      clientId: string;
      artisanId: string; // notify: "You're booked"
      notSelectedArtisanIds: string[]; // optionally notify: "Client chose another quote"
      total: number;
    },
  ) {
    super(payload);
  }
}

export class JobRequestClosedEvent extends BaseEvent {
  eventName = "JobRequestClosed";
  version = 1;
  constructor(
    public payload: {
      requestId: string;
      clientId: string;
      reason: "CANCELLED" | "EXPIRED";
      artisanIds: string[];
    },
  ) {
    super(payload);
  }
}
