import { ArtisanModel } from "./models/artisan";
import {
  ArtisanLocationRepository,
  GeoPoint,
  NearbyArtisan,
} from "../../domain/repositories/artisanLocationRepository";

export class ArtisanLocationRepositoryImpl implements ArtisanLocationRepository {
  async updateGeoLocation(
    artisanId: string,
    point: GeoPoint,
    area?: string,
  ): Promise<boolean> {
    const $set: any = {
      // GeoJSON order is [longitude, latitude]
      geoLocation: {
        type: "Point",
        coordinates: [point.longitude, point.latitude],
      },
    };
    if (area) $set.location = area;

    const result = await ArtisanModel.updateOne({ _id: artisanId }, { $set });
    return result.matchedCount > 0;
  }

  async getGeoLocation(
    artisanId: string,
  ): Promise<(GeoPoint & { area?: string }) | null> {
    const doc: any = await ArtisanModel.findById(artisanId)
      .select("geoLocation location")
      .lean();
    const coords = doc?.geoLocation?.coordinates;
    if (!coords || coords.length !== 2) return null;
    return { longitude: coords[0], latitude: coords[1], area: doc.location };
  }

  async findNearby(
    point: GeoPoint,
    radiusKm: number,
    options: { artisanIds?: string[]; excludeIds?: string[]; limit?: number } = {},
  ): Promise<NearbyArtisan[]> {
    const query: any = { isSuspended: { $ne: true } };
    const idFilter: any = {};
    if (options.artisanIds) idFilter.$in = options.artisanIds;
    if (options.excludeIds?.length) idFilter.$nin = options.excludeIds;
    if (Object.keys(idFilter).length) query._id = idFilter;

    // $geoNear must be the first stage; it uses the 2dsphere index and
    // returns docs sorted nearest-first with the distance in metres.
    const docs = await ArtisanModel.aggregate([
      {
        $geoNear: {
          near: { type: "Point", coordinates: [point.longitude, point.latitude] },
          key: "geoLocation",
          distanceField: "distanceMeters",
          maxDistance: radiusKm * 1000,
          spherical: true,
          query,
        },
      },
      { $limit: options.limit ?? 50 },
      {
        $project: {
          fullName: 1,
          businessName: 1,
          location: 1,
          rating: 1,
          distanceMeters: 1,
        },
      },
    ]);

    return docs.map((d: any) => ({
      artisanId: String(d._id),
      fullName: d.fullName,
      businessName: d.businessName,
      location: d.location,
      rating: d.rating,
      distanceKm: Math.round((d.distanceMeters / 1000) * 10) / 10, // 6.2
    }));
  }
}
