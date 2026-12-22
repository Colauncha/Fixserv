import { BaseEvent } from "@fixserv-colauncha/shared";
import { BusinessHoursSchedule } from "../domain/value-objects/businessHours";

export class ArtisanUpdatedEvent extends BaseEvent {
  eventName = "ArtisanUpdated";
  version = 1;

  constructor(
    public payload: {
      userId: string;
      fullName: string;
      businessName: string;
      location: string;
      skills: string[];
      categories: string[];
      // Full weekly schedule; search uses it for "available now".
      // Left out when the publisher didn't change hours.
      businessHours?: BusinessHoursSchedule;
    },
  ) {
    super(payload);
  }
}
