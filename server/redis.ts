import Redis from 'ioredis';
import type { ChatMessage, GardenMode, PropPose, Role } from '../shared/types.js';
import type { Session } from './auth.js';

// Every multi-step change is one Lua script, so two players acting at the same
// moment (or two server instances) see a single, consistent order of events.
const WORLD_CAS_LUA = `
local current = redis.call('GET', KEYS[1])
local version = 0
if current then
  local separator = string.find(current, '\\n', 1, true)
  if separator then version = tonumber(string.sub(current, 1, separator - 1)) or 0 end
end
if version ~= tonumber(ARGV[1]) then
  return {0, current or ''}
end
-- A player who just came back keeps their online flag: presence is re-checked atomically.
if ARGV[4] ~= '' then
  local presence = redis.call('GET', KEYS[3])
  if presence then
    local first = string.find(presence, '\\n', 1, true)
    if first then
      local second = string.find(presence, '\\n', first + 1, true)
      local mode = second and string.sub(presence, first + 1, second - 1) or ''
      if mode == ARGV[4] then return {2, current or ''} end
    end
  end
end
redis.call('SET', KEYS[1], ARGV[2])
if ARGV[3] ~= '' then redis.call('PUBLISH', KEYS[2], ARGV[3]) end
return {1, ARGV[2]}
`;

const WORLD_CREATE_LUA = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX') then return 1 end
return 0
`;

const CHAT_ADD_LUA = `
redis.call('LPUSH', KEYS[1], ARGV[1])
redis.call('LTRIM', KEYS[1], 0, tonumber(ARGV[3]) - 1)
redis.call('PUBLISH', KEYS[2], ARGV[2])
return 1
`;

const PROPS_SET_LUA = `
local index = 2
while index <= #ARGV do
  redis.call('HSET', KEYS[1], ARGV[index], ARGV[index + 1])
  index = index + 2
end
redis.call('PUBLISH', KEYS[2], ARGV[1])
return 1
`;

const PRESENCE_CLAIM_LUA = `
local current = redis.call('GET', KEYS[1])
if current and current ~= '' then
  local separator = string.find(current, '\\n', 1, true)
  local owner = separator and string.sub(current, 1, separator - 1) or current
  if owner ~= ARGV[1] then return {0, current} end
end
redis.call('SET', KEYS[1], ARGV[2], 'PX', tonumber(ARGV[3]))
return {1, ARGV[2]}
`;

const PRESENCE_REFRESH_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
end
return 0
`;

const PRESENCE_RELEASE_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then return 0 end
local separator = string.find(current, '\\n', 1, true)
local owner = separator and string.sub(current, 1, separator - 1) or current
if owner == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`;

const PRESENCE_RELEASE_VALUE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const HIT_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1])) end
return count
`;

/** Everything the shared garden keeps in Redis, with key names under one prefix. */
export class GardenRedis {
  readonly client: Redis;
  readonly subscriber: Redis;
  readonly channel: string;
  constructor(readonly url: string, readonly prefix: string, options: { connectTimeout?: number; commandTimeout?: number } = {}) {
    const settings = {
      lazyConnect: true,
      connectTimeout: options.connectTimeout ?? 6000,
      commandTimeout: options.commandTimeout ?? 5000,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      retryStrategy: (times: number) => Math.min(times * 150, 1500),
    };
    this.client = new Redis(url, settings);
    this.subscriber = new Redis(url, { ...settings, maxRetriesPerRequest: null });
    this.client.on('error', error => console.error('Garden Redis error:', error.message));
    this.subscriber.on('error', error => console.error('Garden Redis subscription error:', error.message));
    this.client.defineCommand('gardenWorldCas', { numberOfKeys: 3, lua: WORLD_CAS_LUA });
    this.client.defineCommand('gardenWorldCreate', { numberOfKeys: 1, lua: WORLD_CREATE_LUA });
    this.client.defineCommand('gardenChatAdd', { numberOfKeys: 2, lua: CHAT_ADD_LUA });
    this.client.defineCommand('gardenPropsSet', { numberOfKeys: 2, lua: PROPS_SET_LUA });
    this.client.defineCommand('gardenPresenceClaim', { numberOfKeys: 1, lua: PRESENCE_CLAIM_LUA });
    this.client.defineCommand('gardenPresenceRefresh', { numberOfKeys: 1, lua: PRESENCE_REFRESH_LUA });
    this.client.defineCommand('gardenPresenceRelease', { numberOfKeys: 1, lua: PRESENCE_RELEASE_LUA });
    this.client.defineCommand('gardenPresenceReleaseValue', { numberOfKeys: 1, lua: PRESENCE_RELEASE_VALUE_LUA });
    this.client.defineCommand('gardenHitLimit', { numberOfKeys: 1, lua: HIT_LIMIT_LUA });
    this.channel = prefix + 'events';
  }

  private command<T>(name: string, ...args: (string | number)[]): Promise<T> {
    const runner = (this.client as unknown as Record<string, (...input: (string | number)[]) => Promise<T>>)[name];
    return runner.apply(this.client, args);
  }

  async connect(): Promise<void> {
    await this.client.connect();
    await this.subscriber.connect();
  }

  async close(): Promise<void> {
    try { await this.subscriber.unsubscribe(this.channel); } catch { /* The connection may already be gone. */ }
    this.subscriber.disconnect();
    try { await this.client.quit(); } catch { this.client.disconnect(); }
  }

