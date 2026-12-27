import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { Role } from '../shared/types.js';

export const COOKIE_NAME = 'anniversary_session';
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
export interface Session { role: Role; sid: string; exp: number; }

export function isRole(value: unknown): value is Role {
  return value === 'Aswin' || value === 'Kunjii';
}

export function equalSecret(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

export function createSession(role: Role, previous?: Session | null): Session {
  return { role, sid: previous?.role === role ? previous.sid : randomBytes(24).toString('base64url'), exp: Date.now() + SESSION_MS };
}

export function encodeSession(session: Session, secret: string): string {
  const body = Buffer.from(JSON.stringify(session)).toString('base64url');
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function readSession(headers: IncomingHttpHeaders, secret: string): Session | null {
  const cookie = headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith(`${COOKIE_NAME}=`));
  const token = cookie?.slice(COOKIE_NAME.length + 1);
  if (!token || token.length > 1024) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  if (!equalSecret(signature, expected)) return null;
  try {
    const result = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Session;
    if (!isRole(result.role) || typeof result.sid !== 'string' || result.sid.length < 16 || !Number.isFinite(result.exp) || result.exp < Date.now()) return null;
    return result;
  } catch { return null; }
}

export function sessionCookie(value: string, secure: boolean, clear = false): string {
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : SESSION_MS / 1000}${secure ? '; Secure' : ''}`;
}
