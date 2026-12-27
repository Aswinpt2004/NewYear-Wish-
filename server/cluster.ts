import { randomBytes } from 'node:crypto';
import { ROLES } from '../shared/types.js';
import type { ActionResult, ChatMessage, GardenMode, PropPose, Role, WorldState } from '../shared/types.js';
import type { Session } from './auth.js';
import {
  actPlayer, advanceWorld, applyMove, connectPlayer, disconnectPlayer, freshWorld, worldDue,
  type MovementTrackers, type WorldRules,
} from './rules.js';
import { GardenRedis, withTimeout } from './redis.js';

export const PRESENCE_TTL_MS = 10000;
export const PRESENCE_REFRESH_MS = 2500;
export const PRESENCE_SWEEP_MS = 1200;
export const TICK_INTERVAL_MS = 100;
export const MODES: GardenMode[] = ['anniversary', 'newyear'];

const okay: ActionResult = { ok: true };

/** Presence is `sid\nmode\nconnection`; the Lua scripts rely on that layout. */
export interface Presence { sid: string; mode: GardenMode; conn: string; instance: string; }

export function parsePresence(raw: string | null): Presence | null {
  if (!raw) return null;
  const [sid, mode, conn] = raw.split('\n');
  if (!sid || (mode !== 'newyear' && mode !== 'anniversary') || !conn) return null;
  return { sid, mode, conn, instance: conn.split(':')[0] ?? '' };
}

export type ClusterEvent =
  | { type: 'world'; mode: GardenMode; version: number; state: WorldState; origin: string }
  | { type: 'chat'; mode: GardenMode; message: ChatMessage; origin: string }
  | { type: 'props'; mode: GardenMode; poses: PropPose[]; origin: string }
  | { type: 'signal'; mode: GardenMode; to: Role; signal: unknown; origin: string }
  | { type: 'kick'; role: Role; sid?: string; except?: string; origin: string };

interface WorldRecord { version: number; state: WorldState; }

function copyMovement(source: MovementTrackers): MovementTrackers {
  return new Map([...source].map(([role, value]) => [role, { ...value }]));
}

function snapshotOf(record: WorldRecord | null, fallback: WorldState): WorldState {
  if (!record) return { ...fallback, serverNow: Date.now() };
  return { ...record.state, serverNow: Date.now(), version: record.version };
}

/**
 * One garden mode on shared Redis. The local cache is only a hint: every change
 * is computed from a copy, saved with compare-and-set, and then published.
 */
export class ClusterWorld {
  private record: WorldRecord | null = null;
  private loading: Promise<void> | null = null;
  private movement: MovementTrackers = new Map();
  private readonly empty: WorldState = freshWorld(0);
  onUpdate: ((state: WorldState) => void) | null = null;

  constructor(private redis: GardenRedis, readonly mode: GardenMode, private instanceId: string) {}

  get state(): WorldState { return this.record?.state ?? this.empty; }
  get version(): number { return this.record?.version ?? 0; }
  snapshot(): WorldState { return snapshotOf(this.record, this.empty); }

  private parse(raw: string): WorldRecord {
    const separator = raw.indexOf('\n');
    const version = Number(raw.slice(0, separator));
    if (separator < 0 || !Number.isFinite(version)) throw new Error('The saved garden could not be read.');
    const state = JSON.parse(raw.slice(separator + 1)) as WorldState;
    if (!state?.players || !state.ceremony) throw new Error('The saved garden could not be read.');
    return { version, state };
  }

  private encode(record: WorldRecord): string {
    return `${record.version}\n${JSON.stringify(record.state)}`;
  }

  async refresh(createIfMissing = false): Promise<void> {
    if (this.loading) { await this.loading; return; }
    this.loading = (async () => {
      let raw = await this.redis.readWorld(this.mode);
      if (!raw && createIfMissing) {
        const fresh = freshWorld(Date.now());
        await this.redis.createWorld(this.mode, this.encode({ version: 1, state: fresh }));
        raw = await this.redis.readWorld(this.mode);
      }
      if (raw) this.record = this.parse(raw);
    })().finally(() => { this.loading = null; });
    await this.loading;
  }

