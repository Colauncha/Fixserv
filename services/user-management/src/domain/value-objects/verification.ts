import { BadRequestError } from "@fixserv-colauncha/shared";
import { DocumentKind } from "./certificate";

// =====================================================================
// Artisan verification ("Verification" + "Verify your workshop" screens)
//
//   Identity   — approved GOVERNMENT_ID document        → "You are verified"
//   Skills     — approved SKILL certificates             → "certified"
//   Workshop   — address + pin, 2 photos taken at the pin, proof of address,
//                submitted, every document approved, AND identity + at least
//                one skill certificate approved          → "Verified workshop"
//
// All documents are uploaded through the existing certificate upload route
// (POST /api/artisan/:id/upload-certificates, field "kind") and reviewed
// through the existing admin review route. Workshop status is recomputed
// after every change (WorkshopService.refresh).
// =====================================================================

export const ID_TYPES = [
  "NIN_SLIP",
  "NIN_CARD",
  "VOTERS_CARD",
  "DRIVERS_LICENCE",
  "INTERNATIONAL_PASSPORT",
] as const;

export const PROOF_TYPES = [
  "SHOP_RENT_RECEIPT",
  "UTILITY_BILL",
  "MARKET_ASSOCIATION_CARD",
  "BUSINESS_REGISTRATION",
] as const;

export const PHOTO_SLOTS = ["FRONT", "INSIDE"] as const;

export const WORKSHOP_RULES = {
  PHOTO_MAX_DISTANCE_M: 150, // photo must be taken within 150 m of the pin
  PHOTO_MAX_AGE_MIN: 15, // and uploaded within 15 minutes of taking it
  PROOF_MAX_AGE_MONTHS: 6, // "dated in the last 6 months"
  PIN_MOVE_RESETS_M: 150, // moving the pin further than this needs new photos
};

const LABELS: Record<string, string> = {
  NIN_SLIP: "NIN slip",
  NIN_CARD: "NIN card",
  VOTERS_CARD: "Voter's card",
  DRIVERS_LICENCE: "Driver's licence",
  INTERNATIONAL_PASSPORT: "International passport",
  SHOP_RENT_RECEIPT: "Shop rent receipt",
  UTILITY_BILL: "Utility bill",
  MARKET_ASSOCIATION_CARD: "Market association card",
  BUSINESS_REGISTRATION: "Business registration (CAC)",
  FRONT: "Shop front",
  INSIDE: "Inside, where you work",
};
export const labelOf = (code: string) => LABELS[code] ?? code;

export type WorkshopStatus = "NOT_STARTED" | "DRAFT" | "IN_REVIEW" | "CHANGES_NEEDED" | "VERIFIED";

