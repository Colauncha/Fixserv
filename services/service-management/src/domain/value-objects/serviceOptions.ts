import { BadRequestError } from "@fixserv-colauncha/shared";

// How a service is priced on the "Add a service" sheet:
//  STARTING_FROM          → "From ₦15,000" (price required, can be booked directly)
//  QUOTE_AFTER_INSPECTION → toggle "Quote after inspection" (no price; the
//                           client sends a request and gets a quote)
export type PricingType = "STARTING_FROM" | "QUOTE_AFTER_INSPECTION";
export const PRICING_TYPES: PricingType[] = ["STARTING_FROM", "QUOTE_AFTER_INSPECTION"];

// "Where you fix it". Same values as order-management job requests.
export type ServiceMode = "WORKSHOP_DROP_OFF" | "HOME_VISIT";
export const SERVICE_MODES: ServiceMode[] = ["WORKSHOP_DROP_OFF", "HOME_VISIT"];

export const MAX_SERVICE_PRICE = 10_000_000;

// "Screen  Replacement " -> "screen replacement" (used to group the same
// service across artisans for price insights and the popular list)
export function toTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

// Trades are the artisan's categories in user-management (stored uppercase)
// Same rule as user-management's toTradeCode (domain/value-objects/trades.ts):
// "Phones & Laptops" -> "PHONES_LAPTOPS". Keep the two in sync.
export function normalizeTrade(trade?: string): string | undefined {
  const code = String(trade ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return code || undefined;
}

export function parsePricingType(value: unknown): PricingType {
  if (value === undefined || value === null || value === "") return "STARTING_FROM";
  if (!PRICING_TYPES.includes(value as PricingType)) {
    throw new BadRequestError(`pricingType must be one of ${PRICING_TYPES.join(", ")}`);
  }
  return value as PricingType;
}

export function parseServiceModes(value: unknown): ServiceMode[] {
  if (value === undefined || value === null) return ["WORKSHOP_DROP_OFF"];
  if (!Array.isArray(value) || value.length === 0) {
    throw new BadRequestError("Choose at least one place where you fix it");
  }
  const modes = [...new Set(value)] as ServiceMode[];
  if (modes.some((m) => !SERVICE_MODES.includes(m))) {
    throw new BadRequestError(`serviceModes must be from ${SERVICE_MODES.join(", ")}`);
  }
  return modes;
}

// Returns the price to store: required for STARTING_FROM, 0 for inspection
export function resolvePrice(pricingType: PricingType, price: unknown): number {
  if (pricingType === "QUOTE_AFTER_INSPECTION") return 0;
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0 || n > MAX_SERVICE_PRICE) {
    throw new BadRequestError("Enter a starting price greater than 0");
  }
  return Math.round(n);
}
