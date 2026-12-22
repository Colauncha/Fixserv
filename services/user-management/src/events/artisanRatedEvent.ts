import { BaseEvent } from "@fixserv-colauncha/shared";

// Published on "artisan_events" after an artisan's average rating is saved
// (AuthController.updateArtisanRating). search-and-discovery keeps a copy.
export class ArtisanRatedEvent extends BaseEvent {
  eventName = "ArtisanRated";
  version = 1;

  constructor(
    public payload: {
      artisanId: string;
      newRating: number;
      reviewCount?: number;
    }
  ) {
    super(payload);
  }
}
