import { BadRequestError, RedisEventBus } from "@fixserv-colauncha/shared";
import {
  describeStoredTrade,
  findTrade,
  MAX_CUSTOM_TRADES,
  MAX_TRADES_PER_ARTISAN,
  parseCustomTrade,
  SelectedTrade,
  toCategoryInput,
  toTradeCode,
  TRADES,
} from "../../domain/value-objects/trades";
import { AuthService } from "./authService";
import { ArtisanUpdatedEvent } from "../../events/artisanUpdatedEvent";

// The artisan's own trades after signup ("Your trade", "+ Add a trade").
// Signup itself takes trades in POST /api/users/register (userService).
export class TradeService {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);

  constructor(private authService: AuthService) {}

  listAll() {
    return {
      trades: TRADES,
      allowOther: true, // the "+ Other" chip
      maxTrades: MAX_TRADES_PER_ARTISAN,
    };
  }

  async listMine(artisanId: string): Promise<SelectedTrade[]> {
    return this.current(await this.loadArtisan(artisanId));
  }

  // body: { trade: "PHONES_LAPTOPS" | "Phones & Laptops" } or { otherTrade: "Phone accessories" }
  async add(
    artisanId: string,
    input: { trade?: string; otherTrade?: string },
  ): Promise<SelectedTrade[]> {
    let toAdd: SelectedTrade;
    if (input.trade) {
      const fixed = findTrade(input.trade);
      if (!fixed) {
        throw new BadRequestError(
          `Unknown trade "${input.trade}". Pick one from GET /api/category/trades or send it as otherTrade`,
        );
      }
      toAdd = { ...fixed, custom: false };
    } else if (input.otherTrade) {
      toAdd = parseCustomTrade(input.otherTrade);
    } else {
      throw new BadRequestError("Send trade or otherTrade");
    }

    const current = this.current(await this.loadArtisan(artisanId));
    if (current.some((t) => t.code === toAdd.code)) return current; // already has it

    if (current.length >= MAX_TRADES_PER_ARTISAN) {
      throw new BadRequestError(`You can have at most ${MAX_TRADES_PER_ARTISAN} trades`);
    }
    if (toAdd.custom && current.filter((t) => t.custom).length >= MAX_CUSTOM_TRADES) {
      throw new BadRequestError('You already have an "Other" trade — remove it first');
    }
    return this.save(artisanId, [...current, toAdd]);
  }

  async remove(artisanId: string, codeOrName: string): Promise<SelectedTrade[]> {
    const code = toTradeCode(codeOrName);
    const current = this.current(await this.loadArtisan(artisanId));
    if (!current.some((t) => t.code === code)) {
      throw new BadRequestError("You don't have this trade");
    }
    const remaining = current.filter((t) => t.code !== code);
    if (remaining.length === 0) {
      throw new BadRequestError("Keep at least one trade — add another one first");
    }
    return this.save(artisanId, remaining);
  }

  // ---------- helpers ----------

  // Stored categories → trades, minus the "GENERAL" signup placeholder
  private current(artisan: any): SelectedTrade[] {
    const stored: { name: string; description?: string }[] =
      artisan.categories?.categories?.map((c: any) => ({ name: c.name, description: c.description })) ??
      artisan.getCategoryNames().map((name: string) => ({ name }));
    return stored
      .filter((c) => toTradeCode(c.name) !== "GENERAL")
      .map((c) => describeStoredTrade(c.name, c.description));
  }

  private async save(artisanId: string, trades: SelectedTrade[]): Promise<SelectedTrade[]> {
    const updated: any = await this.authService.updateArtisanCategories(
      artisanId,
      toCategoryInput(trades),
    );

    // search-and-discovery / service-management keep a copy of categories
    try {
      await this.eventBus.publish(
        "artisan_events",
        new ArtisanUpdatedEvent({
          userId: updated.id,
          fullName: updated.fullName,
          businessName: updated.businessName,
          location: updated.location,
          skills: updated.skills?.skills ?? [],
          categories: updated.getCategoryNames(),
        }),
      );
    } catch (error: any) {
      console.error("Failed to publish ArtisanUpdatedEvent:", error.message);
    }

    return this.current(updated);
  }

  private async loadArtisan(artisanId: string): Promise<any> {
    const artisan: any = await this.authService.findUserById(artisanId, "ARTISAN");
    if (!artisan || artisan.role !== "ARTISAN") {
      throw new BadRequestError("Artisan not found");
    }
    return artisan;
  }
}
