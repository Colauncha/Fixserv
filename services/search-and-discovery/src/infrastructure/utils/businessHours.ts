// Business hours for the search copy of an artisan ("isAvailableNow").
//
// Stored on Search_Artisans as:
//   businessHours: { monday: { open: "09:00", close: "17:00" }, ...,
//                    sunday: { open: "closed", close: "closed" } }
// Times are always zero-padded 24h "HH:MM", so plain string comparison
// ("08:30" < "14:05") is enough to query them.
//
// No businessHours stored = user-management's default schedule
// (Mon–Fri 09:00–17:00, weekends closed), the same as new BusinessHours({})
// there. Keep DEFAULT_SCHEDULE in step with
// user-management/src/domain/value-objects/businessHours.ts.

export const DAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
export type Day = (typeof DAYS)[number];
export type DayHours = { open: string; close: string };
export type Schedule = Record<Day, DayHours>;

const CLOSED: DayHours = { open: "closed", close: "closed" };
const WEEKDAY: DayHours = { open: "09:00", close: "17:00" };

export const DEFAULT_SCHEDULE: Schedule = {
  monday: WEEKDAY,
  tuesday: WEEKDAY,
  wednesday: WEEKDAY,
  thursday: WEEKDAY,
  friday: WEEKDAY,
  saturday: CLOSED,
  sunday: CLOSED,
};

// Fixserv is Nigeria-only; the pods run in UTC, so never use server time
export const BUSINESS_TIME_ZONE = "Africa/Lagos";

// "9:00" / "09:00" / "9.30" -> "09:00" / "09:30"; anything else -> null
function toHHMM(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

// One day, in any shape user-management accepts:
// { open, close } | "09:00-17:00" | "closed" | missing
function normaliseDay(value: unknown, fallback: DayHours): DayHours {
  if (value === undefined || value === null || value === "") return fallback;

  let open: unknown;
  let close: unknown;
  if (typeof value === "string") {
    if (value.trim().toLowerCase() === "closed") return CLOSED;
    [open, close] = value.split("-");
  } else if (typeof value === "object") {
    ({ open, close } = value as any);
  } else {
    return fallback;
  }

  if (String(open).trim().toLowerCase() === "closed") return CLOSED;
  const o = toHHMM(open);
  const c = toHHMM(close);
  // Unreadable hours: treat the day as closed rather than show the artisan
  // as available when we can't tell
  return o && c ? { open: o, close: c } : CLOSED;
}

// Full 7-day schedule. Days that are missing get the default for that day,
// matching user-management's BusinessHours constructor.
// Returns undefined when nothing usable was sent (caller keeps what it has).
export function normaliseSchedule(input: unknown): Schedule | undefined {
  if (!input || typeof input !== "object") return undefined;
  // user-management's value object serialises as { _schedule: {...} } in
  // some older paths
  const src: any = (input as any)._schedule ?? input;
  const out = {} as Schedule;
  for (const day of DAYS) out[day] = normaliseDay(src[day], DEFAULT_SCHEDULE[day]);
  return out;
}

// Current weekday + "HH:MM" in Lagos
export function lagosNow(now: Date = new Date()): { day: Day; time: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: get("weekday").toLowerCase() as Day,
    time: `${get("hour")}:${get("minute")}`,
  };
}

function isOpen(hours: DayHours, time: string): boolean {
  return hours.open !== "closed" && hours.open <= time && time <= hours.close;
}

// Mongo condition: artisan is open right now (Lagos time).
// Add it under $and. The keyword search uses the top-level $or.
// Hours past midnight (e.g. 20:00–02:00) are not supported: such a day
// only matches if close >= open.
export function availableNowCondition(now: Date = new Date()): any {
  const { day, time } = lagosNow(now);
  const open = `businessHours.${day}.open`;
  const close = `businessHours.${day}.close`;

  const branches: any[] = [
    { [open]: { $ne: "closed", $lte: time }, [close]: { $gte: time } },
  ];
  // Artisans who never set hours are on the default schedule
  if (isOpen(DEFAULT_SCHEDULE[day], time)) {
    branches.push({ businessHours: null }); // matches missing too
  }
  return { $or: branches };
}
