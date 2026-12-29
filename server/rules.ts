import { DESSERT, DESSERT_REACH, DESSERT_STAND, SPOONFULS } from '../shared/dessert.js';
import { CAKE, BENCH, MEMORY_POINTS, ROLES, SPAWNS, distance, partnerOf } from '../shared/types.js';
import type { Action, ActionResult, GardenMode, Role, Vec3, WorldState } from '../shared/types.js';
import { BALLOON_COUNT, TREATS } from '../shared/treats.js';
import { LUNCH, lunchExit, lunchFacing, lunchFinished, lunchSeat } from '../shared/lunch.js';
import { restExit, restSpot, REST, SONG_DELAY } from '../shared/rest.js';

// The garden's rules are plain functions over a WorldState so the same logic can
// run in the local SQLite server and in the shared Redis world.
export interface MovementCredit { at: number; credit: number; }
export type MovementTrackers = Map<Role, MovementCredit>;
export interface WorldRules {
  state: WorldState;
  mode: GardenMode;
  movement: MovementTrackers;
  now: number;
}

const okay: ActionResult = { ok: true };
const no = (error: string): ActionResult => ({ ok: false, error });

export function freshWorld(now: number): WorldState {
  return {
    players: {
      Aswin: { role: 'Aswin', position: [...SPAWNS.Aswin], rotation: Math.PI, animation: 'idle', online: false, memories: [] },
      Kunjii: { role: 'Kunjii', position: [...SPAWNS.Kunjii], rotation: Math.PI, animation: 'idle', online: false, memories: [] },
    },
    ceremony: { phase: 'waiting', ready: [], startAt: null, litAt: null },
    interaction: null, invitation: null, fed: [], surpriseAt: null, photoAt: null, popped: [], unwrapped: [], lunch: {}, goodnight: {}, songAt: null, spoonfuls: 0, waves: {}, createdAt: now, serverNow: now,
  };
}

export function canReady(state: WorldState, mode: GardenMode): boolean {
  return state.ceremony.phase === (mode === 'newyear' ? 'blown' : 'waiting');
}

export function inFinale(state: WorldState, mode: GardenMode, now: number): boolean {
  return mode === 'newyear' && state.surpriseAt !== null && now < state.surpriseAt + 42000;
}

export function cinematic(state: WorldState, mode: GardenMode, now: number): boolean {
  return state.ceremony.phase === 'countdown' || state.ceremony.phase === 'cut' || inFinale(state, mode, now);
}

export function busy(state: WorldState, mode: GardenMode, now: number): boolean {
  return cinematic(state, mode, now) || state.interaction !== null;
}

function together(state: WorldState, radius = 3.5): boolean {
  return ROLES.every(role => state.players[role].online) && distance(state.players.Aswin.position, state.players.Kunjii.position) <= radius;
}

function bothAtCake(state: WorldState): boolean {
  return ROLES.every(r => state.players[r].online && distance(state.players[r].position, CAKE) <= 3.5);
}

function posePair(state: WorldState, separation: number): void {
  const a = state.players.Aswin;
  const b = state.players.Kunjii;
  const x = (a.position[0] + b.position[0]) / 2;
  const z = (a.position[2] + b.position[2]) / 2;
  a.position = [x - separation / 2, 0, z];
  b.position = [x + separation / 2, 0, z];
  a.rotation = Math.PI / 2;
  b.rotation = -Math.PI / 2;
}

function someoneIs(state: WorldState, animation: 'eat' | 'rest'): boolean {
  return ROLES.some(role => state.players[role].animation === animation);
}

function endInteraction(state: WorldState): void {
  state.interaction = null;
  for (const role of ROLES) state.players[role].animation = 'idle';
}

/** True when advanceWorld would change the garden at this moment. */
export function worldDue(state: WorldState, now: number): boolean {
  const ceremony = state.ceremony;
  if (ceremony.startAt && ceremony.phase !== 'complete') {
    if (now >= ceremony.startAt + 11000) return true;
    if (now >= ceremony.startAt + 4500 && ceremony.phase !== 'cut') return true;
  }
  if (state.invitation && now >= state.invitation.expiresAt) return true;
  if (state.interaction?.endAt && now >= state.interaction.endAt) return true;
  if (state.waves) for (const role of ROLES) {
    const ends = state.waves[role];
    if (ends !== undefined && now >= ends) return true;
  }
  return false;
}

