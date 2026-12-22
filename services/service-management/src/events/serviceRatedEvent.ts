import { BaseEvent } from "@fixserv-colauncha/shared";

// Published on "service_events" after a service's average rating is saved
// (ServiceController.updateServiceRating). search-and-discovery and
// order-management keep a copy of the rating.
export class ServiceRatedEvent extends BaseEvent {
  eventName = "ServiceRated";
  version = 1;

  constructor(
    public payload: {
      serviceId: string;
      newRating: number;
      reviewCount?: number;
    }
  ) {
    super(payload);
  }
}
