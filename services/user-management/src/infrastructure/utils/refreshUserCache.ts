import { connectRedis, redis } from "@fixserv-colauncha/shared";
import { UserAggregate } from "../../domain/aggregates/userAggregate";

/**
 * One person can have a CLIENT and an ARTISAN profile with the SAME id,
 * so the cache key must include the role, otherwise one profile would
 * overwrite the other in Redis.
 *
 *   user:<id>:CLIENT   → client profile
 *   user:<id>:ARTISAN  → artisan profile
 *   user:<id>:any      → lookup without a role (first profile found)
 */
const ROLE_SUFFIXES = ["CLIENT", "ARTISAN", "ADMIN", "any"];

export function userCacheKey(userId: string, role?: string): string {
  return `user:${userId}:${role ?? "any"}`;
}

export function userEmailCacheKey(email: string, role?: string): string {
  return `user:email:${email.toLowerCase().trim()}:${role ?? "any"}`;
}

/** Delete every cached profile of this user id (all roles). */
export async function invalidateUserCache(userId: string): Promise<void> {
  await connectRedis();
  if (!redis) {
    throw new Error("Redis connection failed. Cannot invalidate cache.");
  }
  await redis.del([
    `user:${userId}`, // legacy key from before multi-role
    ...ROLE_SUFFIXES.map((r) => userCacheKey(userId, r === "any" ? undefined : r)),
  ]);
  console.log(`Cache invalidated for user:${userId} (all roles)`);
}

/** Delete every cached profile for this email (all roles). */
export async function invalidateEmailCache(email: string): Promise<void> {
  await connectRedis();
  if (!redis) {
    throw new Error("Redis connection failed. Cannot invalidate cache.");
  }
  await redis.del([
    `user:email:${email}`, // legacy key from before multi-role
    ...ROLE_SUFFIXES.map((r) =>
      userEmailCacheKey(email, r === "any" ? undefined : r),
    ),
  ]);
}

export async function refreshUserCache(user: UserAggregate) {
  await connectRedis();
  if (!redis) {
    throw new Error("Redis connection failed. Cannot refresh cache.");
  }
  await redis.set(userCacheKey(user.id, user.role), JSON.stringify(user), {
    EX: 60 * 10, // Cache for 10 minutes
  });
}
