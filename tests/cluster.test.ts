import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import { createAnniversaryServer } from '../server/app.ts';
import { GardenRedis } from '../server/redis.ts';
import type { ServerConfig } from '../server/config.ts';
import type { Action, ActionResult, ChatMessage, GardenMode, PropPose, Role, WorldState } from '../shared/types.ts';
import { SPAWNS } from '../shared/types.ts';
import { SPOONFULS } from '../shared/dessert.ts';

function findRedisUrl(): string | undefined {
  if (process.env.REDIS_URL) return process.env.REDIS_URL;
  // Local checkout convenience: the v0 workspace keeps its Redis URL in this ignored file.
  for (const file of ['.env.development.local', '.env.local', '.env']) {
    if (!existsSync(file)) continue;
    const line = readFileSync(file, 'utf8').split(/\r?\n/).find(entry => entry.startsWith('REDIS_URL='));
    const value = line?.slice('REDIS_URL='.length).trim().replace(/^['"]|['"]$/g, '');
    if (value) return value;
  }
  return undefined;
}

const redisUrl = findRedisUrl();
const skip = redisUrl ? false : 'Set REDIS_URL to run the shared-storage tests.';

const send = (socket: Socket, type: string, value: unknown): Promise<ActionResult> => new Promise((resolve, reject) => {
  socket.timeout(3000).emit(type, value, (error: Error | null, result: ActionResult) => error ? reject(error) : resolve(result));
});
const action = (socket: Socket, value: Action) => send(socket, 'action', value);
const sleep = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

async function until<T>(check: () => T | undefined | null | false, label: string, timeout = 6000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${label}`);
    await sleep(25);
  }
}

interface Player {
  role: Role;
  socket: Socket;
  history: ChatMessage[][];
  worlds: WorldState[];
  signals: Record<string, unknown>[];
  props: PropPose[][];
  chats: ChatMessage[];
  latest(): WorldState;
}

interface Instance {
  url: string;
  login(role: Role, cookie?: string): Promise<{ status: number; cookie: string; body: { ok?: boolean; error?: string; role?: Role } }>;
  connect(cookie: string, role: Role, mode?: GardenMode): Promise<Player>;
  close(): Promise<void>;
}

async function startInstance(options: { prefix: string; secret: string }): Promise<Instance> {
  const directory = await mkdtemp(join(tmpdir(), 'anniversary-cluster-'));
  const config: ServerConfig = {
    port: 0, host: '127.0.0.1', dataDir: directory,
    sessionSecret: options.secret, secureCookies: false, dev: false,
    redisUrl, redisKeyPrefix: options.prefix,
  };
  const server = await createAnniversaryServer(config);
  const url = `http://127.0.0.1:${await server.listen()}`;
  const sockets: Socket[] = [];
  let closed = false;
  return {
    url,
    async login(role, cookie = '') {
      const response = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify({ role }) });
      return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '', body: await response.json() as { ok?: boolean; error?: string; role?: Role } };
    },
    async connect(cookie, role, mode: GardenMode = 'newyear') {
      const socket = io(url, { auth: { mode }, transports: ['websocket'], extraHeaders: { Cookie: cookie }, autoConnect: false, reconnection: false, forceNew: true });
      sockets.push(socket);
      const history: ChatMessage[][] = [];
      const worlds: WorldState[] = [];
      const signals: Record<string, unknown>[] = [];
      const props: PropPose[][] = [];
      const chats: ChatMessage[] = [];
      socket.on('history', (list: ChatMessage[]) => history.push(list));
      socket.on('world', (state: WorldState) => worlds.push(state));
      socket.on('signal', (value: Record<string, unknown>) => signals.push(value));
      socket.on('props', (value: PropPose[]) => props.push(value));
      socket.on('chat', (value: ChatMessage) => chats.push(value));
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Socket connection timed out')), 5000);
        socket.once('connect', () => { clearTimeout(timer); resolve(); });
        socket.once('connect_error', error => { clearTimeout(timer); reject(error); });
        socket.connect();
      });
      const player: Player = { role, socket, history, worlds, signals, props, chats, latest: () => worlds[worlds.length - 1] };
      await until(() => worlds.length > 0 && history.length > 0, 'initial world and history');
      positions.set(player, [...SPAWNS[role]]);
      return player;
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const socket of sockets) socket.disconnect();
      await server.close();
      if (!basename(directory).startsWith('anniversary-cluster-')) throw new Error('Refusing to remove an unexpected test directory.');
      await rm(directory, { recursive: true, force: true });
    },
  };
}

const positions = new WeakMap<Player, [number, number, number]>();

