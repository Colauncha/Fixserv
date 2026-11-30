import { ArtisanRates } from "../domain/entities/artisanRates";
import { IArtisanRatesRepository } from "../domain/repository/artisanRatesRepository";
import { ArtisanRatesModel } from "./persistence/model/artisanRates";

export class ArtisanRatesRepositoryImpl implements IArtisanRatesRepository {
  async get(artisanId: string): Promise<ArtisanRates> {
    const doc: any = await ArtisanRatesModel.findById(artisanId).lean();
    if (!doc) return new ArtisanRates(artisanId);
    return new ArtisanRates(
      artisanId,
      doc.callOutFee ?? 0,
      !!doc.offersGuarantee,
      doc.updatedAt,
    );
  }

  async save(rates: ArtisanRates): Promise<void> {
    await ArtisanRatesModel.updateOne(
      { _id: rates.artisanId },
      {
        $set: {
          callOutFee: rates.callOutFee,
          offersGuarantee: rates.offersGuarantee,
          updatedAt: rates.updatedAt,
        },
      },
      { upsert: true },
    );
  }

  async listCallOutFees(limit: number): Promise<number[]> {
    const docs = await ArtisanRatesModel.find({ callOutFee: { $gt: 0 } })
      .select("callOutFee")
      .limit(limit)
      .lean();
    return docs.map((d: any) => d.callOutFee);
  }
}
