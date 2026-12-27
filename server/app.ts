import express from 'express';
import { createServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { Socket } from 'socket.io';
import { Server } from 'socket.io';
import type { Role, ActionResult, ChatMessage, GardenMode, PropPose, WorldState } from '../shared/types.js';
import { ROLES, parsePropPoses, partnerOf } from '../shared/types.js';
import { createSession, encodeSession, equalSecret, isRole, readSession, requiresCode, roleGrant, sessionCookie } from './auth.js';
import { newyearContent, newyearLetter, goodnightNote, seedNewYear } from './newyear.js';
import { fetchMissing } from './cloud.js';
import type { Session } from './auth.js';
import type { ServerConfig } from './config.js';
import { WorldStore } from './store.js';
import { GardenWorld } from './world.js';
import {
  GardenCluster, MODES, PRESENCE_REFRESH_MS, PRESENCE_SWEEP_MS, TICK_INTERVAL_MS, defaultRedisPrefix,
  type ClusterEvent,
} from './cluster.js';
import { worldDue } from './rules.js';
import { privateFilePatterns, privateFileRequest } from './private-files.js';

interface ActivePlayer { socket: Socket; session: Session; mode: GardenMode; }
interface ClusterPlayer extends ActivePlayer { conn: string; presence: string; }
interface Counter { count: number; until: number; }
type Ack = ((result: ActionResult) => void) | undefined;
const answer = (ack: unknown, result: ActionResult) => { if (typeof ack === 'function') (ack as NonNullable<Ack>)(result); };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
const MOVE_BATCH_MS = 80;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;

// Socket messages arrive at 18 Hz while walking. Batching movement into one
// shared save keeps Redis command use modest without changing the walk feel.
function createLimiter() {
  const limits = new Map<string, Counter>();
  return (kind: string, max: number, milliseconds = 1000): boolean => {
    const now = Date.now();
    const previous = limits.get(kind);
    const limit = previous && previous.until > now ? previous : { count: 0, until: now + milliseconds };
    limit.count++; limits.set(kind, limit);
    return limit.count <= max;
  };
}

function cleanChat(input: unknown): { text: string } | { error: string } {
  if (typeof input !== 'string' || input.length > 600 || !input.trim()) return { error: 'Write a message of 1–600 characters.' };
  const text = input.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  if (!text) return { error: 'Please write a message.' };
  return { text };
}

function cleanSignal(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== 'object') return null;
  const value = input as Record<string, unknown>;
  if (JSON.stringify(value).length > 12000) return null;
  if (value.type === 'voice-ready' || value.type === 'voice-off') return { type: value.type };
  if (value.description && typeof value.description === 'object') {
    const desc = value.description as Record<string, unknown>;
    if (['offer', 'answer', 'rollback'].includes(String(desc.type)) && (desc.sdp === undefined || typeof desc.sdp === 'string')) {
      return { description: { type: desc.type, sdp: desc.sdp } };
    }
    return null;
  }
  if (value.candidate && typeof value.candidate === 'object') {
    const candidate = value.candidate as Record<string, unknown>;
    if (typeof candidate.candidate === 'string' && (candidate.sdpMid === null || candidate.sdpMid === undefined || typeof candidate.sdpMid === 'string') && (candidate.sdpMLineIndex === null || candidate.sdpMLineIndex === undefined || Number.isInteger(candidate.sdpMLineIndex))) {
      return { candidate: { candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex, usernameFragment: candidate.usernameFragment } };
    }
  }
  return null;
}

export async function listenForGarden(http: HttpServer, config: ServerConfig): Promise<number> {
  http.listen(config.port, config.host);
  await once(http, 'listening');
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('The garden could not start.');
  return address.port;
}