  private async ensure(): Promise<WorldRecord> {
    if (!this.record) await this.refresh(true);
    if (!this.record) throw new Error('The garden could not be opened.');
    return this.record;
  }

  /** Update the local copy from an event another instance published. */
  adopt(version: number, state: WorldState): void {
    if (this.record && version <= this.record.version) return;
    const { version: _ignored, ...rest } = state;
    this.record = { version, state: rest };
  }

  private async commit(
    operation: (rules: WorldRules) => ActionResult,
    options: { now?: number; guard?: Role } = {},
  ): Promise<{ result: ActionResult; changed: boolean }> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const current = await this.ensure();
      const now = options.now ?? Date.now();
      const rules: WorldRules = {
        state: structuredClone(current.state),
        mode: this.mode,
        movement: copyMovement(this.movement),
        now,
      };
      const result = operation(rules);
      const next = rules.state;
      if (next === current.state || JSON.stringify(next) === JSON.stringify(current.state)) {
        this.movement = rules.movement;
        return { result, changed: false };
      }
      const version = current.version + 1;
      const snapshot: WorldState = { ...next, serverNow: now, version };
      const encoded = this.encode({ version, state: next });
      const event = { type: 'world', mode: this.mode, version, state: snapshot, origin: this.instanceId };
      const saved = await this.redis.casWorld(this.mode, current.version, encoded, event, options.guard);
      if (saved.status === 'ok') {
        this.record = { version, state: next };
        this.movement = rules.movement;
        this.onUpdate?.(snapshot);
        return { result, changed: true };
      }
      if (saved.current) this.record = this.parse(saved.current);
      // A guarded save means the player is back; the sweep simply stops here.
      if (saved.status === 'guarded') return { result: okay, changed: false };
    }
    throw new Error('The garden is busy. Please try again.');
  }

  /** Reconcile the online flags with presence and bring this player in. */
  async connect(role: Role): Promise<void> {
    const presences = await Promise.all(ROLES.map(async r => [r, parsePresence(await this.redis.readPresence(r))] as const));
    await this.commit(rules => {
      for (const [r, held] of presences) {
        if (r === role) continue;
        // Only heal a missing online flag; leaving is decided by the presence sweep.
        if (held?.mode === this.mode && !rules.state.players[r].online) connectPlayer(rules, r);
      }
      connectPlayer(rules, role);
      rules.movement.set(role, { at: rules.now, credit: 0.8 });
      return okay;
    });
  }

  /** Mark a player offline, unless they reclaimed their presence in the meantime. */
  async disconnect(role: Role): Promise<boolean> {
    const { changed } = await this.commit(rules => {
      if (rules.state.players[role].online) disconnectPlayer(rules, role);
      return okay;
    }, { guard: role });
    return changed;
  }

  async move(role: Role, input: unknown): Promise<ActionResult> {
    const { result } = await this.commit(rules => applyMove(rules, role, input));
    return result;
  }

  async action(role: Role, input: unknown): Promise<ActionResult> {
    const { result } = await this.commit(rules => actPlayer(rules, role, input));
    return result;
  }

  async tick(now = Date.now()): Promise<boolean> {
    if (!this.record || !worldDue(this.record.state, now)) return false;
    const { changed } = await this.commit(rules => { advanceWorld(rules); return okay; }, { now });
    return changed;
  }
}

/** The shared, multi-instance garden backed by one Upstash Redis database. */
export class GardenCluster {
  readonly instanceId = randomBytes(9).toString('base64url');
  readonly worlds: Record<GardenMode, ClusterWorld>;
  private handlers = new Set<(event: ClusterEvent) => void>();
  private resyncHandlers = new Set<() => Promise<void> | void>();
  private closed = false;

  private constructor(readonly redis: GardenRedis) {
    this.worlds = {
      anniversary: new ClusterWorld(redis, 'anniversary', this.instanceId),
      newyear: new ClusterWorld(redis, 'newyear', this.instanceId),
    };
  }

