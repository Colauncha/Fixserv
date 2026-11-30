import { Service } from "../entities/service";
import { PricingType, ServiceMode } from "../value-objects/serviceOptions";

export interface ServiceUpdates {
  title?: string;
  description?: string;
  bio?: string;
  price?: number;
  estimatedDuration?: string;
  isActive?: boolean;
  rating?: number;
  pricingType?: PricingType;
  serviceModes?: ServiceMode[];
  trade?: string;
}

export interface IServiceRepository {
  save(service: Service): Promise<void>;
  findById(id: string): Promise<Service | null>;
  findByArtisanId(artisanId: string): Promise<Service[]>;
  // Same service title already offered by this artisan (duplicate check)
  findByArtisanAndTitle(artisanId: string, title: string): Promise<Service | null>;
  activateService(id: string): Promise<void>;
  deactivateService(id: string): Promise<void>;
  updateService(id: string, updates: ServiceUpdates): Promise<void>;
  getServices(): Promise<Service[]>;
  deleteService(id: string): Promise<void>;
  getPaginatedServices(page: number, limit: number): Promise<Service[]>;
}
