import { Request, Response } from "express";
import {
  ArtisanLocationService,
  parseGeoPoint,
} from "../../application/services/artisanLocationService";
import { WorkshopService } from "../../application/services/workshopService";

export class ArtisanLocationController {
  constructor(private service: ArtisanLocationService) {}

  // PATCH /api/admin/artisan/location   (artisan token)
  // body: { latitude, longitude, area? }  — the app sends the phone's GPS
  async updateMyLocation(req: Request, res: Response) {
    const { latitude, longitude, area, workshop, submitWorkshop } = req.body;

    // "Verify your workshop": address + pin (step 1) and/or submit (step 4).
    // The pin also becomes the artisan location used for "near you".
    if (workshop || submitWorkshop) {
      const point =
        latitude !== undefined || longitude !== undefined
          ? parseGeoPoint(latitude, longitude)
          : undefined;
      const result = await WorkshopService.update(req.currentUser!.id, {
        ...point,
        workshop,
        submitWorkshop: submitWorkshop === true || submitWorkshop === "true",
      });
      return res.status(200).json({ message: result.notes.join(" ") || "Workshop saved", ...result });
    }

    const location = await this.service.updateMyLocation(
      req.currentUser!.id,
      latitude,
      longitude,
      area,
    );
    res.status(200).json({ message: "Location updated", location });
  }

  // GET /api/admin/artisan/location   (artisan token)
  async getMyLocation(req: Request, res: Response) {
    const [location, owner] = await Promise.all([
      this.service.getMyLocation(req.currentUser!.id),
      WorkshopService.getForOwner(req.currentUser!.id),
    ]);
    // workshop = exact address (owner only); verification = the checklist
    res.status(200).json({ location, ...owner });
  }

  // POST /api/admin/internal/artisans/nearby   (service-to-service)
  // body: { latitude, longitude, radiusKm?, artisanIds?, excludeIds?, limit? }
  async findNearby(req: Request, res: Response) {
    const artisans = await this.service.findNearby(req.body);
    res.status(200).json({ artisans });
  }
}