export function advanceWorld(rules: WorldRules): boolean {
  const { state, now } = rules;
  let changed = false;
  const ceremony = state.ceremony;
  if (ceremony.startAt && ceremony.phase !== 'complete') {
    if (now >= ceremony.startAt + 11000) {
      ceremony.phase = 'complete';
      for (const role of ROLES) state.players[role].animation = 'idle';
      changed = true;
    } else if (now >= ceremony.startAt + 4500 && ceremony.phase !== 'cut') { ceremony.phase = 'cut'; changed = true; }
  }
  if (state.invitation && now >= state.invitation.expiresAt) { state.invitation = null; changed = true; }
  if (state.interaction?.endAt && now >= state.interaction.endAt) { endInteraction(state); changed = true; }
  if (state.waves) for (const role of ROLES) {
    const ends = state.waves[role];
    if (ends !== undefined && now >= ends) {
      if (state.players[role].animation === 'wave') state.players[role].animation = 'idle';
      delete state.waves[role];
      changed = true;
    }
  }
  return changed;
}

export function connectPlayer(rules: WorldRules, role: Role): void {
  const player = rules.state.players[role];
  if (player.online) return;
  player.online = true;
  if (['walk', 'wave', 'hold'].includes(player.animation)) player.animation = 'idle';
  rules.movement.set(role, { at: rules.now, credit: 0.8 });
}

export function disconnectPlayer(rules: WorldRules, role: Role): void {
  const state = rules.state;
  state.players[role].online = false;
  if (canReady(state, rules.mode)) state.ceremony.ready = [];
  state.invitation = null;
  if (state.interaction?.kind === 'hold') endInteraction(state);
  if (['walk', 'wave'].includes(state.players[role].animation)) state.players[role].animation = 'idle';
  if (state.waves) delete state.waves[role];
  rules.movement.delete(role);
}

