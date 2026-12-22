import { BaseEvent } from "@fixserv-colauncha/shared";
import { BusinessHoursSchedule } from "../domain/value-objects/businessHours";

export class ArtisanCreatedEvent extends BaseEvent {
  eventName = "ArtisanCreated";
  version = 1;

  constructor(
    public payload: {
      userId: string;
      fullName: string;
      skills: string[];
      businessName: string;
      location: string;
      rating: number;
      categories: string[];
      // Left out = default hours (Mon–Fri 09:00–17:00)
      businessHours?: BusinessHoursSchedule;
    },
  ) {
    super(payload);
  }
}