// Metres between two [lng, lat] points
export function distanceMeters(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

// ---------------- upload validation (by kind) ----------------

export function parseDocumentKind(value: unknown): DocumentKind {
  const kind = String(value ?? "SKILL").toUpperCase();
  if (!(Object.values(DocumentKind) as string[]).includes(kind)) {
    throw new BadRequestError(
      `kind must be one of ${Object.values(DocumentKind).join(", ")}`,
    );
  }
  return kind as DocumentKind;
}

function oneOf<T extends readonly string[]>(value: unknown, list: T, field: string): T[number] {
  const v = String(value ?? "").toUpperCase();
  if (!list.includes(v)) throw new BadRequestError(`${field} must be one of ${list.join(", ")}`);
  return v as T[number];
}

// Validates the extra form fields for one document and returns its meta.
// `pin` is the workshop pin [lng, lat] (needed for photos).
export function buildDocumentMeta(
  kind: DocumentKind,
  body: any,
  file: Express.Multer.File,
  pin?: [number, number] | null,
  now = new Date(),
): { name: string; meta?: Record<string, any> } {
  const isImage = file.mimetype.startsWith("image/");

  switch (kind) {
    case DocumentKind.GOVERNMENT_ID: {
      const idType = oneOf(body.idType, ID_TYPES, "idType");
      return { name: `Government ID — ${labelOf(idType)}`, meta: { idType } };
    }

    case DocumentKind.WORKSHOP_PHOTO: {
      if (!isImage) throw new BadRequestError("Workshop photos must be images (JPG, PNG, WEBP)");
      if (!pin) throw new BadRequestError("Set your workshop address and pin first");
      const slot = oneOf(body.slot, PHOTO_SLOTS, "slot");

      // The app sends where/when the camera took the photo (camera only,
      // no gallery). Must be fresh and taken at the pin.
      const takenAt = new Date(body.takenAt);
      if (Number.isNaN(takenAt.getTime())) throw new BadRequestError("takenAt is required (ISO date)");
      const ageMin = (now.getTime() - takenAt.getTime()) / 60000;
      if (ageMin < -2) throw new BadRequestError("takenAt is in the future");
      if (ageMin > WORKSHOP_RULES.PHOTO_MAX_AGE_MIN) {
        throw new BadRequestError("This photo is too old. Take a new one with the camera.");
      }
      const lat = Number(body.latitude);
      const lng = Number(body.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new BadRequestError("latitude and longitude of the photo are required");
      }
      const distanceM = distanceMeters(pin, [lng, lat]);
      if (distanceM > WORKSHOP_RULES.PHOTO_MAX_DISTANCE_M) {
        throw new BadRequestError(
          `Photos must be taken at your workshop. You are about ${distanceM} m from the pin.`,
        );
      }
      return {
        name: `Workshop photo — ${labelOf(slot)}`,
        meta: { slot, takenAt, latitude: lat, longitude: lng, distanceM },
      };
    }

    case DocumentKind.PROOF_OF_ADDRESS: {
      const docType = oneOf(body.docType, PROOF_TYPES, "docType");
      const issuedAt = new Date(body.issuedAt);
      if (Number.isNaN(issuedAt.getTime())) {
        throw new BadRequestError("issuedAt (the date on the document) is required");
      }
      const oldest = new Date(now);
      oldest.setMonth(oldest.getMonth() - WORKSHOP_RULES.PROOF_MAX_AGE_MONTHS);
      if (issuedAt > now) throw new BadRequestError("issuedAt can't be in the future");
      if (issuedAt < oldest) {
        throw new BadRequestError(
          `The document must be dated in the last ${WORKSHOP_RULES.PROOF_MAX_AGE_MONTHS} months`,
        );
      }
      return { name: labelOf(docType), meta: { docType, issuedAt } };
    }

    default:
      return { name: "" }; // SKILL: name comes from certificateNames
  }
}

// ---------------- status ----------------

type Doc = { kind?: string; status: string; meta?: any; reviewedAt?: any; uploadedAt?: any; rejectionReason?: string; id: string; name: string };

const kindOf = (d: Doc) => d.kind ?? "SKILL";
// Newest document of a kind (and photo slot)
function latest(docs: Doc[], kind: string, slot?: string): Doc | undefined {
  return docs
    .filter((d) => kindOf(d) === kind && (!slot || d.meta?.slot === slot))
    .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime())[0];
}

export function hasWorkshopAddress(w: any): boolean {
  return !!(w?.shopName && w?.state && w?.lga && w?.street && w?.location?.coordinates?.length === 2);
}