  static async open(url: string, prefix: string): Promise<GardenCluster> {
    const redis = new GardenRedis(url, prefix);
    await withTimeout(redis.connect(), 12000, 'Garden storage did not answer in time.');
    const cluster = new GardenCluster(redis);
    await redis.subscribe(payload => cluster.receive(payload));
    await Promise.all(MODES.map(mode => cluster.worlds[mode].refresh(true)));
    // A dropped subscription is repaired automatically; catch up on anything missed.
    redis.subscriber.on('ready', () => {
      if (cluster.closed) return;
      for (const handler of cluster.resyncHandlers) void Promise.resolve(handler()).catch(error => console.error('Garden resync failed:', error instanceof Error ? error.message : error));
    });
    return cluster;
  }

  subscribe(handler: (event: ClusterEvent) => void): void { this.handlers.add(handler); }
  onResync(handler: () => Promise<void> | void): void { this.resyncHandlers.add(handler); }

  private receive(payload: string): void {
    let event: ClusterEvent;
    try { event = JSON.parse(payload) as ClusterEvent; }
    catch { return; }
    if (!event || typeof event !== 'object' || event.origin === this.instanceId) return;
    if (event.type === 'world' && MODES.includes(event.mode)) this.worlds[event.mode].adopt(event.version, event.state);
    for (const handler of this.handlers) {
      try { handler(event); } catch (error) { console.error('Garden event handler failed:', error instanceof Error ? error.message : error); }
    }
  }

  // Sessions (login grants) shared by every instance.
  async sessionActive(session: Session): Promise<boolean> {
    return (await this.redis.sessionRole(session.sid)) === session.role;
  }
  async registerSession(session: Session): Promise<void> { await this.redis.registerSession(session); }
  async revokeSession(sid: string): Promise<void> { await this.redis.revokeSession(sid); }

  // Presence: a renewed lease per connected role, shared across instances.
  presenceValue(sid: string, mode: GardenMode, conn: string): string { return `${sid}\n${mode}\n${conn}`; }
  async readPresence(role: Role): Promise<Presence | null> { return parsePresence(await this.redis.readPresence(role)); }
  async claimPresence(role: Role, sid: string, mode: GardenMode, conn: string): Promise<{ ok: boolean; holder: Presence | null }> {
    const value = this.presenceValue(sid, mode, conn);
    const result = await this.redis.claimPresence(role, sid, value, PRESENCE_TTL_MS);
    return { ok: result.ok, holder: parsePresence(result.current ?? null) };
  }
  async refreshPresence(role: Role, value: string): Promise<boolean> {
    return this.redis.refreshPresence(role, value, PRESENCE_TTL_MS);
  }
  async releasePresence(role: Role, sid: string): Promise<void> { await this.redis.releasePresence(role, sid); }
  async releasePresenceValue(role: Role, value: string): Promise<void> { await this.redis.releasePresenceValue(role, value); }

  // Chat and loose props live beside the world and announce themselves atomically.
  async history(mode: GardenMode): Promise<ChatMessage[]> { return this.redis.chatHistory(mode); }
  async addChat(mode: GardenMode, message: ChatMessage): Promise<void> {
    await this.redis.addChat(mode, message, { type: 'chat', mode, message, origin: this.instanceId });
  }
  async props(mode: GardenMode): Promise<PropPose[]> { return this.redis.propPoses(mode); }
  async shareProps(mode: GardenMode, poses: PropPose[]): Promise<void> {
    await this.redis.setPropPoses(mode, poses, { type: 'props', mode, poses, origin: this.instanceId });
  }

  async publishSignal(mode: GardenMode, to: Role, signal: unknown): Promise<void> {
    await this.redis.publish({ type: 'signal', mode, to, signal, origin: this.instanceId });
  }
  async kick(role: Role, sid?: string, except?: string): Promise<void> {
    await this.redis.publish({ type: 'kick', role, sid, except, origin: this.instanceId });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.handlers.clear();
    this.resyncHandlers.clear();
    await this.redis.close();
  }
}

export function defaultRedisPrefix(): string {
  return 'garden:' + (process.env.VERCEL_ENV || 'local') + ':';
}
