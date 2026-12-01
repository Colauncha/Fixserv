import { BaseEvent } from "@fixserv-colauncha/shared";

export class ServiceCreatedEvent extends BaseEvent {
  eventName = "ServiceCreated";
  version = 1;

  constructor(
    public payload: {
      serviceId: string;
      artisanId: string;
      title: string;
      description: string;
      bio: string;
      price: number;
      estimatedDuration: string;
      skillSet: string[];
      isActive: boolean;
      rating: number;
      pricingType?: string; // STARTING_FROM | QUOTE_AFTER_INSPECTION
      serviceModes?: string[]; // WORKSHOP_DROP_OFF | HOME_VISIT
      trade?: string;
    },
  ) {
    super(payload);
  }
}

export class ServiceUpdatedEvent extends BaseEvent {
  eventName = "ServiceUpdated";
  version = 1;

  constructor(
    public payload: {
      serviceId: string;
      artisanId: string;
      title?: string;
      description?: string;
      bio?: string;
      price?: number;
      estimatedDuration?: string;
      skillSet?: string[];
      isActive?: boolean;
      pricingType?: string;
      serviceModes?: string[];
      trade?: string;
    },
  ) {
    super(payload);
  }
}

export class ServiceDeletedEvent extends BaseEvent {
  eventName = "ServiceDeleted";
  version = 1;

  constructor(
    public payload: {
      serviceId: string;
      artisanId: string;
    },
  ) {
    super(payload);
  }
}

// Call-out fee / 7-day guarantee changed ("Services and rates" screen).
// order-management snapshots the guarantee onto quotes; search shows a badge.
export class ArtisanRatesUpdatedEvent extends BaseEvent {
  eventName = "ArtisanRatesUpdated";
  version = 1;

  constructor(
    public payload: {
      artisanId: string;
      callOutFee: number;
      offersGuarantee: boolean;
      guaranteeDays: number;
    },
  ) {
    super(payload);
  }
}
