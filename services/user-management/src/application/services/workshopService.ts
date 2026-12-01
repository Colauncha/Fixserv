import { BadRequestError, RedisEventBus } from "@fixserv-colauncha/shared";
import { ArtisanModel } from "../../infrastructure/persistence/models/artisan";
import { invalidateUserCache } from "../../infrastructure/utils/refreshUserCache";
import { DocumentKind } from "../../domain/value-objects/certificate";
import {
  WORKSHOP_RULES,
  distanceMeters,
  hasWorkshopAddress,
  publicArea,
  verificationSummary,
} from "../../domain/value-objects/verification";

const eventBus = RedisEventBus.instance(process.env.REDIS_URL);

const TEXT_FIELDS = ["shopName", "state", "lga", "street", "shopNumber", "blockFloor", "landmark"] as const;
const REQUIRED = ["shopName", "state", "lga", "street"] as const;
// Changing these after documents exist means the proof of address no longer fits
const ADDRESS_FIELDS = ["state", "lga", "street", "shopNumber", "blockFloor"] as const;

function clean(v: unknown, max = 80): string | undefined {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim().replace(/\s+/g, " ");
  return s ? s.slice(0, max) : undefined;
}

async function loadArtisan(artisanId: string) {
  const doc: any = await ArtisanModel.findById(artisanId)
    .select("_id fullName workshop certificates geoLocation")
    .lean();
  if (!doc) throw new BadRequestError("Artisan profile not found");
  return doc;
}

async function safeInvalidate(artisanId: string) {
  await invalidateUserCache(artisanId).catch((e) =>
    console.error(`Cache invalidation failed for ${artisanId}:`, e.message),
  );
}

export class WorkshopService {
  // Workshop pin as [lng, lat] (photos are checked against it)
  static async getPin(artisanId: string): Promise<[number, number] | null> {
    const doc: any = await ArtisanModel.findById(artisanId).select("workshop.location").lean();
    const c = doc?.workshop?.location?.coordinates;
    return Array.isArray(c) && c.length === 2 ? [c[0], c[1]] : null;
  }

  // ===================================================================
  // Step 1 "Where is your workshop" and step 4 "Check and submit".
  // Called from PATCH /api/admin/artisan/location (existing route):
  //   { latitude, longitude, workshop: { shopName, state, lga, street,
  //     shopNumber?, blockFloor?, landmark? } }       → save address + pin
  //   { submitWorkshop: true }                         → submit for review
  // ===================================================================
  static async update(
    artisanId: string,
    input: { latitude?: number; longitude?: number; workshop?: any; submitWorkshop?: boolean },
  ) {
    const artisan = await loadArtisan(artisanId);
    const old = artisan.workshop ?? null;
    const notes: string[] = [];

    if (input.workshop) {
      const next: any = { ...(old ?? {}) };
      for (const f of TEXT_FIELDS) {
        if (f in input.workshop) next[f] = clean(input.workshop[f], f === "landmark" ? 120 : 80);
      }
      for (const f of REQUIRED) {
        if (!next[f]) throw new BadRequestError(`workshop.${f} is required`);
      }

      const hasPoint = input.latitude !== undefined && input.longitude !== undefined;
      if (hasPoint) {
        next.location = { type: "Point", coordinates: [Number(input.longitude), Number(input.latitude)] };
      } else if (!old?.location?.coordinates) {
        throw new BadRequestError("Drop the pin on your workshop (latitude and longitude)");
      }

      // What has to be redone?
      const docs = artisan.certificates ?? [];
      const toRemove: string[] = [];
      const oldPin = old?.location?.coordinates;
      const moved =
        oldPin && next.location?.coordinates
          ? distanceMeters(oldPin, next.location.coordinates)
          : 0;
      if (moved > WORKSHOP_RULES.PIN_MOVE_RESETS_M) {
        toRemove.push(...docs.filter((d: any) => d.kind === DocumentKind.WORKSHOP_PHOTO).map((d: any) => d.id));
        if (toRemove.length) notes.push("Your pin moved, so please retake the two workshop photos.");
      }
      const addressChanged = ADDRESS_FIELDS.some((f) => (old?.[f] ?? undefined) !== (next[f] ?? undefined));
      if (old && addressChanged) {
        const proofs = docs.filter((d: any) => d.kind === DocumentKind.PROOF_OF_ADDRESS).map((d: any) => d.id);
        if (proofs.length) notes.push("Your address changed, so please add a new proof of address.");
        toRemove.push(...proofs);
      }
      // Any real change after submitting goes back to draft (needs a new submit)
      const changed = moved > 0 || addressChanged || old?.shopName !== next.shopName;
      if (old?.submittedAt && changed) {
        next.submittedAt = undefined;
        next.verifiedAt = undefined;
        notes.push(
          old.status === "VERIFIED"
            ? "Your workshop changed, so it needs to be verified again."
            : "Submit again when you are ready.",
        );
      }
      next.status = next.submittedAt ? old?.status ?? "IN_REVIEW" : "DRAFT";
      next.updatedAt = new Date();

      const $set: any = { workshop: next, location: publicArea(next) ?? undefined };
      // The workshop pin is where clients drop off — use it for "near you" matching
      if (hasPoint) $set.geoLocation = next.location;
      const update: any = { $set };
      if (toRemove.length) update.$pull = { certificates: { id: { $in: [...new Set(toRemove)] } } };
      await ArtisanModel.updateOne({ _id: artisanId }, update);
    }

    if (input.submitWorkshop) {
      const fresh = await loadArtisan(artisanId);
      const summary = verificationSummary(fresh.certificates ?? [], fresh.workshop);
      if (!fresh.workshop) throw new BadRequestError("Add your workshop address first");
      if (summary.workshop.status !== "DRAFT") {
        throw new BadRequestError(
          summary.workshop.status === "VERIFIED"
            ? "Your workshop is already verified"
            : "Your workshop is already submitted",
        );
      }
      if (summary.workshop.missing.length) {
        throw new BadRequestError(`Before submitting, add: ${summary.workshop.missing.join(", ")}`);
      }
      await ArtisanModel.updateOne(
        { _id: artisanId },
        { $set: { "workshop.submittedAt": new Date(), "workshop.status": "IN_REVIEW", "workshop.updatedAt": new Date() } },
      );
      notes.push("Submitted. We'll review your workshop and let you know.");
    }

    const result = await this.refresh(artisanId);
    return { ...result, notes };
  }

