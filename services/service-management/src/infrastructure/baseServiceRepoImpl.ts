import { BaseService } from "../domain/entities/baseService";
import { IBaseServiceRepository } from "../domain/repository/baseServiceRepository";
import { BaseServiceModel } from "./persistence/model/baseService";

const toDomain = (doc: any) =>
  new BaseService(
    doc._id,
    doc.title,
    doc.description ?? "",
    doc.bio ?? "",
    doc.createdBy,
    doc.isActive,
    doc.trade || undefined,
    doc.sortOrder ?? 100,
  );

export class BaseServiceRepositoryImpl implements IBaseServiceRepository {
  async createBaseService(service: BaseService): Promise<void> {
    await BaseServiceModel.create({
      _id: service.id,
      title: service.title,
      description: service.description,
      bio: service.bio,
      createdBy: service.createdBy,
      isActive: service.isActive,
      trade: service.trade,
      sortOrder: service.sortOrder,
    });
  }

  async findById(id: string): Promise<BaseService | null> {
    const doc = await BaseServiceModel.findById(id).lean();
    return doc ? toDomain(doc) : null;
  }

  async getAll(): Promise<BaseService[]> {
    const docs = await BaseServiceModel.find().lean();
    return docs.map(toDomain);
  }

  async findActiveByTrade(trade: string): Promise<BaseService[]> {
    const docs = await BaseServiceModel.find({ trade, isActive: true })
      .sort({ sortOrder: 1, title: 1 })
      .lean();
    return docs.map(toDomain);
  }

  async delete(id: string): Promise<void> {
    await BaseServiceModel.deleteOne({ _id: id });
  }
}
