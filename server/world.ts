import { ROLES } from '../shared/types.js';
import type { ActionResult, GardenMode, Role, WorldState } from '../shared/types.js';
import type { WorldStore } from './store.js';
import {
  actPlayer, advanceWorld, applyMove, canReady, connectPlayer, disconnectPlayer, freshWorld,
  type MovementTrackers, type WorldRules,
} from './rules.js';

/** Local single-instance garden. State changes are synchronous and saved to SQLite. */
export class GardenWorld {
  state: WorldState;
  private movement: MovementTrackers = new Map();
  private dirty = false;
  private lastSave = 0;
  private withRollback<T>(operation: () => T): T {
    const previous = structuredClone(this.state);
    const previousMovement = new Map(this.movement);
    const previousDirty = this.dirty;
    const previousSave = this.lastSave;
    try { return operation(); }
    catch (error) {
      this.state = previous;
      this.movement = previousMovement;
      this.dirty = previousDirty;
      this.lastSave = previousSave;
      throw error;
    }
  }
  private rules(now: number): WorldRules {
    return { state: this.state, mode: this.mode, movement: this.movement, now };
  }
  private runRules<T>(now: number, operation: (rules: WorldRules) => T, saveWhen?: (result: T) => boolean): T {
    return this.withRollback(() => {
      const rules = this.rules(now);
      const result = operation(rules);
      // A reset replaces the whole garden instead of editing it in place.
      this.state = rules.state;
      if (saveWhen?.(result)) this.save();
      return result;
    });
  }
  constructor(private store: WorldStore, private mode: GardenMode = 'anniversary') {
    const now = Date.now();
    this.state = store.load() ?? freshWorld(now);
    for (const role of ROLES) {
      this.state.players[role].online = false;
      if (['walk', 'wave', 'hold'].includes(this.state.players[role].animation)) this.state.players[role].animation = 'idle';
    }
    if (canReady(this.state, this.mode)) this.state.ceremony.ready = [];
    this.state.invitation = null;
    if (this.state.interaction?.kind === 'hold') this.state.interaction = null;
    this.tick(now);
    this.save();
  }
  snapshot(): WorldState { return { ...this.state, serverNow: Date.now() }; }
  private save(): void {
    this.state.serverNow = Date.now();
    this.store.save(this.state);
    this.lastSave = Date.now();
    this.dirty = false;
  }
  flush(): void { this.save(); }
  connect(role: Role): void {
    this.runRules(Date.now(), rules => connectPlayer(rules, role), () => true);
  }
  disconnect(role: Role): void {
    this.runRules(Date.now(), rules => disconnectPlayer(rules, role), () => true);
  }
  move(role: Role, input: unknown): ActionResult {
    const result = applyMove(this.rules(Date.now()), role, input);
    if (result.ok) this.dirty = true;
    return result;
  }
  action(role: Role, input: unknown): ActionResult {
    const now = Date.now();
    // Timers advance first, just as they do on the shared world before an action.
    this.runRules(now, rules => advanceWorld(rules), changed => changed);
    return this.runRules(now, rules => actPlayer(rules, role, input), result => result.ok);
  }
  tick(now = Date.now()): boolean {
    return this.runRules(now, rules => advanceWorld(rules), changed => changed || (this.dirty && now - this.lastSave >= 1000));
  }
}
