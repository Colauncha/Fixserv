import { BadRequestError } from "@fixserv-colauncha/shared";
import {
  ArtisanLocationRepository,
  GeoPoint,
  NearbyArtisan,
} from "../../domain/repositories/artisanLocationRepository";

const MAX_RADIUS_KM = 50;
const MAX_IDS = 1000;

// Throws if lat/lng are missing or out of range; returns them as numbers
export function parseGeoPoint(latitude: unknown, longitude: unknown): GeoPoint {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new BadRequestError("Valid latitude and longitude are required");
  }
  return { latitude: lat, longitude: lng };
}

export class ArtisanLocationService {
  constructor(private repo: ArtisanLocationRepository) {}

  async updateMyLocation(
    artisanId: string,
    latitude: unknown,
    longitude: unknown,
    area?: string,
  ) {
    const point = parseGeoPoint(latitude, longitude);
    const cleanArea = typeof area === "string" ? area.trim().slice(0, 100) : undefined;

    const updated = await this.repo.updateGeoLocation(artisanId, point, cleanArea);
    if (!updated) throw new BadRequestError("Artisan profile not found");

    return { ...point, area: cleanArea };
  }

  async getMyLocation(artisanId: string) {
    return this.repo.getGeoLocation(artisanId);
  }

  async findNearby(params: {
    latitude: unknown;
    longitude: unknown;
    radiusKm?: unknown;
    artisanIds?: unknown;
    excludeIds?: unknown;
    limit?: unknown;
  }): Promise<NearbyArtisan[]> {
    const point = parseGeoPoint(params.latitude, params.longitude);

    const radiusKm = Math.min(Number(params.radiusKm) || 10, MAX_RADIUS_KM);
    const limit = Math.min(Number(params.limit) || 50, 200);

    const toIds = (v: unknown) =>
      Array.isArray(v) ? v.map(String).slice(0, MAX_IDS) : undefined;

    const artisanIds = toIds(params.artisanIds);
    // Caller asked for "only these artisans" but the list is empty → none
    if (artisanIds && artisanIds.length === 0) return [];

    return this.repo.findNearby(point, radiusKm, {
      artisanIds,
      excludeIds: toIds(params.excludeIds),
      limit,
    });
  }
}
