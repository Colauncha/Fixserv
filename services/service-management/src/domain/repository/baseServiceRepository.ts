import { BaseService } from "../entities/baseService";

export interface IBaseServiceRepository {
  createBaseService(service: BaseService): Promise<void>;
  findById(id: string): Promise<BaseService | null>;
  getAll(): Promise<BaseService[]>;
  // Active templates for one trade ("Popular in Phones & Laptops")
  findActiveByTrade(trade: string): Promise<BaseService[]>;
  delete(id: string): Promise<void>;
}
