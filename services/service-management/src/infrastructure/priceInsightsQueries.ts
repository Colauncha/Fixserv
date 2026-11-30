import { ServiceModel } from "./persistence/model/service";

// Read-only aggregation queries behind price insights and the popular list.

const MAX_PRICES_PER_TITLE = 2000;

// titleKey -> all active fixed prices for that service across artisans
export async function pricesByTitleKey(titleKeys: string[]): Promise<Map<string, number[]>> {
  if (titleKeys.length === 0) return new Map();
  const groups = await ServiceModel.aggregate([
    {
      $match: {
        titleKey: { $in: titleKeys },
        isActive: true,
        pricingType: { $ne: "QUOTE_AFTER_INSPECTION" },
        price: { $gt: 0 },
      },
    },
    { $group: { _id: "$titleKey", prices: { $push: "$price" } } },
    { $project: { prices: { $slice: ["$prices", MAX_PRICES_PER_TITLE] } } },
  ]);
  return new Map(groups.map((g: any) => [g._id, g.prices]));
}

// titleKey -> how many artisans actively offer it (for "Popular in …")
export async function offeredCountByTitleKey(titleKeys: string[]): Promise<Map<string, number>> {
  if (titleKeys.length === 0) return new Map();
  const groups = await ServiceModel.aggregate([
    { $match: { titleKey: { $in: titleKeys }, isActive: true } },
    { $group: { _id: "$titleKey", artisans: { $addToSet: "$artisanId" } } },
    { $project: { count: { $size: "$artisans" } } },
  ]);
  return new Map(groups.map((g: any) => [g._id, g.count]));
}