export function applyMove(rules: WorldRules, role: Role, input: unknown): ActionResult {
  if (!input || typeof input !== 'object') return no('Invalid movement.');
  const value = input as { position?: unknown; rotation?: unknown; animation?: unknown };
  if (!Array.isArray(value.position) || value.position.length !== 3 || !value.position.every(n => typeof n === 'number' && Number.isFinite(n))) return no('Invalid position.');
  if (typeof value.rotation !== 'number' || !Number.isFinite(value.rotation) || !['walk', 'idle'].includes(String(value.animation))) return no('Invalid movement.');
  const position = value.position as Vec3;
  if (Math.abs(position[0]) > 16 || position[2] < -17 || position[2] > 15 || Math.abs(position[1]) > 0.1) return no('Stay inside our garden.');
  const { state, mode, now, movement } = rules;
  const player = state.players[role];
  if (!player.online) return no('Reconnect before moving.');
  const interaction = state.interaction;
  if (cinematic(state, mode, now) || player.animation === 'sit' || player.animation === 'eat' || player.animation === 'rest' || (interaction && (interaction.kind !== 'hold' || interaction.from !== role))) return no('Enjoy this moment together.');
  const tracker = movement.get(role) ?? { at: now, credit: 0.8 };
  const speed = interaction?.kind === 'hold' ? 2.4 : 5.5;
  tracker.credit = Math.min(1, tracker.credit + Math.max(0, now - tracker.at) / 1000 * speed);
  tracker.at = now;
  const traveled = distance(position, player.position);
  if (traveled > tracker.credit + 0.05) { movement.set(role, tracker); return no('Please move a little more slowly.'); }
  tracker.credit = Math.max(0, tracker.credit - traveled);
  movement.set(role, tracker);
  player.position = [position[0], 0, position[2]];
  player.rotation = ((value.rotation % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  player.animation = interaction?.kind === 'hold' ? 'hold' : value.animation as 'walk' | 'idle';
  if (state.waves) delete state.waves[role];
  if (interaction?.kind === 'hold') {
    const partner = state.players[partnerOf(role)];
    partner.position = [Math.max(-16, Math.min(16, position[0] + Math.cos(player.rotation) * 0.8)), 0, Math.max(-17, Math.min(15, position[2] - Math.sin(player.rotation) * 0.8))];
    partner.rotation = player.rotation;
    partner.animation = 'hold';
  }
  if (canReady(state, mode) && distance(player.position, CAKE) > 3.5 && state.ceremony.ready.includes(role)) state.ceremony.ready = state.ceremony.ready.filter(r => r !== role);
  return okay;
}

export function actPlayer(rules: WorldRules, role: Role, input: unknown): ActionResult {
  advanceWorld(rules);
  const { state, mode, now, movement } = rules;
  if (!input || typeof input !== 'object' || typeof (input as Action).type !== 'string') return no('Unknown interaction.');
  const action = input as Action;
  const player = state.players[role];
  if (!player.online) return no('Reconnect to continue.');
  if (action.type === 'reset') {
    if (mode !== 'newyear') return no('Unknown interaction.');
    if (action.createdAt !== state.createdAt) return no('The New Year garden has already been reset.');
    const fresh = freshWorld(Math.max(now, state.createdAt + 1));
    fresh.resetAt = fresh.createdAt;
    for (const r of ROLES) fresh.players[r].online = state.players[r].online;
    rules.state = fresh;
    movement.clear();
    return okay;
  }
  if (action.type === 'photo') {
    if (mode !== 'newyear') return no('Unknown interaction.');
    if (state.players[partnerOf(role)].online && !together(state)) return no('Come closer to fit in the same picture.');
    if (state.photoAt && now < state.photoAt + 2800) return no('Your picture is still developing.');
    state.photoAt = now + 1200;
    return okay;
  }
  if (action.type === 'release') {
    if (state.interaction?.kind === 'hold' || state.interaction?.kind === 'dance') endInteraction(state);
    else if (state.invitation?.from === role) state.invitation = null;
    return okay;
  }
  if (action.type === 'stand') {
    if (busy(state, mode, now)) return no('Enjoy this moment together.');
    if (player.animation === 'sit') player.animation = 'idle';
    if (player.animation === 'eat') {
      player.animation = 'idle';
      player.position = lunchExit(role);
      delete state.lunch?.[role];
      movement.set(role, { at: now, credit: 0.8 });
    }
    if (player.animation === 'rest') {
      player.animation = 'idle';
      player.position = restExit(role);
      state.songAt = null;
      delete state.goodnight?.[role];
      movement.set(role, { at: now, credit: 0.8 });
    }
    return okay;
  }
  if (action.type === 'memory') {
    if (!Number.isInteger(action.index) || action.index < 0 || action.index >= MEMORY_POINTS.length) return no('Unknown memory.');
    if (distance(player.position, MEMORY_POINTS[action.index]) > 2.8) return no('Come a little closer to this memory.');
    if (!player.memories.includes(action.index)) player.memories.push(action.index);
    return okay;
  }
  // Balloons and gift boxes are shared: either player can open them, once.
  if (action.type === 'pop' || action.type === 'unwrap') {
    const popping = action.type === 'pop';
    if (mode !== 'newyear') return no('Unknown interaction.');
    if (!Number.isInteger(action.index) || action.index < 0 || action.index >= (popping ? BALLOON_COUNT : TREATS.length)) return no('Unknown surprise.');
    if (cinematic(state, mode, now)) return no('Enjoy this moment together.');
    const done = popping ? (state.popped ??= []) : (state.unwrapped ??= []);
    if (!done.includes(action.index)) done.push(action.index);
    return okay;
  }
  if (action.type === 'balloons') {
    if (mode !== 'newyear') return no('Unknown interaction.');
    state.popped = [];
    return okay;
  }
  if (state.interaction?.kind === 'hold') return no('Let go of each other’s hands first.');
  if (busy(state, mode, now)) return no('Enjoy this moment together.');
  if (['request', 'feed', 'dessert'].includes(action.type)) {
    if (someoneIs(state, 'eat')) return no('Finish your lunch first, then stand up.');
    if (someoneIs(state, 'rest')) return no('Get up from the grass first.');
  }
  if (player.animation === 'rest' && ['wave', 'sit', 'rest'].includes(action.type)) return no('You are already lying down.');
  if (player.animation === 'eat' && ['wave', 'sit'].includes(action.type)) return no('Stand up from lunch first.');
  switch (action.type) {
    case 'eat': {
      if (mode !== 'newyear') return no('Unknown interaction.');
      if (distance(player.position, LUNCH) > 3) return no('Come closer to the lunch table.');
      const lunch = state.lunch ??= {};
      const started = lunch[role];
      // Asking again only serves another plate once this one is empty.
      if (player.animation === 'eat' && started && !lunchFinished(started, now)) return no('There is still food on your plate.');
      state.invitation = null;
      if (state.waves) delete state.waves[role];
      player.animation = 'eat';
      player.position = lunchSeat(role);
      player.rotation = lunchFacing(role);
      lunch[role] = now + 900;
      break;
    }
    case 'rest':
      if (mode !== 'newyear') return no('Unknown interaction.');
      if (distance(player.position, REST) > 3) return no('Come closer to the flowers under the lanterns.');
      state.invitation = null;
      if (state.waves) delete state.waves[role];
      player.animation = 'rest';
      player.position = restSpot(role);
      player.rotation = Math.PI;
      delete state.goodnight?.[role];
      // The song waits until each of them has an earbud.
      state.songAt = ROLES.every(r => state.players[r].online && state.players[r].animation === 'rest') ? now + SONG_DELAY : null;
      break;
    case 'goodnight': {
      if (mode !== 'newyear') return no('Unknown interaction.');
      if (player.animation !== 'rest') return no('Lie down in the grass first.');
      const nights = state.goodnight ??= {};
      if (nights[role]) return no('You already said good night. Sweet dreams.');
      // Everyone lying here drifts off together.
      for (const r of ROLES) if (state.players[r].online && state.players[r].animation === 'rest') nights[r] ??= now + 400;
      break;
    }
    case 'light':
      if (mode !== 'newyear' || state.ceremony.phase !== 'waiting') return no('The candles have already been lit.');
      if (!bothAtCake(state)) return no('Both of you need to be beside the cake.');
      state.invitation = null;
      state.ceremony.phase = 'lit';
      state.ceremony.litAt = now + 600;
      break;
    case 'blow':
      if (mode !== 'newyear' || state.ceremony.phase !== 'lit') return no('Light the candles first.');
      if (role !== 'Kunjii') return no('It’s Kunjii’s turn to make a wish.');
      if (!bothAtCake(state)) return no('Both of you need to be beside the cake.');
      state.ceremony.phase = 'blown';
      break;
    case 'ready': {
      if (!canReady(state, mode)) return no(state.ceremony.startAt ? 'Our cake has already been cut.' : 'Make a wish and blow out the candles first.');
      if (!bothAtCake(state)) return no('Both of you need to be beside the cake.');
      if (!state.ceremony.ready.includes(role)) state.ceremony.ready.push(role);
      if (state.ceremony.ready.length === 2) {
        state.ceremony.phase = 'countdown';
        state.ceremony.startAt = now + 1500;
        // Saved spots after the cut, clear of the tablecloth.
        state.players.Aswin.position = [-0.65, 0, 1.72];
        state.players.Kunjii.position = [0.65, 0, 1.72];
        for (const r of ROLES) { state.players[r].rotation = Math.PI; state.players[r].animation = 'cut'; }
        state.invitation = null;
      }
      break;
    }
    case 'wave':
      if (mode === 'newyear' && player.animation === 'sit') return no('Stand up to wave.');
      player.animation = 'wave';
      (state.waves ??= {})[role] = now + 2300;
      break;
    case 'sit':
      if (distance(player.position, BENCH) > 3) return no('Come closer to the bench.');
      player.animation = 'sit';
      player.position = [(role === 'Aswin' ? -1 : 1) * (mode === 'newyear' ? .26 : .5), 0, -11.8];
      player.rotation = Math.PI; break;
    case 'request':
      if (action.kind !== 'hug' && action.kind !== 'hold' && !(mode === 'newyear' && action.kind === 'dance')) return no('Unknown invitation.');
      if (mode === 'anniversary' && state.ceremony.phase !== 'complete') return no('Let’s cut our cake together first.');
      if (!together(state)) return no('Come a little closer to each other.');
      if (state.invitation) return no('There is already an invitation waiting.');
      state.invitation = { kind: action.kind, from: role, expiresAt: now + 30000 }; break;
    case 'respond': {
      const invitation = state.invitation;
      if (typeof action.accept !== 'boolean' || !invitation || invitation.from === role || invitation.expiresAt < now) return no('There is no invitation to answer.');
      if (!action.accept) { state.invitation = null; break; }
      if (!together(state)) return no('Come a little closer to each other.');
      state.invitation = null;
      if (canReady(state, mode)) state.ceremony.ready = [];
      state.interaction = { kind: invitation.kind, from: invitation.from, startAt: now + 300, endAt: invitation.kind === 'hug' ? now + 7300 : invitation.kind === 'dance' ? now + 14300 : null };
      if (invitation.kind === 'hug') posePair(state, 0.45);
      else if (invitation.kind === 'dance') posePair(state, 0.84);
      else {
        const leader = state.players[invitation.from];
        const partner = state.players[partnerOf(invitation.from)];
        partner.position = [Math.max(-16, Math.min(16, leader.position[0] + Math.cos(leader.rotation) * 0.8)), 0, Math.max(-17, Math.min(15, leader.position[2] - Math.sin(leader.rotation) * 0.8))];
        partner.rotation = leader.rotation;
      }
      for (const r of ROLES) state.players[r].animation = invitation.kind;
      break;
    }
    case 'feed':
      if (state.ceremony.phase !== 'complete') return no('Let’s cut our cake together first.');
      if (!together(state)) return no('Come a little closer to share your cake.');
      if (mode === 'anniversary' && state.fed.includes(role)) return no('You have already shared your slice.');
      state.invitation = null;
      // A slice is two bites. In the New Year garden a fresh one follows, as often as they like.
      if (mode === 'newyear' && state.fed.length >= 2) state.fed = [];
      state.fed.push(role);
      posePair(state, 0.9);
      state.interaction = { kind: 'feed', from: role, startAt: now + 300, endAt: now + 5300 };
      for (const r of ROLES) state.players[r].animation = 'feed';
      break;
    case 'dessert': {
      if (mode !== 'newyear') return no('Unknown interaction.');
      if (distance(player.position, DESSERT) > DESSERT_REACH) return no('Walk up to the dessert table first.');
      const eaten = state.spoonfuls ?? 0;
      if (eaten >= SPOONFULS) { state.spoonfuls = 0; break; }
      const partner = state.players[partnerOf(role)];
      if (!partner.online || distance(partner.position, DESSERT) > DESSERT_REACH) return no('Wait for ' + partnerOf(role) + ' to come to the dessert table.');
      state.invitation = null;
      state.spoonfuls = eaten + 1;
      // The one with the spoon stands on the left, with the table at their reaching hand.
      const [x, , z] = DESSERT_STAND;
      player.position = [x - .45, 0, z]; player.rotation = Math.PI / 2;
      partner.position = [x + .45, 0, z]; partner.rotation = -Math.PI / 2;
      state.interaction = { kind: 'feed', dessert: true, from: role, startAt: now + 300, endAt: now + 5300 };
      for (const r of ROLES) state.players[r].animation = 'feed';
      break;
    }
    case 'surprise':
      if (state.ceremony.phase !== 'complete') return no('Your surprise will open after the cake.');
      if (!ROLES.every(r => state.players[r].online && distance(state.players[r].position, BENCH) <= 3)) return no('Come to the lakeside together.');
      if (mode === 'newyear') {
        if (!ROLES.every(r => state.players[r].animation === 'sit')) return no('Sit on the bench together to watch the fireworks.');
        state.invitation = null;
        state.surpriseAt = now + 1000;
      } else state.surpriseAt ??= now + 1000;
      break;
    default: return no('Unknown interaction.');
  }
  return okay;
}