/** Walk in small acknowledged steps so the garden's own speed limit accepts every move. */
async function walk(player: Player, to: [number, number, number]): Promise<void> {
  const from = positions.get(player) ?? SPAWNS[player.role];
  const steps = Math.max(2, Math.ceil(Math.hypot(to[0] - from[0], to[2] - from[2]) / 0.42));
  for (let step = 1; step <= steps; step++) {
    const ratio = step / steps;
    const position: [number, number, number] = [from[0] + (to[0] - from[0]) * ratio, 0, from[2] + (to[2] - from[2]) * ratio];
    const result = await send(player.socket, 'move', { position, rotation: 0, animation: step === steps ? 'idle' : 'walk' });
    assert.equal(result.ok, true, result.error);
    positions.set(player, position);
    if (step < steps) await sleep(100);
  }
}

async function moveNow(player: Player, position: [number, number, number], animation: 'walk' | 'idle', rotation = 0): Promise<ActionResult> {
  const result = await send(player.socket, 'move', { position, rotation, animation });
  if (result.ok) positions.set(player, position);
  return result;
}

async function withCluster(run: (context: {
  one: Instance; two: Instance; admin: GardenRedis; start: () => Promise<Instance>;
}) => Promise<void>): Promise<void> {
  assert.ok(redisUrl, 'REDIS_URL is required for this test.');
  const prefix = `garden:test:${randomBytes(6).toString('base64url')}:`;
  const secret = randomBytes(40).toString('base64url');
  const admin = new GardenRedis(redisUrl, prefix);
  await admin.connect();
  assert.equal(await admin.ping(), true);
  const instances: Instance[] = [];
  const start = async () => {
    const instance = await startInstance({ prefix, secret });
    instances.push(instance);
    return instance;
  };
  try {
    const one = await start();
    const two = await start();
    await run({ one, two, admin, start });
  } finally {
    for (const instance of instances.reverse()) await instance.close().catch(() => {});
    await admin.clearPrefix().catch(() => {});
    await admin.close();
  }
}

test('two server instances share movement, chat, voice signals, objects and invitations', { skip }, async () => {
  await withCluster(async ({ one, two, admin }) => {
    const loginA = await one.login('Aswin');
    const loginB = await two.login('Kunjii');
    assert.equal(loginA.status, 200);
    assert.equal(loginB.status, 200);
    const a = await one.connect(loginA.cookie, 'Aswin');
    const b = await two.connect(loginB.cookie, 'Kunjii');
    await until(() => a.latest()?.players.Kunjii.online && b.latest()?.players.Aswin.online, 'both players online on both instances');

    // Movement crosses instances.
    assert.equal((await moveNow(a, [-1.2, 0, 7], 'walk', 0.4)).ok, true);
    await until(() => b.latest()?.players.Aswin.position[0] === -1.2, 'remote movement');
    assert.equal(b.latest().players.Aswin.animation, 'walk');

    // Simultaneous moves from different instances both survive: neither overwrites the other.
    await sleep(120);
    const [moveA, moveB] = await Promise.all([
      moveNow(a, [-1, 0, 7], 'idle', 0.4),
      moveNow(b, [1.4, 0, 7], 'idle'),
    ]);
    assert.equal(moveA.ok, true, moveA.error);
    assert.equal(moveB.ok, true, moveB.error);
    for (const player of [a, b]) {
      await until(() => {
        const state = player.latest();
        return state.players.Aswin.position[0] === -1 && state.players.Kunjii.position[0] === 1.4;
      }, 'both simultaneous positions');
    }

    // Chat is delivered across instances in both directions.
    assert.equal((await send(a.socket, 'chat', 'Hello from the other instance')).ok, true);
    await until(() => b.chats.some(value => value.from === 'Aswin' && value.text === 'Hello from the other instance'), 'chat reaches the second instance');
    assert.equal((await send(b.socket, 'chat', 'And back again')).ok, true);
    await until(() => a.chats.some(value => value.from === 'Kunjii' && value.text === 'And back again'), 'chat returns to the first instance');
    assert.equal(b.chats.filter(value => value.text === 'Hello from the other instance').length, 1, 'chat is delivered once');

    // Voice signals reach only the partner, across instances.
    a.socket.emit('signal', { type: 'voice-ready' });
    await until(() => b.signals.some(value => value.type === 'voice-ready'), 'voice signal');

    // Moving objects persist and reach the partner.
    const pose: PropPose = { id: 4, p: [0.2, 0.35, 1.1], q: [0, 0.2, 0, 1] };
    a.socket.emit('props', [pose]);
    await until(() => b.props.some(list => list.some(item => item.id === 4)), 'prop pose');
    assert.equal((await admin.propPoses('newyear')).find(item => item.id === 4)?.p[1], 0.35);

    // An invitation made on one instance is answered on the other.
    await Promise.all([walk(a, [-0.6, 0, 2]), walk(b, [0.6, 0, 2])]);
    assert.equal((await action(a.socket, { type: 'request', kind: 'hold' })).ok, true);
    await until(() => b.latest()?.invitation?.from === 'Aswin', 'invitation on the second instance');
    assert.equal((await action(a.socket, { type: 'respond', accept: true })).ok, false, 'the inviter cannot answer their own invitation');
    assert.equal((await action(b.socket, { type: 'respond', accept: true })).ok, true);
    for (const player of [a, b]) await until(() => player.latest()?.interaction?.kind === 'hold', 'shared hold');
    assert.equal((await action(b.socket, { type: 'respond', accept: true })).ok, false, 'an answered invitation cannot run twice');
    assert.equal((await action(a.socket, { type: 'release' })).ok, true);
    for (const player of [a, b]) await until(() => player.latest()?.interaction === null, 'released hold');

    // A brief disconnect keeps the player online for their partner, and reconnecting restores chat and state.
    const marker = a.worlds.length;
    b.socket.disconnect();
    await sleep(500);
    assert.equal(a.latest().players.Kunjii.online, true, 'brief reconnect must not show the partner offline');
    const b2 = await one.connect(loginB.cookie, 'Kunjii');
    await until(() => b2.latest()?.players.Aswin.online && b2.history[0]?.some(item => item.text === 'And back again'), 'restored session on another instance');
    assert.equal(a.latest().players.Kunjii.online, true);
    assert.equal(a.worlds.slice(marker).every(state => state.players.Kunjii.online), true, 'no offline snapshot during the reconnect');

    // When a presence lease really lapses, the partner sees them go offline and voice closes.
    b2.socket.disconnect();
    await admin.client.del(admin.presenceKey('Kunjii'));
    await until(() => a.latest()?.players.Kunjii.online === false, 'partner offline after presence lapse');
    await until(() => a.signals.some(value => value.type === 'voice-off'), 'voice closed when partner left');
  });
});

