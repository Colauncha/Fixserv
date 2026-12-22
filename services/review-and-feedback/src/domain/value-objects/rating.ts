import { BadRequestError } from "@fixserv-colauncha/shared";

type Dimensions = {
  quality?: number;
  professionalism?: number;
  communication?: number;
  punctuality?: number;
};

const DIMENSION_KEYS: (keyof Dimensions)[] = [
  "quality",
  "professionalism",
  "communication",
  "punctuality",
];

// A star value: a number from 1 to 5 ("4" is accepted and becomes 4).
// Missing / null / "abc" / NaN are rejected (they used to be saved as ★1).
function toStars(raw: unknown, label: string): number {
  const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 1 || n > 5) {
    throw new BadRequestError(`${label} must be a number between 1 and 5`);
  }
  return n;
}

export class Rating {
  private readonly _value: number;
  private readonly _dimensions: Dimensions;

  constructor(value: unknown, dimensions?: Dimensions | null, label = "Rating") {
    this._value = toStars(value, label);

    const clean: Dimensions = {};
    if (dimensions && typeof dimensions === "object") {
      for (const key of DIMENSION_KEYS) {
        const v = (dimensions as any)[key];
        if (v !== undefined && v !== null) clean[key] = toStars(v, key);
      }
    }
    this._dimensions = clean;
  }

  // For data already in the database: never throws, drops bad dimension values
  // (old rows were saved without validation).
  static fromStored(value: unknown, dimensions?: unknown): Rating {
    const n = Number(value);
    const safe = Number.isFinite(n) && n >= 1 && n <= 5 ? n : 1;
    const dims: Dimensions = {};
    if (dimensions && typeof dimensions === "object" && !Array.isArray(dimensions)) {
      for (const key of DIMENSION_KEYS) {
        const v = Number((dimensions as any)[key]);
        if (Number.isFinite(v) && v >= 1 && v <= 5) dims[key] = v;
      }
    }
    return new Rating(safe, dims);
  }

  get value() {
    return this._value;
  }
  get dimensions() {
    return { ...this._dimensions };
  }
}
