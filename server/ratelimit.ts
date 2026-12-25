// Sliding-window rate limiter. In memory for one instance, in Redis when several share the load.
import type { Redis } from 'ioredis';

export class RateLimiter {
  #hits = new Map<string, number[]>();
  #redis: Redis | null;
  constructor(redis: Redis | null = null) { this.#redis = redis; }

  /** Count this attempt. Returns 0 if allowed, otherwise the milliseconds to wait. */
  async hit(key: string, max: number, windowMs: number): Promise<number> {
    if (this.#redis) {
      try { return await this.#redisHit(this.#redis, key, max, windowMs); } catch { /* Redis is down: use memory */ }
    }
    return this.#memoryHit(key, max, windowMs);
  }

  #memoryHit(key: string, max: number, windowMs: number): number {
    const now = Date.now();
    const recent = (this.#hits.get(key) ?? []).filter((t) => t > now - windowMs);
    const wait = recent.length >= max ? recent[0] + windowMs - now : 0;
    if (!wait) recent.push(now);
    this.#hits.set(key, recent);
    if (this.#hits.size > 10_000) this.#hits.delete(this.#hits.keys().next().value!); // bounded memory
    return wait;
  }

  async #redisHit(redis: Redis, key: string, max: number, windowMs: number): Promise<number> {
    // A Lua script runs atomically, so two instances cannot both take the last slot.
    const script = `
      redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
      if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
        return redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2] + ARGV[2] - ARGV[1]
      end
      redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
      redis.call('PEXPIRE', KEYS[1], ARGV[2])
      return 0`;
    const now = Date.now();
    return Number(await redis.eval(script, 1, `rl:${key}`, now, windowMs, max, `${now}:${Math.random()}`));
  }
}