// Everything the screens need, computed from the stored documents + workshop
export function verificationSummary(docs: Doc[], workshop: any) {
  const id = latest(docs, "GOVERNMENT_ID");
  const skills = docs.filter((d) => kindOf(d) === "SKILL");
  const front = latest(docs, "WORKSHOP_PHOTO", "FRONT");
  const inside = latest(docs, "WORKSHOP_PHOTO", "INSIDE");
  const proof = latest(docs, "PROOF_OF_ADDRESS");

  const identityApproved = id?.status === "APPROVED";
  const skillApproved = skills.some((s) => s.status === "APPROVED");
  const workshopDocs = [front, inside, proof];

  const steps = {
    address: hasWorkshopAddress(workshop),
    photos: { front: front?.status ?? null, inside: inside?.status ?? null, taken: [front, inside].filter(Boolean).length },
    proofOfAddress: proof?.status ?? null,
  };

  // What still stops a submit
  const missing: string[] = [];
  if (!id || id.status === "REJECTED") missing.push("GOVERNMENT_ID");
  if (!skills.some((s) => s.status !== "REJECTED")) missing.push("SKILL_CERTIFICATE");
  if (!steps.address) missing.push("WORKSHOP_ADDRESS");
  if (!front || front.status === "REJECTED") missing.push("PHOTO_FRONT");
  if (!inside || inside.status === "REJECTED") missing.push("PHOTO_INSIDE");
  if (!proof || proof.status === "REJECTED") missing.push("PROOF_OF_ADDRESS");

  let status: WorkshopStatus;
  if (!workshop) status = "NOT_STARTED";
  else if (!workshop.submittedAt) status = "DRAFT";
  else if (workshopDocs.some((d) => d?.status === "REJECTED") || id?.status === "REJECTED") status = "CHANGES_NEEDED";
  else if (
    steps.address &&
    workshopDocs.every((d) => d?.status === "APPROVED") &&
    identityApproved &&
    skillApproved
  )
    status = "VERIFIED";
  else status = "IN_REVIEW";

  const rejected = [id, front, inside, proof].filter((d) => d?.status === "REJECTED") as Doc[];

  return {
    verified: identityApproved, // "You are verified"
    identity: {
      governmentId: id
        ? { status: id.status, idType: id.meta?.idType, approvedAt: identityApproved ? id.reviewedAt : null, rejectionReason: id.rejectionReason ?? null }
        : null,
    },
    skills: {
      approved: skills.filter((s) => s.status === "APPROVED").length,
      inReview: skills.filter((s) => s.status === "PENDING").length,
      rejected: skills.filter((s) => s.status === "REJECTED").length,
    },
    workshop: {
      status,
      // Submit once. After that, re-uploading a rejected document puts the
      // workshop back IN_REVIEW by itself (no second submit).
      canSubmit: status === "DRAFT" && missing.length === 0,
      missing,
      steps,
      changesNeeded: rejected.map((d) => ({ documentId: d.id, name: d.name, reason: d.rejectionReason ?? null })),
      locationCheckedAt: front?.meta?.takenAt ?? null, // "Location checked on site at 8:41am"
      submittedAt: workshop?.submittedAt ?? null,
      verifiedAt: status === "VERIFIED" ? workshop?.verifiedAt ?? null : null,
    },
  };
}

// ---------------- privacy ----------------

// "Computer Village, Ikeja" — what everyone sees before booking
export function publicArea(w: any): string | null {
  if (!w) return null;
  return [w.street, w.lga].filter(Boolean).join(", ") || null;
}

export function publicWorkshop(w: any) {
  if (!w) return null;
  return {
    status: w.status ?? "DRAFT",
    verified: w.status === "VERIFIED",
    shopName: w.shopName ?? null,
    area: publicArea(w), // "Drop-off in Computer Village, Ikeja"
    verifiedAt: w.status === "VERIFIED" ? w.verifiedAt ?? null : null,
  };
}

// For responses seen by other people: no ID / workshop documents, no exact address
export function toPublicArtisanJSON(json: any) {
  if (!json || json.role !== "ARTISAN") return json;
  const { workshop, password, emailVerificationToken, ...rest } = json;
  return {
    ...rest,
    certificates: (json.certificates ?? []).filter((c: any) => (c.kind ?? "SKILL") === "SKILL"),
    workshop: publicWorkshop(workshop),
  };
}