test('simultaneous actions settle once and both instances agree', { skip }, async () => {
  await withCluster(async ({ one, two }) => {
    const a = await one.connect((await one.login('Aswin')).cookie, 'Aswin');
    const b = await two.connect((await two.login('Kunjii')).cookie, 'Kunjii');
    await until(() => a.latest()?.players.Kunjii.online && b.latest()?.players.Aswin.online, 'both online');

    // Both open the same balloon at the same instant: it is recorded exactly once.
    const [popA, popB] = await Promise.all([
      action(a.socket, { type: 'pop', index: 3 }),
      action(b.socket, { type: 'pop', index: 3 }),
    ]);
    assert.equal(popA.ok, true);
    assert.equal(popB.ok, true);
    for (const player of [a, b]) {
      await until(() => player.latest()?.popped?.includes(3), 'popped balloon');
    }
    assert.equal(a.latest().popped?.filter(index => index === 3).length, 1);

    // Both press ready together: one countdown, one shared start time.
    await Promise.all([walk(a, [-0.6, 0, 2]), walk(b, [0.6, 0, 2])]);
    assert.equal((await action(a.socket, { type: 'light' })).ok, true);
    assert.equal((await action(b.socket, { type: 'blow' })).ok, true);
    const [readyA, readyB] = await Promise.all([
      action(a.socket, { type: 'ready' }),
      action(b.socket, { type: 'ready' }),
    ]);
    assert.equal(readyA.ok, true, readyA.error);
    assert.equal(readyB.ok, true, readyB.error);
    const countdownA = await until(() => a.latest()?.ceremony.phase === 'countdown' && a.latest(), 'countdown for Aswin');
    const countdownB = await until(() => b.latest()?.ceremony.phase === 'countdown' && b.latest(), 'countdown for Kunjii');
    assert.equal(countdownA.ceremony.startAt, countdownB.ceremony.startAt);
    assert.deepEqual(new Set(countdownA.ceremony.ready), new Set(['Aswin', 'Kunjii']));
    assert.equal((await action(a.socket, { type: 'ready' })).ok, false, 'ready cannot start the ceremony twice');

    // The ceremony finishes through the shared timer on whichever instance is awake.
    const finished = await until(() => {
      const state = a.latest();
      return state.ceremony.phase === 'complete' && state;
    }, 'shared timer completes the ceremony', 16000);
    assert.equal(finished.ceremony.startAt, countdownA.ceremony.startAt);
    await until(() => b.latest()?.ceremony.phase === 'complete', 'completion reaches the other instance');
  });
});

