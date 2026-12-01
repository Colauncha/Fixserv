import { Service } from "../../domain/entities/service";
import { ServiceDetails } from "../../domain/value-objects/serviceDetails";
import { SkillSet } from "../../modules-from-other-services/domain/value-objects/skillSet";

// One place that turns a Mongo service document into the domain Service
// (used by the repository and the DataLoader so they can't drift apart)
export function serviceFromDoc(doc: any): Service {
  return new Service(
    String(doc._id),
    doc.artisanId,
    new ServiceDetails(
      doc.title,
      doc.description,
      doc.bio || "",
      doc.price,
      doc.estimatedDuration,
    ),
    doc.isActive,
    doc.rating,
    SkillSet.create(doc.skillSet || []),
    doc.pricingType || "STARTING_FROM",
    doc.serviceModes?.length ? doc.serviceModes : ["WORKSHOP_DROP_OFF"],
    doc.trade || undefined,
    doc.reviewCount || 0,
  );
}

// API shape returned to the apps (flat, includes the new fields)
export function serviceToJson(service: Service) {
  return {
    id: service.id,
    artisanId: service.artisanId,
    title: service.details.title,
    description: service.details.description,
    bio: service.details.bio,
    price: service.details.price,
    estimatedDuration: service.details.estimatedDuration,
    pricingType: service.pricingType,
    serviceModes: service.serviceModes,
    trade: service.trade,
    isActive: service.isActive,
    rating: service.rating,
    reviewCount: service.reviewCount,
    skillSet: service.skillSet.toArray(),
  };
}