  // ===================================================================
  // Recompute and store workshop.status after any change (upload,
  // delete, admin review, address change). Emits WorkshopVerifiedEvent
  // when it becomes VERIFIED.
  // ===================================================================
  static async refresh(artisanId: string) {
    const artisan = await loadArtisan(artisanId);
    const summary = verificationSummary(artisan.certificates ?? [], artisan.workshop);
    const w = artisan.workshop;

    if (w) {
      const status = summary.workshop.status === "NOT_STARTED" ? "DRAFT" : summary.workshop.status;
      const becameVerified = status === "VERIFIED" && w.status !== "VERIFIED";
      const $set: any = {
        "workshop.status": status,
        "workshop.locationCheckedAt": summary.workshop.locationCheckedAt ?? undefined,
      };
      if (becameVerified) $set["workshop.verifiedAt"] = new Date();
      if (status !== "VERIFIED" && w.verifiedAt) $set["workshop.verifiedAt"] = undefined;

      if (status !== w.status || becameVerified || $set["workshop.locationCheckedAt"] !== w.locationCheckedAt) {
        await ArtisanModel.updateOne({ _id: artisanId }, { $set });
      }

      if (becameVerified) {
        try {
          await eventBus.publish("user_events", {
            eventName: "WorkshopVerifiedEvent",
            payload: {
              userId: artisanId,
              shopName: w.shopName,
              area: publicArea(w),
              verifiedAt: new Date(),
            },
          } as any);
        } catch (e: any) {
          console.error("Failed to publish WorkshopVerifiedEvent:", e.message);
        }
      }
    }
    await safeInvalidate(artisanId);
    return this.getForOwner(artisanId);
  }

  // Owner / admin view: exact address + the full checklist
  static async getForOwner(artisanId: string) {
    const artisan = await loadArtisan(artisanId);
    const w = artisan.workshop ?? null;
    const c = w?.location?.coordinates;
    return {
      workshop: w
        ? {
            shopName: w.shopName ?? null,
            state: w.state ?? null,
            lga: w.lga ?? null,
            street: w.street ?? null,
            shopNumber: w.shopNumber ?? null,
            blockFloor: w.blockFloor ?? null,
            landmark: w.landmark ?? null,
            latitude: c?.[1] ?? null,
            longitude: c?.[0] ?? null,
            publicArea: publicArea(w), // what clients see before booking
            hasAddress: hasWorkshopAddress(w),
          }
        : null,
      verification: verificationSummary(artisan.certificates ?? [], w),
    };
  }

  // Before adding an ID / workshop document: which older documents it
  // replaces (same kind, same photo slot). Throws when replacing isn't allowed.
  static async documentsReplacedBy(artisanId: string, kind: DocumentKind, meta?: any): Promise<string[]> {
    if (kind === DocumentKind.SKILL) return [];
    const artisan = await loadArtisan(artisanId);
    const docs: any[] = artisan.certificates ?? [];

    if (kind === DocumentKind.GOVERNMENT_ID) {
      if (docs.some((d) => d.kind === kind && d.status === "APPROVED")) {
        throw new BadRequestError("Your ID is already verified");
      }
      return docs.filter((d) => d.kind === kind).map((d) => d.id);
    }

    if (artisan.workshop?.status === "VERIFIED") {
      throw new BadRequestError(
        "Your workshop is verified. To change it, update your workshop address first.",
      );
    }
    return docs
      .filter((d) => d.kind === kind && (kind !== DocumentKind.WORKSHOP_PHOTO || d.meta?.slot === meta?.slot))
      .map((d) => d.id);
  }

  static async removeDocuments(artisanId: string, ids: string[]) {
    if (!ids.length) return;
    await ArtisanModel.updateOne({ _id: artisanId }, { $pull: { certificates: { id: { $in: ids } } } });
  }
}