export async function createAnniversaryServer(config: ServerConfig, http = createServer(), app = express()) {
  app.disable('x-powered-by');
  // Apply before either Vite or static serving; private data may live outside .data.
  app.use((request, response, next) => {
    if (privateFileRequest(request.url, config.dataDir)) { response.status(404).end(); return; }
    next();
  });
  http.on('request', app);
  // With a shared database, everything a second instance needs lives in Redis.
  const cluster = config.redisUrl ? await GardenCluster.open(config.redisUrl, config.redisKeyPrefix ?? defaultRedisPrefix()) : null;
  if (config.serverless && !cluster) console.warn('REDIS_URL is not configured. World state, chat and sessions will only last as long as this serverless instance.');
  const store = cluster ? null : new WorldStore(config.dataDir);
  // With a bucket, missing files come from there. Sample or inline copies would hide them.
  if (!config.cloud) seedNewYear(config.dataDir);
  const world = cluster ? null : new GardenWorld(store!);
  const newyearStore = cluster ? null : new WorldStore(config.dataDir, 'newyear');
  const newyearWorld = cluster ? null : new GardenWorld(newyearStore!, 'newyear');
  // Loose props (gifts, balloons) are simulated in each browser; the last
  // player to touch one shares its pose. Locally this is kept in memory only.
  const propPoses: Record<GardenMode, Map<number, PropPose>> = { newyear: new Map(), anniversary: new Map() };
  const active = new Map<Role, ActivePlayer>();
  const loginLimits = new Map<string, Counter>();
  const local = cluster ? null : {
    store: store!, world: world!, newyearStore: newyearStore!, newyearWorld: newyearWorld!, active,
    gardens: { anniversary: { world: world!, store: store! }, newyear: { world: newyearWorld!, store: newyearStore! } } as Record<GardenMode, { world: GardenWorld; store: WorldStore }>,
  };
  const allowedOrigin = (request: IncomingMessage): boolean => {
    const origin = request.headers.origin;
    if (!origin) return true;
    try {
      const forwarded = (name: string) => request.headers[name]?.toString().split(',')[0].trim();
      const protocol = forwarded('x-forwarded-proto') || 'http';
      const host = forwarded('x-forwarded-host') || request.headers.host;
      const expected = config.publicUrl ? new URL(config.publicUrl).origin : `${protocol}://${host}`;
      return new URL(origin).origin === expected;
    } catch { return false; }
  };
  const io = new Server(http, {
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 10000,
    pingTimeout: 20000,
    serveClient: false,
    allowRequest: (request, callback) => callback(null, allowedOrigin(request)),
  });
  app.use((_request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), geolocation=()');
    next();
  });
  app.use('/api', (_request, response, next) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  app.use(express.json({ limit: '4kb' }));
  app.use('/api', (request, response, next) => {
    if (request.method !== 'GET' && !allowedOrigin(request)) {
      response.status(403).json({ ok: false, error: 'This request came from another website.' }); return;
    }
    next();
  });

  const verifyLocalSession = (request: IncomingMessage): Session | null => {
    const session = readSession(request.headers, config.sessionSecret);
    if (!session) return null;
    // Serverless instances without Redis keep their database in /tmp, so a signed
    // session from another (or a recycled) instance is trusted on its signature alone.
    if (!config.serverless && !local!.store.sessionActive(session)) return null;
    if (requiresCode(request, config) && (!session.grant || session.grant !== roleGrant(session.role, config))) return null;
    return session;
  };
  const verifyClusterSession = async (request: IncomingMessage): Promise<Session | null> => {
    const session = readSession(request.headers, config.sessionSecret);
    if (!session) return null;
    if (!(await cluster!.sessionActive(session))) return null;
    if (requiresCode(request, config) && (!session.grant || session.grant !== roleGrant(session.role, config))) return null;
    return session;
  };
  app.get('/api/health', (_request, response) => response.json({ ok: true, storage: cluster ? 'redis' : 'local' }));
  app.get('/api/session', async (request, response) => {
    const session = cluster ? await verifyClusterSession(request) : verifyLocalSession(request);
    response.json({ ok: !!session, role: session?.role, requiresCode: requiresCode(request, config) });
  });
  app.post('/api/login', async (request, response) => {
    const key = request.socket.remoteAddress ?? 'unknown';
    const now = Date.now();
    let failedAttempt = () => {};
    if (cluster) {
      if ((await cluster.redis.hitLimit('login:' + key, LOGIN_WINDOW_MS)) > 12) {
        response.status(429).json({ ok: false, error: 'Too many attempts. Try again in a few minutes.' }); return;
      }
    } else {
      for (const [ip, limit] of loginLimits) if (limit.until < now) loginLimits.delete(ip);
      const limit = loginLimits.get(key) ?? { count: 0, until: now + LOGIN_WINDOW_MS };
      if (limit.count >= 12) { response.status(429).json({ ok: false, error: 'Too many attempts. Try again in a few minutes.' }); return; }
      loginLimits.set(key, limit);
      failedAttempt = () => { limit.count++; loginLimits.set(key, limit); };
    }
    const { role, code } = request.body ?? {};
    if (!isRole(role)) {
      failedAttempt();
      response.status(400).json({ ok: false, error: 'Choose Aswin or Kunjii to enter the garden.' }); return;
    }
    const previous = cluster ? await verifyClusterSession(request) : verifyLocalSession(request);
    const remote = requiresCode(request, config);
    const grant = roleGrant(role, config);
    if (remote && previous?.role !== role) {
      if (!grant) {
        failedAttempt();
        response.status(403).json({ ok: false, requiresCode: true, error: 'Remote entry needs a separate private access code for each character on the server.' }); return;
      }
      if (typeof code !== 'string' || !equalSecret(code, config.accessCodes![role]!)) {
        failedAttempt();
        response.status(403).json({ ok: false, requiresCode: true, error: 'Enter the private code for this character.' }); return;
      }
    }
    if (cluster) await cluster.redis.clearLimit('login:' + key); else loginLimits.delete(key);
    const occupiedSid = cluster ? (await cluster.readPresence(role))?.sid : local!.active.get(role)?.session.sid;
    if (occupiedSid && occupiedSid !== previous?.sid) {
      response.status(409).json({ ok: false, error: `${role} is already here on another device. Choose the other character.` }); return;
    }
    const session = createSession(role, previous);
    if (remote) session.grant = grant;
    if (previous && previous.role !== role) {
      if (cluster) {
        await cluster.revokeSession(previous.sid);
        await cluster.releasePresence(previous.role, previous.sid);
        await cluster.kick(previous.role, previous.sid);
        disconnectLocalPlayer(previous.role, previous.sid);
      } else {
        local!.store.revokeSession(previous.sid);
        const old = local!.active.get(previous.role);
        if (old?.session.sid === previous.sid) old.socket.disconnect(true);
      }
    }
    if (cluster) await cluster.registerSession(session); else local!.store.registerSession(session);
    response.setHeader('Set-Cookie', sessionCookie(encodeSession(session, config.sessionSecret), config.secureCookies));
    response.json({ ok: true, role });
  });
  app.post('/api/logout', async (request, response) => {
    const session = cluster ? await verifyClusterSession(request) : verifyLocalSession(request);
    if (session) {
      if (cluster) {
        await cluster.revokeSession(session.sid);
        await cluster.releasePresence(session.role, session.sid);
        await cluster.kick(session.role, session.sid);
        disconnectLocalPlayer(session.role, session.sid);
      } else {
        local!.store.revokeSession(session.sid);
        const current = local!.active.get(session.role);
        if (current?.session.sid === session.sid) current.socket.disconnect(true);
      }
    }
    response.setHeader('Set-Cookie', sessionCookie('', config.secureCookies, true));
    response.json({ ok: true });
  });
  app.get('/api/ice', async (request, response) => {
    const session = cluster ? await verifyClusterSession(request) : verifyLocalSession(request);
    if (!session) { response.status(401).json({ ok: false, error: 'Choose your character first.' }); return; }
    const stun = { urls: 'stun:stun.l.google.com:19302' };
    response.json({ iceServers: config.turn ? [stun, config.turn] : [stun] });
  });
  app.get('/api/newyear', async (request, response) => {
    const session = cluster ? await verifyClusterSession(request) : verifyLocalSession(request);
    if (!session) { response.status(401).json({ ok: false, error: 'Choose your character first.' }); return; }
    await fetchMissing(config.cloud, config.dataDir, 'newyear.json');
    try { response.json(await newyearContent(config.dataDir)); }
    catch { response.status(422).json({ ok: false, error: 'Please check newyear.json for 12 wishes, six garden notes and the gift and photo settings.' }); }
  });
  app.get('/api/newyear/goodnight', async (request, response) => {
    const session = cluster ? await verifyClusterSession(request) : verifyLocalSession(request);
    if (!session) { response.status(401).json({ ok: false, error: 'Choose your character first.' }); return; }
    await fetchMissing(config.cloud, config.dataDir, 'goodnight.json');
    try {
      const night = await goodnightNote(config.dataDir);
      // Without the song itself, the garden plays the YouTube one.
      if (night.music) await fetchMissing(config.cloud, config.dataDir, 'photos/' + night.music);
      if (!existsSync(resolve(config.dataDir, 'photos', night.music))) night.music = '';
      response.json(night);
    }
    catch { response.status(422).json({ ok: false, error: 'Please check goodnight.json for a list of notes and the song file name.' }); }
  });
  app.get(['/api/letter', '/api/newyear/letter'], async (request, response) => {
    const session = cluster ? await verifyClusterSession(request) : verifyLocalSession(request);
    if (!session) { response.status(401).json({ ok: false, error: 'Choose your character first.' }); return; }
    if (session.role !== 'Kunjii') { response.status(403).json({ ok: false, error: 'This letter is for Kunjii.' }); return; }
    if (request.path.toLowerCase().startsWith('/api/newyear/')) {
      await fetchMissing(config.cloud, config.dataDir, 'newyear-letter.json');
      try { response.json(await newyearLetter(config.dataDir)); }
      catch { response.status(422).json({ ok: false, error: 'Please check the format of newyear-letter.json.' }); }
      return;
    }
    const placeholder = { salutation: 'My Kunjii,', paragraphs: ['Some things deserve their own words.', 'Your personal letter will be waiting here.'], signature: 'With love, Aswin', ready: false };
    await fetchMissing(config.cloud, config.dataDir, 'letter.json');
    try {
      const raw = await readFile(resolve(config.dataDir, 'letter.json'), 'utf8');
      if (raw.length > 50000) { response.status(422).json({ ok: false, error: 'The letter is too long to open.' }); return; }
      const content = JSON.parse(raw) as Record<string, unknown>;
      if (typeof content.salutation !== 'string' || typeof content.signature !== 'string' || !Array.isArray(content.paragraphs) || !content.paragraphs.every(line => typeof line === 'string')) {
        response.status(422).json({ ok: false, error: 'The letter needs a salutation, paragraphs, and signature.' }); return;
      }
      response.json({ salutation: content.salutation, paragraphs: content.paragraphs, signature: content.signature, ready: content.ready === true });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') { response.json(placeholder); return; }
      response.status(422).json({ ok: false, error: 'The letter could not be opened. Please check its saved format.' });
    }
  });
  app.use('/api/photos', async (request, response, next) => {
    const session = cluster ? await verifyClusterSession(request) : verifyLocalSession(request);
    if (!session) { response.status(401).json({ ok: false, error: 'Choose your character to see this memory.' }); return; }
    response.setHeader('Content-Security-Policy', "default-src 'none'; media-src 'self'; img-src 'self'; sandbox");
    let name = '';
    try { name = decodeURIComponent(request.path.slice(1)); } catch { /* The static handler rejects it. */ }
    // The same plain filenames that newyear.json accepts.
    if (name && !/^[.]|[\\/:?\x00-\x1f]/.test(name)) await fetchMissing(config.cloud, config.dataDir, 'photos/' + name);
    next();
  }, express.static(resolve(config.dataDir, 'photos'), { cacheControl: false, dotfiles: 'deny', index: false, fallthrough: false, redirect: false }));

  const localPlayers = new Map<Role, ClusterPlayer>();
  const disconnectLocalPlayer = (role: Role, sid?: string, except?: string) => {
    const player = localPlayers.get(role);
    if (!player) return;
    if (sid && player.session.sid !== sid) return;
    if (except && player.conn === except) return;
    player.socket.disconnect(true);
  };
  const broadcastLocal = (mode: GardenMode) => io.to(mode).emit('world', local!.gardens[mode].world.snapshot());
  const handleClusterEvent = (event: ClusterEvent) => {
    if (event.type === 'world') { io.to(event.mode).emit('world', event.state); return; }
    if (event.type === 'chat') { io.to(event.mode).emit('chat', event.message); return; }
    if (event.type === 'props') { io.to(event.mode).emit('props', event.poses); return; }
    if (event.type === 'signal') {
      const target = localPlayers.get(event.to);
      if (target && target.mode === event.mode) target.socket.emit('signal', event.signal);
      return;
    }
    if (event.type === 'kick') disconnectLocalPlayer(event.role, event.sid, event.except);
  };
  if (cluster) {
    for (const mode of MODES) cluster.worlds[mode].onUpdate = snapshot => { io.to(mode).emit('world', snapshot); };
    cluster.subscribe(handleClusterEvent);
    // After a dropped Redis subscription, catch up from the shared world.
    cluster.onResync(async () => {
      for (const mode of MODES) {
        if (!io.sockets.adapter.rooms.has(mode)) continue;
        await cluster.worlds[mode].refresh(true);
        io.to(mode).emit('world', cluster.worlds[mode].snapshot());
      }
    });
  }

  io.use((socket, next) => {
    const attempt = async (): Promise<void> => {
      try {
        const session = cluster ? await verifyClusterSession(socket.request) : verifyLocalSession(socket.request);
        if (!session) { next(new Error('Choose your character to enter the garden.')); return; }
        const occupiedSid = cluster ? (await cluster.readPresence(session.role))?.sid : local!.active.get(session.role)?.session.sid;
        if (occupiedSid && occupiedSid !== session.sid) { next(new Error(`${session.role} is already here on another device.`)); return; }
        socket.data.session = session;
        next();
      } catch { next(new Error('The garden is temporarily unavailable. Please try again.')); }
    };
    void attempt();
  });

  const connectLocalSocket = (socket: Socket) => {
    const session = socket.data.session as Session;
    const mode: GardenMode = socket.handshake.auth?.mode === 'newyear' ? 'newyear' : 'anniversary';
    const { world, store } = local!.gardens[mode];
    const role = session.role;
    const current = local!.active.get(role);
    if (current && current.session.sid !== session.sid) { socket.emit('notice', `${role} is already here.`); socket.disconnect(true); return; }
    let history: ChatMessage[];
    try {
      history = store.history();
      world.connect(role);
    } catch {
      socket.emit('notice', 'Your saved garden is temporarily unavailable. Please reconnect in a moment.');
      socket.disconnect(true); return;
    }
    // Switching modes must take the player out of the previous garden.
    // Reconnecting to the same garden should preserve an ongoing interaction.
    if (current && current.mode !== mode) current.socket.disconnect(true);
    local!.active.set(role, { socket, session, mode });
    socket.join(mode);
    // Replace only the same signed-in session. A stale socket must never mark its replacement offline.
    if (current && current.mode === mode && current.socket.id !== socket.id) current.socket.disconnect(true);
    socket.emit('history', history);
    if (propPoses[mode].size) socket.emit('props', [...propPoses[mode].values()]);
    broadcastLocal(mode);
    const partner = () => {
      const peer = local!.active.get(partnerOf(role));
      return peer?.mode === mode ? peer.socket : undefined;
    };
    const withinLimit = createLimiter();
    const isCurrent = () => local!.active.get(role)?.socket.id === socket.id && session.exp > Date.now();
    const safely = (operation: () => ActionResult, ack?: unknown, immediate = false) => {
      if (!isCurrent()) { answer(ack, { ok: false, error: 'Please reconnect.' }); return; }
      try {
        const result = operation();
        answer(ack, result);
        if (result.ok && immediate) broadcastLocal(mode);
      } catch (error) {
        console.error('Garden operation could not be saved.', errorMessage(error));
        socket.emit('notice', 'Your garden could not be saved just now. Please reconnect before continuing.');
        answer(ack, { ok: false, error: 'Saving is temporarily unavailable. Please reconnect.' });
      }
    };
    socket.on('move', (input: unknown, ack?: unknown) => {
      if (!withinLimit('move', 45)) return;
      safely(() => world.move(role, input), ack);
    });
    socket.on('action', (input: unknown, ack?: unknown) => {
      if (!withinLimit('action', 12)) { answer(ack, { ok: false, error: 'Take a little moment before trying again.' }); return; }
      safely(() => world.action(role, input), ack, true);
    });
    socket.on('chat', (input: unknown, ack?: unknown) => {
      if (!isCurrent()) return;
      if (!withinLimit('chat', 6, 10000)) { answer(ack, { ok: false, error: 'Please wait a moment before sending another message.' }); return; }
      const cleaned = cleanChat(input);
      if ('error' in cleaned) { answer(ack, { ok: false, error: cleaned.error }); return; }
      try {
        const message: ChatMessage = { id: randomUUID(), from: role, text: cleaned.text, at: Date.now() };
        store.addChat(message); io.to(mode).emit('chat', message); answer(ack, { ok: true });
      } catch { answer(ack, { ok: false, error: 'Your message could not be saved. Please try again.' }); }
    });
    socket.on('signal', (input: unknown) => {
      if (!isCurrent() || !withinLimit('signal', 60)) return;
      const signal = cleanSignal(input);
      if (signal) partner()?.emit('signal', signal);
    });
    socket.on('props', (input: unknown) => {
      if (!isCurrent() || !withinLimit('props', 30)) return;
      const poses = parsePropPoses(input);
      if (!poses?.length) return;
      for (const pose of poses) propPoses[mode].set(pose.id, pose);
      partner()?.emit('props', poses);
    });
    socket.on('disconnect', () => {
      if (local!.active.get(role)?.socket.id !== socket.id) return;
      local!.active.delete(role);
      try { world.disconnect(role); }
      catch { io.to(mode).emit('notice', 'Your garden could not be saved just now. Please wait before continuing.'); }
      partner()?.emit('signal', { type: 'voice-off' });
      broadcastLocal(mode);
    });
  };

  const connectClusterSocket = async (socket: Socket) => {
    if (!cluster) return;
    const session = socket.data.session as Session;
    const mode: GardenMode = socket.handshake.auth?.mode === 'newyear' ? 'newyear' : 'anniversary';
    const role = session.role;
    const conn = `${cluster.instanceId}:${socket.id}`;
    const presence = cluster.presenceValue(session.sid, mode, conn);
    const world = cluster.worlds[mode];
    try {
      const claim = await cluster.claimPresence(role, session.sid, mode, conn);
      if (!claim.ok) { socket.emit('notice', `${role} is already here.`); socket.disconnect(true); return; }
    } catch (error) {
      console.error('Garden presence could not be claimed:', errorMessage(error));
      socket.emit('notice', 'Your saved garden is temporarily unavailable. Please reconnect in a moment.');
      socket.disconnect(true); return;
    }
    const previous = localPlayers.get(role);
    localPlayers.set(role, { socket, session, mode, conn, presence });
    try {
      socket.join(mode);
      // A reconnect for the same signed-in session replaces the older socket, here or elsewhere.
      if (previous && previous.conn !== conn) previous.socket.disconnect(true);
      await cluster.kick(role, session.sid, conn);
      await world.connect(role);
      const [history, poses] = await Promise.all([cluster.history(mode), cluster.props(mode)]);
      socket.emit('history', history);
      if (poses.length) socket.emit('props', poses);
      socket.emit('world', world.snapshot());
    } catch (error) {
      console.error('Garden connection could not be restored:', errorMessage(error));
      if (localPlayers.get(role)?.conn === conn) localPlayers.delete(role);
      await cluster.releasePresenceValue(role, presence).catch(() => {});
      socket.emit('notice', 'Your saved garden is temporarily unavailable. Please reconnect in a moment.');
      socket.disconnect(true); return;
    }
    const withinLimit = createLimiter();
    const isCurrent = () => localPlayers.get(role)?.conn === conn && session.exp > Date.now();
    let pendingMove: unknown = null;
    let moveTimer: NodeJS.Timeout | null = null;
    const flushMove = async (): Promise<void> => {
      if (moveTimer) { clearTimeout(moveTimer); moveTimer = null; }
      const input = pendingMove;
      pendingMove = null;
      if (input === null || !isCurrent()) return;
      try { await world.move(role, input); }
      catch (error) { console.error('Garden movement could not be saved:', errorMessage(error)); }
    };
    const queueMove = (input: unknown) => {
      pendingMove = input;
      const stopping = !!input && typeof input === 'object' && (input as { animation?: unknown }).animation === 'idle';
      if (stopping) { void flushMove(); return; }
      if (!moveTimer) moveTimer = setTimeout(() => { moveTimer = null; void flushMove(); }, MOVE_BATCH_MS);
    };
    const safely = async (operation: () => Promise<ActionResult>, ack?: unknown) => {
      if (!isCurrent()) { answer(ack, { ok: false, error: 'Please reconnect.' }); return; }
      try { answer(ack, await operation()); }
      catch (error) {
        console.error('Garden operation could not be saved.', errorMessage(error));
        socket.emit('notice', 'Your garden could not be saved just now. Please reconnect before continuing.');
        answer(ack, { ok: false, error: 'Saving is temporarily unavailable. Please reconnect.' });
      }
    };
    socket.on('move', (input: unknown, ack?: unknown) => {
      if (!withinLimit('move', 45)) return;
      // Test and script callers ask for a result; live browsers stream positions without one.
      if (typeof ack === 'function') { void safely(async () => { await flushMove(); return world.move(role, input); }, ack); return; }
      queueMove(input);
    });
    socket.on('action', (input: unknown, ack?: unknown) => {
      if (!withinLimit('action', 12)) { answer(ack, { ok: false, error: 'Take a little moment before trying again.' }); return; }
      void safely(async () => { await flushMove(); return world.action(role, input); }, ack);
    });
    socket.on('chat', (input: unknown, ack?: unknown) => {
      if (!isCurrent()) return;
      if (!withinLimit('chat', 6, 10000)) { answer(ack, { ok: false, error: 'Please wait a moment before sending another message.' }); return; }
      const cleaned = cleanChat(input);
      if ('error' in cleaned) { answer(ack, { ok: false, error: cleaned.error }); return; }
      const message: ChatMessage = { id: randomUUID(), from: role, text: cleaned.text, at: Date.now() };
      void cluster.addChat(mode, message).then(() => {
        io.to(mode).emit('chat', message);
        answer(ack, { ok: true });
      }).catch(() => { answer(ack, { ok: false, error: 'Your message could not be saved. Please try again.' }); });
    });
    socket.on('signal', (input: unknown) => {
      if (!isCurrent() || !withinLimit('signal', 60)) return;
      const signal = cleanSignal(input);
      if (!signal) return;
      const target = localPlayers.get(partnerOf(role));
      if (target && target.mode === mode) { target.socket.emit('signal', signal); return; }
      void cluster.publishSignal(mode, partnerOf(role), signal).catch(() => {});
    });
    socket.on('props', (input: unknown) => {
      if (!isCurrent() || !withinLimit('props', 30)) return;
      const poses = parsePropPoses(input);
      if (!poses?.length) return;
      const target = localPlayers.get(partnerOf(role));
      if (target && target.mode === mode) target.socket.emit('props', poses);
      void cluster.shareProps(mode, poses).catch(error => console.error('Garden props could not be shared:', errorMessage(error)));
    });
    socket.on('disconnect', () => {
      if (moveTimer) { clearTimeout(moveTimer); moveTimer = null; }
      pendingMove = null;
      if (localPlayers.get(role)?.conn === conn) localPlayers.delete(role);
      // Presence expires by itself after a short grace, so a brief reconnect keeps the garden whole.
    });
  };

  io.on('connection', socket => {
    if (cluster) { void connectClusterSocket(socket); return; }
    connectLocalSocket(socket);
  });

  const timers: NodeJS.Timeout[] = [];
  if (cluster) {
    let heartbeating = false;
    const heartbeatLoop = async () => {
      try {
        for (const [role, player] of [...localPlayers]) {
          if (player.session.exp <= Date.now()) {
            await cluster.revokeSession(player.session.sid).catch(() => {});
            await cluster.releasePresence(role, player.session.sid).catch(() => {});
            player.socket.disconnect(true);
            continue;
          }
          try {
            const kept = await cluster.refreshPresence(role, player.presence);
            if (kept) {
              // Heal a player whose online flag was cleared while they were briefly away from Redis.
              const world = cluster.worlds[player.mode];
              if (!world.state.players[role].online) await world.connect(role);
              continue;
            }
            const claim = await cluster.claimPresence(role, player.session.sid, player.mode, player.conn);
            if (!claim.ok) {
              player.socket.emit('notice', `${role} is already here on another device.`);
              player.socket.disconnect(true);
            }
          } catch (error) { console.error('Garden presence could not be refreshed:', errorMessage(error)); }
        }
      } finally { heartbeating = false; }
    };
    const heartbeat = setInterval(() => {
      if (heartbeating) return;
      heartbeating = true;
      void heartbeatLoop();
    }, PRESENCE_REFRESH_MS);
    let sweeping = false;
    const sweepLoop = async () => {
      for (const mode of MODES) {
        if (![...localPlayers.values()].some(player => player.mode === mode)) continue;
        const world = cluster.worlds[mode];
        for (const role of ROLES) {
          if (!world.state.players[role].online) continue;
          const held = await cluster.readPresence(role);
          if (held?.mode === mode) continue;
          const changed = await world.disconnect(role);
          if (!changed) continue;
          const signal = { type: 'voice-off' };
          const partner = localPlayers.get(partnerOf(role));
          if (partner && partner.mode === mode) partner.socket.emit('signal', signal);
          else await cluster.publishSignal(mode, partnerOf(role), signal).catch(() => {});
        }
      }
    };
    const sweep = setInterval(() => {
      if (sweeping) return;
      sweeping = true;
      void sweepLoop().catch(error => console.error('Garden presence sweep failed:', errorMessage(error))).finally(() => { sweeping = false; });
    }, PRESENCE_SWEEP_MS);
    const ticking = new Set<GardenMode>();
    const tickLoop = async () => {
      const now = Date.now();
      for (const mode of MODES) {
        if (ticking.has(mode)) continue;
        if (![...localPlayers.values()].some(player => player.mode === mode)) continue;
        const world = cluster.worlds[mode];
        if (!worldDue(world.state, now)) continue;
        ticking.add(mode);
        try { await world.tick(now); }
        catch (error) { console.error('Garden timer failed:', errorMessage(error)); }
        finally { ticking.delete(mode); }
      }
    };
    const ticker = setInterval(() => { void tickLoop(); }, TICK_INTERVAL_MS);
    timers.push(heartbeat, sweep, ticker);
  } else {
    const timer = setInterval(() => {
      try {
        for (const current of local!.active.values()) if (current.session.exp < Date.now()) current.socket.disconnect(true);
        for (const mode of MODES) {
          local!.gardens[mode].world.tick();
          if (io.sockets.adapter.rooms.has(mode)) broadcastLocal(mode);
        }
      } catch (error) { console.error('Garden autosave failed.', errorMessage(error)); }
    }, 50);
    timers.push(timer);
  }
  for (const timer of timers) timer.unref();

  app.use('/api', (_request, response) => response.status(404).json({ ok: false, error: 'Not found.' }));
  let vite: import('vite').ViteDevServer | undefined;
  if (config.dev) {
    const { createServer: createViteServer } = await import('vite');
    // The integration fixture loads real modules, but doesn't edit them. Avoid
    // leaving Windows file watchers open while the test runner shuts down.
    const testing = !!process.env.NODE_TEST_CONTEXT;
    vite = await createViteServer({
      server: {
        middlewareMode: true,
        watch: testing ? null : { ignored: ['**/.data/**', '**/.pnpm-store/**', '**/tmp/**'] },
        hmr: testing ? false : { server: http },
        fs: { strict: true, allow: [resolve('.')], deny: privateFilePatterns(config.dataDir) },
      },
      appType: 'spa',
      // A canceled dependency pre-bundle can keep vite.close() waiting forever.
      optimizeDeps: testing ? { noDiscovery: true, include: [] } : undefined,
    });
    app.use(vite.middlewares);
  } else {
    // Keep this path literal. Vercel reads it to decide which files to bundle.
    const webRoot = resolve('public');
    const indexFile = resolve(webRoot, 'index.html');
    // Vercel gives every deployed file the same date, so date and size based ETags
    // match across releases. A returning browser would keep an old page whose
    // scripts no longer exist and show a blank screen. Always send the page in full.
    const sendPage: express.RequestHandler = async (_request, response, next) => {
      // On Vercel the function bundle may not include index.html; there the
      // rewrite in vercel.json handles the SPA route instead.
      if (!existsSync(indexFile)) { next(); return; }
      // sendFile and send would add an ETag and could answer 304, so write it directly.
      const page = await readFile(indexFile);
      response.setHeader('Cache-Control', 'no-store');
      response.type('html').end(page);
    };
    app.get(['/', '/index.html'], sendPage);
    app.use(express.static(webRoot, {
      index: false,
      // Built file names contain a content hash, so they never change.
      setHeaders: (response, path) => { if (/[\\/]assets[\\/]/.test(path)) response.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); },
    }));
    // A missing script is a 404, never the page.
    app.use('/assets', (_request, response) => { response.status(404).end(); });
    app.get('/{*path}', sendPage);
  }
  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const status = error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' ? error.status : 500;
    response.status(status).json({ ok: false, error: status === 413 ? 'That request is too large.' : 'The garden could not complete that request.' });
  });
  let closed = false;
  return {
    app, http, io,
    // The single-instance world and store stay available for local callers and tests.
    // In shared mode, use the cluster worlds behind the same routes and sockets.
    world: (cluster ? cluster.worlds.anniversary : local!.world) as unknown as GardenWorld,
    store: (cluster ? null : local!.store) as unknown as WorldStore,
    newyearWorld: (cluster ? cluster.worlds.newyear : local!.newyearWorld) as unknown as GardenWorld,
    newyearStore: (cluster ? null : local!.newyearStore) as unknown as WorldStore,
    listen: () => listenForGarden(http, config),
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      for (const timer of timers) clearInterval(timer);
      await new Promise<void>(resolveClose => io.close(() => resolveClose()));
      await vite?.close();
      if (cluster) await cluster.close();
      else {
        local!.world.flush(); local!.store.close();
        local!.newyearWorld.flush(); local!.newyearStore.close();
      }
    },
  };
}
