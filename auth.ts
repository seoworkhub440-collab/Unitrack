import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { query } from './db.ts';
import type { UserRole, Department } from '../src/types.ts';

export const SESSION_COOKIE_NAME = 'unitrack_session';
export const SESSION_TTL_HOURS = 12;

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department: Department | null;
  isActive: boolean;
  createdAt: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      sessionTokenHash?: string;
    }
  }
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export function isHttpsRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return req.secure;
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const secure = isHttpsRequest(req) || process.env.NODE_ENV === 'production';
  const sameSite: 'none' | 'lax' = secure ? 'none' : 'lax';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_TTL_HOURS * 3600}`,
    `SameSite=${sameSite === 'none' ? 'None' : 'Lax'}`,
  ];
  if (secure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req) || process.env.NODE_ENV === 'production';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    `SameSite=${secure ? 'None' : 'Lax'}`,
  ];
  if (secure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function createSession(userId: string): Promise<string> {
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);

  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
    [tokenHash, userId, expiresAt.toISOString()]
  );

  // Opportunistic expired session cleanup
  query(`DELETE FROM sessions WHERE expires_at < NOW()`).catch(() => {});

  return rawToken;
}

/**
 * Verifies CSRF protection for cookie-authenticated mutating requests.
 * Requires Origin matching Host/X-Forwarded-Host OR custom X-Requested-With header.
 */
export function verifyCsrf(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  const requestedWith = req.headers['x-requested-with'];

  if (requestedWith === 'UniTrack') {
    next();
    return;
  }

  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host.split(',')[0].trim()) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }

  // Allow explicit configured origin
  const allowedOrigins = (process.env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (origin && allowedOrigins.includes(origin)) {
    next();
    return;
  }

  // Reject cross-origin mutating requests without custom header
  if (origin) {
    res.status(403).json({ error: 'Cross-origin request blocked by CSRF policy.' });
    return;
  }

  next();
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken || typeof rawToken !== 'string') {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const result = await query<{
      id: string;
      name: string;
      email: string;
      role: UserRole;
      department: Department | null;
      is_active: boolean;
      created_at: Date;
    }>(
      `SELECT u.id, u.name, u.email, u.role, u.department, u.is_active, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
      [tokenHash]
    );

    if (result.rows.length === 0) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
      return;
    }

    const row = result.rows[0];
    if (!row.is_active) {
      clearSessionCookie(req, res);
      res.status(403).json({ error: 'This account has been deactivated.' });
      return;
    }

    req.user = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      department: row.department,
      isActive: row.is_active,
      createdAt: row.created_at.toISOString(),
    };
    req.sessionTokenHash = tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges are required for this action.' });
    return;
  }
  next();
}

export async function getTeacherClassIds(teacherId: string): Promise<string[]> {
  const res = await query<{ class_id: string }>(
    `SELECT DISTINCT class_id FROM (
       SELECT class_id FROM subjects WHERE teacher_id = $1
       UNION
       SELECT class_id FROM lectures WHERE teacher_id = $1 AND is_active = TRUE
     ) c`,
    [teacherId]
  );
  return res.rows.map((r) => r.class_id);
}

export async function canUserAccessClass(user: AuthenticatedUser, classId: string): Promise<boolean> {
  if (user.role === 'admin') return true;
  const classIds = await getTeacherClassIds(user.id);
  return classIds.includes(classId);
}

/**
 * Serverless-safe persistent rate limiter using PostgreSQL.
 */
export async function checkRateLimit(
  key: string,
  maxAttempts: number,
  windowMinutes: number,
  blockMinutes: number
): Promise<{ allowed: boolean; retryAfterSeconds?: number }> {
  const now = new Date();
  const res = await query<{
    count: number;
    window_start: Date;
    blocked_until: Date | null;
  }>(`SELECT count, window_start, blocked_until FROM rate_limits WHERE key = $1`, [key]);

  if (res.rows.length === 0) {
    return { allowed: true };
  }

  const row = res.rows[0];
  if (row.blocked_until && row.blocked_until.getTime() > now.getTime()) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((row.blocked_until.getTime() - now.getTime()) / 1000),
    };
  }

  const windowAgeMs = now.getTime() - row.window_start.getTime();
  if (windowAgeMs > windowMinutes * 60 * 1000) {
    return { allowed: true };
  }

  if (row.count >= maxAttempts) {
    const blockedUntil = new Date(now.getTime() + blockMinutes * 60 * 1000);
    await query(
      `UPDATE rate_limits SET blocked_until = $2 WHERE key = $1`,
      [key, blockedUntil.toISOString()]
    );
    return { allowed: false, retryAfterSeconds: blockMinutes * 60 };
  }

  return { allowed: true };
}

export async function recordRateLimitHit(key: string, windowMinutes: number): Promise<void> {
  await query(
    `INSERT INTO rate_limits (key, count, window_start, blocked_until)
     VALUES ($1, 1, NOW(), NULL)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE
         WHEN rate_limits.window_start < NOW() - ($2::text || ' minutes')::INTERVAL THEN 1
         ELSE rate_limits.count + 1
       END,
       window_start = CASE
         WHEN rate_limits.window_start < NOW() - ($2::text || ' minutes')::INTERVAL THEN NOW()
         ELSE rate_limits.window_start
       END,
       blocked_until = CASE
         WHEN rate_limits.window_start < NOW() - ($2::text || ' minutes')::INTERVAL THEN NULL
         ELSE rate_limits.blocked_until
       END`,
    [key, String(windowMinutes)]
  );
}

export async function clearRateLimit(key: string): Promise<void> {
  await query(`DELETE FROM rate_limits WHERE key = $1`, [key]);
}