test('death by chocolate counts one spoonful for two simultaneous presses on different instances', { skip }, async () => {
  await withCluster(async ({ one, two }) => {
    const a = await one.connect((await one.login('Aswin')).cookie, 'Aswin');
    const b = await two.connect((await two.login('Kunjii')).cookie, 'Kunjii');
    await until(() => a.latest()?.players.Kunjii.online && b.latest()?.players.Aswin.online, 'both online');

    await Promise.all([walk(a, [-6.6, 0, -4]), walk(b, [-5.4, 0, -4])]);

    // Both press at the same instant on different instances: only one spoonful is taken.
    const [firstA, firstB] = await Promise.all([
      action(a.socket, { type: 'dessert' }),
      action(b.socket, { type: 'dessert' }),
    ]);
    assert.equal([firstA, firstB].filter(result => result.ok).length, 1, 'exactly one simultaneous press counts');
    for (const player of [a, b]) {
      const state = await until(() => player.latest()?.interaction?.dessert && player.latest(), 'shared dessert feeding');
      assert.equal(state.spoonfuls, 1);
      assert.equal(state.interaction?.kind, 'feed');
    }
    const spent = firstA.ok ? a : b;
    assert.equal((await action(spent.socket, { type: 'dessert' })).ok, false, 'the bowl cannot be served while a spoonful is being shared');

    // The remaining spoonfuls alternate across instances until the bowl is empty.
    for (let taken = 2; taken <= SPOONFULS; taken++) {
      for (const player of [a, b]) await until(() => player.latest()?.interaction === null, 'spoonful finishes', 9000);
      const next = taken % 2 ? b : a;
      assert.equal((await action(next.socket, { type: 'dessert' })).ok, true, `spoonful ${taken}`);
      for (const player of [a, b]) await until(() => player.latest()?.spoonfuls === taken, `spoonful ${taken} on both instances`);
    }
    for (const player of [a, b]) await until(() => player.latest()?.interaction === null, 'last spoonful finishes', 9000);

    // The empty bowl is refilled by the next dessert press instead of serving a spoonful.
    assert.equal((await action(a.socket, { type: 'dessert' })).ok, true);
    for (const player of [a, b]) {
      const state = await until(() => player.latest()?.spoonfuls === 0 && player.latest(), 'refilled bowl');
      assert.equal(state.interaction, null);
    }
  });
});

test('sessions and logout are shared, and a fresh instance keeps progress', { skip }, async () => {
  await withCluster(async ({ one, two, start }) => {
    // Visitors just choose their character; the cookie works on every instance.
    const sessionA = await one.login('Aswin');
    assert.equal(sessionA.status, 200);
    assert.equal(sessionA.body.role, 'Aswin');
    const sessionOnTwo = await fetch(`${two.url}/api/session`, { headers: { Cookie: sessionA.cookie } });
    assert.equal((await sessionOnTwo.json() as { ok: boolean; role: Role }).ok, true);

    // An unauthenticated socket is refused; the signed-in one works on either instance.
    await assert.rejects(two.connect('', 'Aswin'), /Choose your character/);
    const a = await one.connect(sessionA.cookie, 'Aswin');
    await until(() => a.latest()?.players.Aswin.online, 'Aswin online');
    assert.equal((await action(a.socket, { type: 'pop', index: 7 })).ok, true);
    assert.equal((await send(a.socket, 'chat', 'Kept for the next instance')).ok, true);

    // Another device cannot enter as the same character while they are here.
    const occupied = await two.login('Aswin');
    assert.equal(occupied.status, 409);

    // Closing the instance that hosted the game keeps the login, chat and garden for a fresh instance.
    a.socket.disconnect();
    await one.close();
    const three = await start();
    const sessionOnThree = await fetch(`${three.url}/api/session`, { headers: { Cookie: sessionA.cookie } });
    assert.equal((await sessionOnThree.json() as { ok: boolean; role: Role }).ok, true);
    const a3 = await three.connect(sessionA.cookie, 'Aswin');
    await until(() => a3.latest()?.popped?.includes(7), 'garden progress after moving instances');
    assert.equal(a3.history[0]?.some(item => item.text === 'Kept for the next instance'), true);

    // Signing out on one instance ends the session and connection everywhere.
    const logout = await fetch(`${three.url}/api/logout`, { method: 'POST', headers: { Cookie: sessionA.cookie } });
    assert.equal(logout.status, 200);
    await until(() => !a3.socket.connected, 'logout disconnects the socket');
    const afterLogout = await fetch(`${two.url}/api/session`, { headers: { Cookie: sessionA.cookie } });
    assert.equal((await afterLogout.json() as { ok: boolean }).ok, false);
    await assert.rejects(two.connect(sessionA.cookie, 'Aswin'), /Choose your character/);

    // Once signed out, the character can enter again.
    const fresh = await two.login('Aswin');
    assert.equal(fresh.status, 200);
  });
});
