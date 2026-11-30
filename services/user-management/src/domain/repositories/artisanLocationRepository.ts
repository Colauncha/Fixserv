export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface NearbyArtisan {
  artisanId: string;
  fullName: string;
  businessName?: string;
  location?: string; // human-readable area, e.g. "Yaba"
  rating?: number;
  distanceKm: number;
}

export interface ArtisanLocationRepository {
  // Saves the artisan's GPS position (and optionally the readable area name)
  updateGeoLocation(
    artisanId: string,
    point: GeoPoint,
    area?: string,
  ): Promise<boolean>;

  getGeoLocation(artisanId: string): Promise<(GeoPoint & { area?: string }) | null>;

  // Artisans within radiusKm of point, nearest first. If artisanIds is given,
  // only those artisans are considered (used for "nearby AND matching").
  findNearby(
    point: GeoPoint,
    radiusKm: number,
    options?: { artisanIds?: string[]; excludeIds?: string[]; limit?: number },
  ): Promise<NearbyArtisan[]>;
}
