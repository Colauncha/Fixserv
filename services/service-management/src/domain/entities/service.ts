import { SkillSet } from "../../modules-from-other-services/domain/value-objects/skillSet";
import { ServiceDetails } from "../value-objects/serviceDetails";
import { PricingType, ServiceMode } from "../value-objects/serviceOptions";

export class Service {
  constructor(
    public readonly id: string,
    public readonly artisanId: string,
    public readonly details: ServiceDetails,
    public isActive: boolean,
    public rating: number,
    public skillSet: SkillSet,
    // Mobile "Services and rates" fields (defaults keep old services valid)
    public pricingType: PricingType = "STARTING_FROM",
    public serviceModes: ServiceMode[] = ["WORKSHOP_DROP_OFF"],
    public trade?: string, // e.g. "PHONES & LAPTOPS" (artisan category)
    public reviewCount: number = 0,
  ) {}

  // A QUOTE_AFTER_INSPECTION service has no fixed price, so it can only be
  // booked through a job request + quote (order-management enforces this).
  get canBeBookedDirectly(): boolean {
    return this.pricingType === "STARTING_FROM" && this.details.price > 0;
  }
}
