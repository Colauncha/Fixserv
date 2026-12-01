import { BadRequestError } from "@fixserv-colauncha/shared";
import { Categories } from "./categories";
import { Category } from "./category";

// =====================================================================
// Trades = "What do you fix? (Pick all that apply)" on artisan signup,
// "Your trade" / "+ Add a trade" later. Stored on the artisan as
// categories[] = { name: CODE, description: display name }.
//
// - Fixed list below (edit names here; codes are derived from them, so
//   "Phones & Laptops" is always PHONES_LAPTOPS).
// - "+ Other": ONE custom trade the artisan types themselves
//   (e.g. "Phone accessories" -> PHONE_ACCESSORIES, custom = true).
//
// service-management normalizes a service's `trade` the same way
// (serviceOptions.ts → normalizeTrade), so code or name both work there.
// =====================================================================

export const MAX_TRADES_PER_ARTISAN = 5;
export const MAX_CUSTOM_TRADES = 1;

// "Phones & Laptops" -> "PHONES_LAPTOPS"; "PHONES_LAPTOPS" stays the same
export function toTradeCode(value: string): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Same order as the signup screen
const TRADE_NAMES: string[] = [
  "Phones & Laptops",
  "AC & Fridge",
  "Electrical",
  "Plumbing",
  "Carpentry",
  "Painting",
  "Generator",
  "Tiling",
  "Welding",
  "Tailoring",
  "Auto Mechanic",
];

export interface Trade {
  code: string;
  name: string;
}

export interface SelectedTrade extends Trade {
  custom: boolean; // true = typed via "+ Other"
}

export const TRADES: Trade[] = TRADE_NAMES.map((name) => ({
  code: toTradeCode(name),
  name,
}));

const BY_CODE = new Map(TRADES.map((t) => [t.code, t]));

// Accepts a code or a display name; undefined if it isn't on the fixed list
export function findTrade(codeOrName: string): Trade | undefined {
  return BY_CODE.get(toTradeCode(codeOrName));
}

// "+ Other" text: 2–40 chars, letters/numbers/spaces and & - ' / .
export function parseCustomTrade(name: string): SelectedTrade {
  const clean = String(name ?? "").trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 40 || !/^[\p{L}\p{N} &'\/.-]+$/u.test(clean)) {
    throw new BadRequestError(
      "Other trade must be 2–40 characters (letters, numbers, spaces, & - ' / .)",
    );
  }
  // Typed something that IS on the list → just use the real trade
  const fixed = findTrade(clean);
  if (fixed) return { ...fixed, custom: false };
  return { code: toTradeCode(clean), name: clean, custom: true };
}

// Validates a full selection (signup / add-role / admin):
//   trades:     codes or names from the fixed list
//   otherTrade: optional "+ Other" text
export function resolveTradeSelection(
  trades: unknown,
  otherTrade?: unknown,
  { required = false } = {},
): SelectedTrade[] {
  if (trades !== undefined && !Array.isArray(trades)) {
    throw new BadRequestError("trades must be an array");
  }

  const selected: SelectedTrade[] = [];
  for (const value of (trades as unknown[]) ?? []) {
    const trade = typeof value === "string" ? findTrade(value) : undefined;
    if (!trade) {
      throw new BadRequestError(
        `Unknown trade "${value}". Use one from GET /api/category/trades, or send it as otherTrade`,
      );
    }
    selected.push({ ...trade, custom: false });
  }
  if (otherTrade !== undefined && otherTrade !== null && otherTrade !== "") {
    selected.push(parseCustomTrade(String(otherTrade)));
  }

  // de-duplicate by code
  const unique = [...new Map(selected.map((t) => [t.code, t])).values()];

  if (required && unique.length === 0) {
    throw new BadRequestError("Pick at least one thing you fix");
  }
  if (unique.length > MAX_TRADES_PER_ARTISAN) {
    throw new BadRequestError(`Pick at most ${MAX_TRADES_PER_ARTISAN} trades`);
  }
  if (unique.filter((t) => t.custom).length > MAX_CUSTOM_TRADES) {
    throw new BadRequestError("Only one \"Other\" trade is allowed");
  }
  return unique;
}

// Stored category → what the app shows. Anything not on the fixed list is
// a custom ("Other") trade; its display name is kept in `description`.
// (Old free-text categories like "PHONES" also show up as custom.)
export function describeStoredTrade(name: string, description?: string): SelectedTrade {
  const fixed = findTrade(name);
  if (fixed) return { ...fixed, custom: false };
  const code = toTradeCode(name);
  // Cached users only keep category names, so fall back to a readable
  // version of the code: PHONE_ACCESSORIES -> "Phone Accessories"
  const readable = code
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
  return { code, name: description?.trim() || readable, custom: true };
}

// What gets stored in categories[]
export function toCategoryInput(trades: SelectedTrade[]) {
  return trades.map((t) => ({ name: t.code, description: t.name }));
}

// The artisan's Categories value object for a new profile (signup / add-role)
export function categoriesFromTrades(trades: SelectedTrade[]): Categories {
  return new Categories(trades.map((t) => new Category(t.code, t.name)));
}
