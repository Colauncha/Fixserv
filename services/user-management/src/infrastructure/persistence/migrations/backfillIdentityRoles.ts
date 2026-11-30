import { UserIdentityModel } from "../models/userIdentity";

/**
 * One-time backfill for the multi-role feature (safe to run on every startup).
 *
 * Old identity records only have `role: "CLIENT"`. This copies it into
 * `roles: ["CLIENT"]` and `lastActiveRole: "CLIENT"`. Records that already
 * have roles are not touched, so after the first run this does nothing.
 *
 * (findByEmail also handles un-migrated records, so this is a tidy-up,
 * not something login depends on.)
 */
export async function backfillIdentityRoles(): Promise<void> {
  try {
    const result = await UserIdentityModel.updateMany(
      {
        role: { $exists: true, $ne: null },
        $or: [{ roles: { $exists: false } }, { roles: { $size: 0 } }],
      },
      [
        {
          $set: {
            roles: ["$role"],
            lastActiveRole: { $ifNull: ["$lastActiveRole", "$role"] },
          },
        },
      ],
    );
    if (result.modifiedCount > 0) {
      console.log(
        `🔁 Backfilled roles on ${result.modifiedCount} identity records`,
      );
    }
  } catch (error: any) {
    // Non-fatal — the service works without it
    console.error("⚠️ Identity roles backfill failed:", error.message);
  }
}