  async subscribe(handler: (payload: string) => void): Promise<void> {
    this.subscriber.on('message', (channel: string, message: string) => { if (channel === this.channel) handler(message); });
    await this.subscriber.subscribe(this.channel);
  }

  async publish(event: object): Promise<void> {
    await this.client.publish(this.channel, JSON.stringify(event));
  }

  async ping(): Promise<boolean> {
    return (await this.client.ping()) === 'PONG';
  }

  worldKey(mode: GardenMode): string { return this.prefix + 'world:' + mode; }
  chatKey(mode: GardenMode): string { return this.prefix + 'chat:' + mode; }
  propsKey(mode: GardenMode): string { return this.prefix + 'props:' + mode; }
  sessionKey(sid: string): string { return this.prefix + 'session:' + sid; }
  presenceKey(role: Role): string { return this.prefix + 'presence:' + role; }
  limitKey(name: string): string { return this.prefix + 'limit:' + name; }

  async readWorld(mode: GardenMode): Promise<string | null> {
    return this.client.get(this.worldKey(mode));
  }

  async createWorld(mode: GardenMode, encoded: string): Promise<boolean> {
    return Number(await this.command<number>('gardenWorldCreate', this.worldKey(mode), encoded)) === 1;
  }

  /**
   * Save a new world only when the expected version still matches. When a guard
   * role is given, the save is also skipped if that role's presence exists in
   * this mode, so an offline sweep can never overwrite a player who just returned.
   */
  async casWorld(mode: GardenMode, expectedVersion: number, encoded: string, event: object, guardRole?: Role): Promise<{ status: 'ok' | 'conflict' | 'guarded'; current?: string }> {
    const reply = await this.command<[number, string]>('gardenWorldCas', this.worldKey(mode), this.channel, guardRole ? this.presenceKey(guardRole) : this.worldKey(mode), expectedVersion, encoded, JSON.stringify(event), guardRole ? mode : '');
    const code = Number(reply[0]);
    if (code === 1) return { status: 'ok' };
    return { status: code === 2 ? 'guarded' : 'conflict', current: reply[1] };
  }

  async chatHistory(mode: GardenMode): Promise<ChatMessage[]> {
    const raw = await this.client.lrange(this.chatKey(mode), 0, 59);
    return raw.reverse().map(entry => JSON.parse(entry) as ChatMessage);
  }

  async addChat(mode: GardenMode, message: ChatMessage, event: object): Promise<void> {
    await this.command<number>('gardenChatAdd', this.chatKey(mode), this.channel, JSON.stringify(message), JSON.stringify(event), 100);
  }

  async propPoses(mode: GardenMode): Promise<PropPose[]> {
    const stored = await this.client.hgetall(this.propsKey(mode));
    const poses: PropPose[] = [];
    for (const value of Object.values(stored)) {
      try { poses.push(JSON.parse(value) as PropPose); } catch { /* Skip a damaged pose. */ }
    }
    return poses;
  }

  async setPropPoses(mode: GardenMode, poses: PropPose[], event: object): Promise<void> {
    const args: (string | number)[] = [this.propsKey(mode), this.channel, JSON.stringify(event)];
    for (const pose of poses) args.push(String(pose.id), JSON.stringify(pose));
    await this.command<number>('gardenPropsSet', ...args);
  }

  async registerSession(session: Session): Promise<void> {
    const lifetime = session.exp - Date.now();
    if (lifetime <= 0) return;
    await this.client.set(this.sessionKey(session.sid), session.role, 'PX', lifetime);
  }

  async sessionRole(sid: string): Promise<string | null> {
    return this.client.get(this.sessionKey(sid));
  }

  async revokeSession(sid: string): Promise<void> {
    await this.client.del(this.sessionKey(sid));
  }

  async hitLimit(name: string, windowMs: number): Promise<number> {
    return Number(await this.command<number>('gardenHitLimit', this.limitKey(name), windowMs));
  }

  async readPresence(role: Role): Promise<string | null> {
    return this.client.get(this.presenceKey(role));
  }

  async claimPresence(role: Role, sid: string, encoded: string, ttlMs: number): Promise<{ ok: boolean; current?: string }> {
    const reply = await this.command<[number, string]>('gardenPresenceClaim', this.presenceKey(role), sid, encoded, ttlMs);
    return Number(reply[0]) === 1 ? { ok: true } : { ok: false, current: reply[1] };
  }

  async refreshPresence(role: Role, encoded: string, ttlMs: number): Promise<boolean> {
    return Number(await this.command<number>('gardenPresenceRefresh', this.presenceKey(role), encoded, ttlMs)) === 1;
  }

  async releasePresence(role: Role, sid: string): Promise<boolean> {
    return Number(await this.command<number>('gardenPresenceRelease', this.presenceKey(role), sid)) === 1;
  }

  /** Release only when this exact connection still owns the presence. */
  async releasePresenceValue(role: Role, encoded: string): Promise<boolean> {
    return Number(await this.command<number>('gardenPresenceReleaseValue', this.presenceKey(role), encoded)) === 1;
  }

  async clearLimit(name: string): Promise<void> {
    await this.client.del(this.limitKey(name));
  }

  /** Test helper: remove every key this prefix owns without touching other data. */
  async clearPrefix(): Promise<void> {
    let cursor = '0';
    do {
      const [next, keys] = await this.client.scan(cursor, 'MATCH', this.prefix + '*', 'COUNT', 200) as [string, string[]];
      cursor = next;
      if (keys.length) await this.client.del(...keys);
    } while (cursor !== '0');
  }
}

export async function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
