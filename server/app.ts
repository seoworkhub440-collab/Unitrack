import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  query,
  withTransaction,
  ensureBootstrap,
  isDatabaseConfigured,
  DatabaseUnavailableError,
  resetBootstrapCache,
} from './db.ts';
import {
  requireAuth,
  requireAdmin,
  verifyCsrf,
  createSession,
  setSessionCookie,
  clearSessionCookie,
  getClientIp,
  getTeacherClassIds,
  canUserAccessClass,
  checkRateLimit,
  recordRateLimitHit,
  clearRateLimit,
} from './auth.ts';
import {
  getKarachiNow,
  evaluateLectureWindow,
  timeRangesOverlap,
  addDaysToDateStr,
} from './time.ts';
import {
  FACE_MATCH_THRESHOLD,
  isValidDescriptor,
  bestMatchDistance,
  normalizeName,
  normalizeRegNumber,
} from './face.ts';
import {
  logActivity,
  ensureLectureSession,
  finalizeClosedLectures,
  syncLowAttendanceNotifications,
  sanitizeCsvCell,
} from './services.ts';

const LIVENESS_CHALLENGES = ['blink', 'turn_left', 'turn_right'] as const;

const DepartmentSchema = z.enum(['Data Science', 'Artificial Intelligence']);
const TimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Use 24-hour HH:MM format.');
const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.');
const UuidSchema = z.string().uuid('Invalid identifier.');
const DescriptorSchema = z.array(z.number().finite().min(-5).max(5)).length(128);

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  // Security headers for API responses
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Ensure DB canonical classes & optional env-based first admin exist
  app.use('/api', async (_req, _res, next) => {
    if (isDatabaseConfigured()) {
      await ensureBootstrap();
    }
    next();
  });

  app.use('/api', verifyCsrf);

  // =========================================================================
  // HEALTH & PUBLIC CONFIG
  // =========================================================================

  app.get('/api/health', async (_req, res) => {
    const now = getKarachiNow();
    const dbConfigured = isDatabaseConfigured();
    let hasAdmin = false;
    let dbConnected = false;

    if (dbConfigured) {
      try {
        const result = await query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM users WHERE role = 'admin'`
        );
        hasAdmin = Number(result.rows[0]?.count ?? '0') > 0;
        dbConnected = true;
      } catch {
        dbConnected = false;
      }
    }

    const envAdminConfigured = Boolean(
      process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim()
    );

    res.json({
      status: dbConnected ? 'ready' : 'setup_required',
      databaseConfigured: dbConfigured,
      databaseConnected: dbConnected,
      hasAdmin,
      canClaimFirstAdmin: dbConnected && !hasAdmin && !envAdminConfigured,
      serverTimeKarachi: now.isoTimestamp,
      serverDateKarachi: now.dateStr,
      timezone: 'Asia/Karachi',
    });
  });

  app.get('/api/public/config', async (_req, res, next) => {
    try {
      const now = getKarachiNow();
      const contactEmail = process.env.CONTACT_EMAIL?.trim() || 'attendance@university.edu';

      let classes: Array<{ id: string; department: string; semester: number; code: string }> = [];
      if (isDatabaseConfigured()) {
        try {
          const result = await query<{ id: string; department: string; semester: number; code: string }>(
            `SELECT id, department, semester, code FROM classes ORDER BY department ASC, semester ASC`
          );
          classes = result.rows;
        } catch {
          classes = [];
        }
      }

      res.json({
        contactEmail,
        departments: ['Data Science', 'Artificial Intelligence'],
        semesters: [1, 2, 3, 4, 5, 6, 7, 8],
        classes,
        serverTimeKarachi: now.isoTimestamp,
        serverDateKarachi: now.dateStr,
        timezone: 'Asia/Karachi',
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/public/subjects', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          department: DepartmentSchema,
          semester: z.coerce.number().int().min(1).max(8),
        })
        .safeParse(req.query);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid class selection.' });
        return;
      }

      const result = await query<{ id: string; code: string; name: string }>(
        `SELECT sub.id, sub.code, sub.name
         FROM subjects sub
         JOIN classes c ON c.id = sub.class_id
         WHERE c.department = $1 AND c.semester = $2
         ORDER BY sub.code ASC`,
        [parsed.data.department, parsed.data.semester]
      );

      res.json({ subjects: result.rows });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // PUBLIC CONTACT MESSAGE (validates cleanly without inventing fake SMTP)
  // =========================================================================

  app.post('/api/public/contact', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(120),
          email: z.string().trim().email().max(180),
          department: z.string().trim().max(120).optional(),
          message: z.string().trim().min(10).max(2000),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please complete all required fields.' });
        return;
      }

      const ip = getClientIp(req);
      const rl = await checkRateLimit(`contact:${ip}`, 5, 15, 30);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Too many inquiries sent recently. Please try again later.' });
        return;
      }
      await recordRateLimitHit(`contact:${ip}`, 15);

      await logActivity({
        actorName: parsed.data.name,
        actorRole: 'public',
        action: 'contact_inquiry',
        entityType: 'contact',
        details: { email: parsed.data.email, department: parsed.data.department || null, message: parsed.data.message },
        ipAddress: ip,
      });

      res.status(201).json({ message: 'Your inquiry has been logged for the University Attendance Office.' });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // AUTHENTICATION & FIRST-ADMIN SETUP
  // =========================================================================

  app.post('/api/auth/setup', async (req, res, next) => {
    try {
      const envAdminConfigured = Boolean(
        process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim()
      );
      if (envAdminConfigured) {
        res.status(403).json({
          error: 'First administrator is managed through environment variables (ADMIN_EMAIL / ADMIN_PASSWORD).',
        });
        return;
      }

      const parsed = z
        .object({
          name: z.string().trim().min(2).max(120),
          email: z.string().trim().email().max(180),
          password: z
            .string()
            .min(10, 'Password must be at least 10 characters.')
            .max(128),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup data.' });
        return;
      }

      const createdUser = await withTransaction(async (client) => {
        await client.query(`LOCK TABLE users IN EXCLUSIVE MODE`);
        const existing = await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM users WHERE role = 'admin'`
        );
        if (Number(existing.rows[0]?.count ?? '0') > 0) {
          return null;
        }
        const passwordHash = await bcrypt.hash(parsed.data.password, 12);
        const inserted = await client.query<{
          id: string;
          name: string;
          email: string;
          role: 'admin';
          department: null;
          is_active: boolean;
          created_at: Date;
        }>(
          `INSERT INTO users (name, email, password_hash, role, department, is_active)
           VALUES ($1, $2, $3, 'admin', NULL, TRUE)
           RETURNING id, name, email, role, department, is_active, created_at`,
          [parsed.data.name, parsed.data.email.toLowerCase(), passwordHash]
        );
        return inserted.rows[0];
      });

      if (!createdUser) {
        res.status(409).json({ error: 'An administrator account already exists. Please sign in.' });
        return;
      }

      resetBootstrapCache();
      const rawToken = await createSession(createdUser.id);
      setSessionCookie(req, res, rawToken);

      await logActivity({
        userId: createdUser.id,
        actorName: createdUser.name,
        actorRole: 'admin',
        action: 'first_admin_setup',
        entityType: 'user',
        entityId: createdUser.id,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        user: {
          id: createdUser.id,
          name: createdUser.name,
          email: createdUser.email,
          role: createdUser.role,
          department: createdUser.department,
          isActive: createdUser.is_active,
          createdAt: createdUser.created_at.toISOString(),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          email: z.string().trim().email('Enter a valid email address.'),
          password: z.string().min(1, 'Enter your password.'),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials format.' });
        return;
      }

      const email = parsed.data.email.toLowerCase();
      const ip = getClientIp(req);
      const ipKey = `login_ip:${ip}`;
      const ipLimit = await checkRateLimit(ipKey, 15, 15, 15);
      if (!ipLimit.allowed) {
        res.status(429).json({
          error: `Too many failed attempts from this network. Try again in ${Math.ceil((ipLimit.retryAfterSeconds ?? 60) / 60)} minute(s).`,
        });
        return;
      }

      const userRes = await query<{
        id: string;
        name: string;
        email: string;
        password_hash: string;
        role: 'admin' | 'teacher';
        department: 'Data Science' | 'Artificial Intelligence' | null;
        failed_login_attempts: number;
        locked_until: Date | null;
        is_active: boolean;
        created_at: Date;
      }>(
        `SELECT id, name, email, password_hash, role, department, failed_login_attempts, locked_until, is_active, created_at
         FROM users WHERE email = $1`,
        [email]
      );

      if (userRes.rows.length === 0) {
        await recordRateLimitHit(ipKey, 15);
        await logActivity({
          actorName: email,
          actorRole: 'unknown',
          action: 'login_failed',
          entityType: 'auth',
          details: { reason: 'account_not_found' },
          ipAddress: ip,
        });
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const user = userRes.rows[0];
      if (!user.is_active) {
        res.status(403).json({ error: 'This account has been deactivated. Contact the administrator.' });
        return;
      }

      if (user.locked_until && user.locked_until.getTime() > Date.now()) {
        const minsLeft = Math.ceil((user.locked_until.getTime() - Date.now()) / 60_000);
        res.status(429).json({
          error: `Account temporarily locked after repeated failed attempts. Try again in ${minsLeft} minute(s).`,
        });
        return;
      }

      const valid = await bcrypt.compare(parsed.data.password, user.password_hash);
      if (!valid) {
        const nextAttempts = user.failed_login_attempts + 1;
        const lockUntil = nextAttempts >= 5 ? new Date(Date.now() + 15 * 60_000) : null;
        await query(
          `UPDATE users SET failed_login_attempts = $2, locked_until = $3, updated_at = NOW() WHERE id = $1`,
          [user.id, lockUntil ? 0 : nextAttempts, lockUntil ? lockUntil.toISOString() : null]
        );
        await recordRateLimitHit(ipKey, 15);
        await logActivity({
          userId: user.id,
          actorName: user.name,
          actorRole: user.role,
          action: 'login_failed',
          entityType: 'auth',
          details: { attempts: nextAttempts, locked: Boolean(lockUntil) },
          ipAddress: ip,
        });
        if (lockUntil) {
          res.status(429).json({ error: 'Account locked for 15 minutes after 5 failed login attempts.' });
          return;
        }
        res.status(401).json({
          error: `Invalid email or password. ${Math.max(0, 5 - nextAttempts)} attempt(s) remaining before lockout.`,
        });
        return;
      }

      await query(
        `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE id = $1`,
        [user.id]
      );
      await clearRateLimit(ipKey);

      const rawToken = await createSession(user.id);
      setSessionCookie(req, res, rawToken);

      await logActivity({
        userId: user.id,
        actorName: user.name,
        actorRole: user.role,
        action: 'login_success',
        entityType: 'auth',
        ipAddress: ip,
      });

      res.json({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          department: user.department,
          isActive: user.is_active,
          createdAt: user.created_at.toISOString(),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', async (req, res, next) => {
    try {
      const rawToken = req.cookies?.['unitrack_session'];
      if (rawToken && typeof rawToken === 'string') {
        const { hashToken } = await import('./auth.ts');
        const tokenHash = hashToken(rawToken);
        const sessionRes = await query<{ user_id: string; name: string; role: string }>(
          `SELECT s.user_id, u.name, u.role
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = $1`,
          [tokenHash]
        );
        await query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
        if (sessionRes.rows[0]) {
          await logActivity({
            userId: sessionRes.rows[0].user_id,
            actorName: sessionRes.rows[0].name,
            actorRole: sessionRes.rows[0].role,
            action: 'logout',
            entityType: 'auth',
            ipAddress: getClientIp(req),
          });
        }
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const now = getKarachiNow();
    res.json({ user: req.user, serverTimeKarachi: now.isoTimestamp, serverDateKarachi: now.dateStr });
  });

  app.post('/api/auth/change-password', requireAuth, async (req, res, next) => {
    try {
      const parsed = z
        .object({
          currentPassword: z.string().min(1),
          newPassword: z.string().min(10, 'New password must be at least 10 characters.').max(128),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password input.' });
        return;
      }

      const userRes = await query<{ password_hash: string }>(
        `SELECT password_hash FROM users WHERE id = $1`,
        [req.user!.id]
      );
      const match = await bcrypt.compare(parsed.data.currentPassword, userRes.rows[0].password_hash);
      if (!match) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }

      const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
      await query(`UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1`, [
        req.user!.id,
        newHash,
      ]);
      // Revoke all other sessions for this user
      await query(`DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, [
        req.user!.id,
        req.sessionTokenHash ?? '',
      ]);

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'password_changed',
        entityType: 'user',
        entityId: req.user!.id,
        ipAddress: getClientIp(req),
      });

      res.json({ message: 'Password updated successfully.' });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // PUBLIC ATTENDANCE (No student login; strict server-side face + liveness)
  // =========================================================================

  // Helper: pick best matching active lecture for (department, semester, subjectCode, subjectName)
  async function findBestLectureForPublicAttendance(params: {
    department: string;
    semester: number;
    subjectCode: string;
    subjectName: string;
    now: ReturnType<typeof getKarachiNow>;
  }) {
    const lecturesRes = await query<{
      lecture_id: string;
      class_id: string;
      subject_id: string;
      subject_code: string;
      subject_name: string;
      department: string;
      semester: number;
      days_of_week: number[];
      start_time: string;
      end_time: string;
      early_checkin_minutes: number;
      grace_minutes: number;
      room: string | null;
    }>(
      `SELECT
         l.id AS lecture_id,
         l.class_id,
         l.subject_id,
         sub.code AS subject_code,
         sub.name AS subject_name,
         c.department,
         c.semester,
         l.days_of_week,
         l.start_time::text,
         l.end_time::text,
         l.early_checkin_minutes,
         l.grace_minutes,
         l.room
       FROM lectures l
       JOIN classes c ON c.id = l.class_id
       JOIN subjects sub ON sub.id = l.subject_id
       WHERE c.department = $1
         AND c.semester = $2
         AND UPPER(sub.code) = $3
         AND LOWER(REGEXP_REPLACE(TRIM(sub.name), '\\s+', ' ', 'g')) = $4
         AND l.is_active = TRUE`,
      [params.department, params.semester, params.subjectCode, params.subjectName]
    );

    if (lecturesRes.rows.length === 0) return null;

    const priority: Record<string, number> = {
      present: 0,
      late: 1,
      not_open: 2,
      closed: 3,
      not_scheduled: 4,
    };

    const evaluated = lecturesRes.rows.map((row) => ({
      row,
      evaluation: evaluateLectureWindow({
        daysOfWeek: row.days_of_week,
        startTime: row.start_time,
        endTime: row.end_time,
        earlyCheckinMinutes: row.early_checkin_minutes,
        graceMinutes: row.grace_minutes,
        now: params.now,
      }),
    }));

    evaluated.sort((a, b) => (priority[a.evaluation.status] ?? 9) - (priority[b.evaluation.status] ?? 9));
    return evaluated[0];
  }

  app.post('/api/public/attendance/session', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          department: DepartmentSchema,
          semester: z.coerce.number().int().min(1).max(8),
          subjectName: z.string().trim().min(2).max(160),
          subjectCode: z.string().trim().min(2).max(24),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid lecture details.' });
        return;
      }

      const ip = getClientIp(req);
      const rlKey = `att_session:${ip}`;
      const rl = await checkRateLimit(rlKey, 30, 10, 10);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Too many lecture lookup attempts. Please wait a few minutes.' });
        return;
      }

      await finalizeClosedLectures();

      const now = getKarachiNow();
      const subjectCode = parsed.data.subjectCode.toUpperCase();
      const subjectName = normalizeName(parsed.data.subjectName);

      const match = await findBestLectureForPublicAttendance({
        department: parsed.data.department,
        semester: parsed.data.semester,
        subjectCode,
        subjectName,
        now,
      });

      if (!match) {
        await recordRateLimitHit(rlKey, 10);
        res.status(404).json({
          error: 'No active lecture matches this department, semester, subject code, and subject name.',
        });
        return;
      }

      const { row, evaluation } = match;
      const challenge = LIVENESS_CHALLENGES[Math.floor(Math.random() * LIVENESS_CHALLENGES.length)];

      res.json({
        valid: true,
        subjectCode: row.subject_code,
        subjectName: row.subject_name,
        department: row.department,
        semester: row.semester,
        room: row.room,
        startTime: row.start_time,
        endTime: row.end_time,
        earlyCheckinMinutes: row.early_checkin_minutes,
        graceMinutes: row.grace_minutes,
        windowStatus: evaluation.status,
        serverTimeKarachi: now.isoTimestamp,
        challenge,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/public/attendance/mark', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(120),
          registrationNumber: z.string().trim().min(2).max(60),
          department: DepartmentSchema,
          semester: z.coerce.number().int().min(1).max(8),
          subjectName: z.string().trim().min(2).max(160),
          subjectCode: z.string().trim().min(2).max(24),
          liveDescriptor: DescriptorSchema,
          livenessChallenge: z.enum(LIVENESS_CHALLENGES),
          livenessVerified: z.literal(true, { error: 'Live liveness verification must be completed.' }),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Incomplete attendance submission.' });
        return;
      }

      if (!isValidDescriptor(parsed.data.liveDescriptor)) {
        res.status(400).json({ error: 'Invalid facial descriptor payload.' });
        return;
      }

      await finalizeClosedLectures();
      const now = getKarachiNow();
      const regNumber = normalizeRegNumber(parsed.data.registrationNumber);
      const subjectCode = parsed.data.subjectCode.toUpperCase();
      const subjectName = normalizeName(parsed.data.subjectName);

      const match = await findBestLectureForPublicAttendance({
        department: parsed.data.department,
        semester: parsed.data.semester,
        subjectCode,
        subjectName,
        now,
      });

      if (!match) {
        res.status(404).json({
          error: 'No active lecture matches this department, semester, subject code, and subject name.',
        });
        return;
      }

      const { row: lecture, evaluation } = match;

      if (evaluation.status === 'not_open') {
        res.status(403).json({ error: 'Attendance is not open yet for this lecture.' });
        return;
      }
      if (evaluation.status === 'closed' || evaluation.status === 'not_scheduled') {
        res.status(403).json({ error: 'Attendance for this lecture is currently closed.' });
        return;
      }

      const activeSession = await ensureLectureSession(lecture.lecture_id, now.dateStr, false);
      const session = {
        session_id: activeSession.id,
        lecture_id: lecture.lecture_id,
        class_id: lecture.class_id,
        subject_id: lecture.subject_id,
      };

      const studentRes = await query<{
        id: string;
        name: string;
        registration_number: string;
        face_descriptors: unknown;
      }>(
        `SELECT id, name, registration_number, face_descriptors
         FROM students
         WHERE class_id = $1 AND UPPER(registration_number) = $2`,
        [session.class_id, regNumber]
      );

      if (studentRes.rows.length === 0) {
        res.status(404).json({ error: 'No enrolled student matched that registration number in this class.' });
        return;
      }

      const student = studentRes.rows[0];
      if (normalizeName(student.name) !== normalizeName(parsed.data.name)) {
        res.status(403).json({ error: 'Entered name does not match the enrolled record for this registration number.' });
        return;
      }

      // Check existing mark first
      const existingMark = await query<{ status: string }>(
        `SELECT status FROM attendance_records
         WHERE lecture_id = $1 AND student_id = $2 AND attendance_date = $3::date`,
        [session.lecture_id, student.id, now.dateStr]
      );
      if (existingMark.rows.length > 0) {
        res.status(409).json({ error: 'Attendance has already been recorded for this lecture today.' });
        return;
      }

      // Strict biometric descriptor verification on server
      const distance = bestMatchDistance(parsed.data.liveDescriptor, student.face_descriptors);
      if (distance > FACE_MATCH_THRESHOLD) {
        await logActivity({
          actorName: student.name,
          actorRole: 'student',
          action: 'face_verification_failed',
          entityType: 'attendance',
          entityId: session.lecture_id,
          details: { registrationNumber: student.registration_number, distance: Number(distance.toFixed(4)) },
          ipAddress: getClientIp(req),
        });
        res.status(403).json({
          error: 'Live face did not match the enrolled biometric template. Ensure good lighting and face the camera directly.',
        });
        return;
      }

      const status = evaluation.status === 'present' ? 'Present' : 'Late';

      await query(
        `INSERT INTO attendance_records
           (class_id, subject_id, lecture_id, session_id, student_id, attendance_date, status, method, liveness_verified, liveness_challenge, match_distance)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7, 'face', TRUE, $8, $9)`,
        [
          session.class_id,
          session.subject_id,
          session.lecture_id,
          session.session_id,
          student.id,
          now.dateStr,
          status,
          parsed.data.livenessChallenge,
          Number(distance.toFixed(4)),
        ]
      );

      await syncLowAttendanceNotifications([student.id]);

      res.status(201).json({
        recorded: true,
        status,
        serverTimeKarachi: now.isoTimestamp,
        message: `Attendance recorded as ${status}.`,
      });
    } catch (err) {
      next(err);
    }
  });

  // Multi-face classroom verification endpoint (matches multiple live faces strictly server-side; never exposes student list)
  app.post('/api/public/attendance/multi-mark', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          department: DepartmentSchema,
          semester: z.coerce.number().int().min(1).max(8),
          subjectName: z.string().trim().min(2).max(160),
          subjectCode: z.string().trim().min(2).max(24),
          faces: z
            .array(
              z.object({
                tempId: z.string().min(1).max(64),
                descriptor: DescriptorSchema,
                livenessChallenge: z.enum(LIVENESS_CHALLENGES),
                livenessPassed: z.boolean(),
              })
            )
            .min(1)
            .max(20),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid multi-face submission.' });
        return;
      }

      await finalizeClosedLectures();
      const now = getKarachiNow();
      const subjectCode = parsed.data.subjectCode.toUpperCase();
      const subjectName = normalizeName(parsed.data.subjectName);

      const match = await findBestLectureForPublicAttendance({
        department: parsed.data.department,
        semester: parsed.data.semester,
        subjectCode,
        subjectName,
        now,
      });

      if (!match) {
        res.status(404).json({
          error: 'No active lecture matches this department, semester, subject code, and subject name.',
        });
        return;
      }

      const { row: lecture, evaluation } = match;

      if (evaluation.status === 'not_open') {
        res.status(403).json({ error: 'Attendance is not open yet for this lecture.' });
        return;
      }
      if (evaluation.status === 'closed' || evaluation.status === 'not_scheduled') {
        res.status(403).json({ error: 'Attendance for this lecture is currently closed.' });
        return;
      }

      const activeSession = await ensureLectureSession(lecture.lecture_id, now.dateStr, false);
      const session = {
        session_id: activeSession.id,
        lecture_id: lecture.lecture_id,
        class_id: lecture.class_id,
        subject_id: lecture.subject_id,
      };

      const studentsRes = await query<{
        id: string;
        registration_number: string;
        face_descriptors: unknown;
      }>(
        `SELECT id, registration_number, face_descriptors FROM students WHERE class_id = $1`,
        [session.class_id]
      );

      const results: Array<{
        tempId: string;
        matched: boolean;
        status: 'Present' | 'Late' | 'Already Marked' | 'Needs Liveness' | 'Unknown';
        maskedReg?: string;
      }> = [];

      const markedStatus = evaluation.status === 'present' ? 'Present' : 'Late';
      const newlyMarkedStudentIds: string[] = [];

      for (const face of parsed.data.faces) {
        let bestStudent: { id: string; registration_number: string } | null = null;
        let bestDist = FACE_MATCH_THRESHOLD;

        for (const student of studentsRes.rows) {
          const dist = bestMatchDistance(face.descriptor, student.face_descriptors);
          if (dist <= bestDist) {
            bestDist = dist;
            bestStudent = student;
          }
        }

        if (!bestStudent) {
          results.push({ tempId: face.tempId, matched: false, status: 'Unknown' });
          continue;
        }

        // Mask registration number on public multi-face display to preserve privacy
        const reg = bestStudent.registration_number;
        const maskedReg = reg.length > 4 ? `••••${reg.slice(-4)}` : '••••';

        const existing = await query<{ status: string }>(
          `SELECT status FROM attendance_records
           WHERE lecture_id = $1 AND student_id = $2 AND attendance_date = $3::date`,
          [session.lecture_id, bestStudent.id, now.dateStr]
        );

        if (existing.rows.length > 0) {
          results.push({ tempId: face.tempId, matched: true, status: 'Already Marked', maskedReg });
          continue;
        }

        if (!face.livenessPassed) {
          results.push({ tempId: face.tempId, matched: true, status: 'Needs Liveness', maskedReg });
          continue;
        }

        await query(
          `INSERT INTO attendance_records
             (class_id, subject_id, lecture_id, session_id, student_id, attendance_date, status, method, liveness_verified, liveness_challenge, match_distance)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7, 'face', TRUE, $8, $9)
           ON CONFLICT (lecture_id, student_id, attendance_date) DO NOTHING`,
          [
            session.class_id,
            session.subject_id,
            session.lecture_id,
            session.session_id,
            bestStudent.id,
            now.dateStr,
            markedStatus,
            face.livenessChallenge,
            Number(bestDist.toFixed(4)),
          ]
        );
        newlyMarkedStudentIds.push(bestStudent.id);
        results.push({ tempId: face.tempId, matched: true, status: markedStatus, maskedReg });
      }

      if (newlyMarkedStudentIds.length > 0) {
        await syncLowAttendanceNotifications(newlyMarkedStudentIds);
      }

      res.json({ results, serverTimeKarachi: now.isoTimestamp, windowStatus: evaluation.status });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // PUBLIC LEAVE SUBMISSION (requires live face + liveness verification)
  // =========================================================================

  app.post('/api/public/leave/submit', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(120),
          registrationNumber: z.string().trim().min(2).max(60),
          department: DepartmentSchema,
          semester: z.coerce.number().int().min(1).max(8),
          startDate: DateSchema,
          endDate: DateSchema,
          reason: z.string().trim().min(8, 'Please provide a clear reason (at least 8 characters).').max(1000),
          liveDescriptor: DescriptorSchema,
          livenessChallenge: z.enum(LIVENESS_CHALLENGES),
          livenessVerified: z.literal(true),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid leave request.' });
        return;
      }

      if (parsed.data.endDate < parsed.data.startDate) {
        res.status(400).json({ error: 'End date cannot be earlier than start date.' });
        return;
      }

      const regNumber = normalizeRegNumber(parsed.data.registrationNumber);

      const studentRes = await query<{
        id: string;
        class_id: string;
        class_code: string;
        name: string;
        registration_number: string;
        face_descriptors: unknown;
      }>(
        `SELECT s.id, s.class_id, c.code AS class_code, s.name, s.registration_number, s.face_descriptors
         FROM students s
         JOIN classes c ON c.id = s.class_id
         WHERE c.department = $1 AND c.semester = $2 AND UPPER(s.registration_number) = $3`,
        [parsed.data.department, parsed.data.semester, regNumber]
      );

      if (studentRes.rows.length === 0) {
        res.status(404).json({ error: 'No enrolled student matched that registration number in the selected class.' });
        return;
      }

      const student = studentRes.rows[0];
      if (normalizeName(student.name) !== normalizeName(parsed.data.name)) {
        res.status(403).json({ error: 'Entered name does not match the enrolled student record.' });
        return;
      }

      const distance = bestMatchDistance(parsed.data.liveDescriptor, student.face_descriptors);
      if (distance > FACE_MATCH_THRESHOLD) {
        res.status(403).json({ error: 'Live face verification failed. Leave request was not submitted.' });
        return;
      }

      const inserted = await query<{ id: string }>(
        `INSERT INTO leave_requests
           (student_id, class_id, start_date, end_date, reason, status, face_verified, liveness_challenge, match_distance)
         VALUES ($1, $2, $3::date, $4::date, $5, 'Pending', TRUE, $6, $7)
         RETURNING id`,
        [
          student.id,
          student.class_id,
          parsed.data.startDate,
          parsed.data.endDate,
          parsed.data.reason,
          parsed.data.livenessChallenge,
          Number(distance.toFixed(4)),
        ]
      );

      await query(
        `INSERT INTO notifications (type, title, message, class_id, student_id, related_id, target_role)
         VALUES ('leave_request', $1, $2, $3, $4, $5, 'all')`,
        [
          `New Leave Request: ${student.name}`,
          `${student.name} (${student.registration_number}, ${student.class_code}) requested leave from ${parsed.data.startDate} to ${parsed.data.endDate}.`,
          student.class_id,
          student.id,
          inserted.rows[0].id,
        ]
      );

      await logActivity({
        actorName: student.name,
        actorRole: 'student',
        action: 'leave_request_submitted',
        entityType: 'leave_request',
        entityId: inserted.rows[0].id,
        details: { startDate: parsed.data.startDate, endDate: parsed.data.endDate },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        submitted: true,
        message: 'Leave request submitted for review by your department teacher or administrator.',
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // PROTECTED: DASHBOARD & CLASSES
  // =========================================================================

  app.get('/api/dashboard', requireAuth, async (req, res, next) => {
    try {
      await finalizeClosedLectures();
      const now = getKarachiNow();
      const isAdmin = req.user!.role === 'admin';
      const teacherClassIds = isAdmin ? [] : await getTeacherClassIds(req.user!.id);

      if (!isAdmin && teacherClassIds.length === 0) {
        res.json({
          serverTimeKarachi: now.isoTimestamp,
          serverDateKarachi: now.dateStr,
          totals: {
            students: 0,
            teachers: 0,
            subjects: 0,
            classes: 0,
            todayLectures: 0,
            pendingLeaves: 0,
            unreadNotifications: 0,
            lowAttendanceStudents: 0,
            presentToday: 0,
            lateToday: 0,
            absentToday: 0,
            leaveToday: 0,
          },
          classBreakdown: [],
          todayLectures: [],
        });
        return;
      }

      const classFilterParams = isAdmin ? [] : [teacherClassIds];
      const classWhere = isAdmin ? '' : `WHERE c.id = ANY($1::uuid[])`;
      const studentWhere = isAdmin ? '' : `WHERE class_id = ANY($1::uuid[])`;
      const subjectWhere = isAdmin ? '' : `WHERE teacher_id = $1`;
      const subjectParams = isAdmin ? [] : [req.user!.id];

      const [
        studentsRes,
        teachersRes,
        subjectsRes,
        classesRes,
        pendingLeavesRes,
        unreadNotifRes,
        todayStatsRes,
        breakdownRes,
        todayLecturesRes,
        lowAttRes,
      ] = await Promise.all([
        query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM students ${studentWhere}`, classFilterParams),
        query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users WHERE role = 'teacher' AND is_active = TRUE`),
        query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM subjects ${subjectWhere}`, subjectParams),
        query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM classes c ${classWhere}`, classFilterParams),
        query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM leave_requests WHERE status = 'Pending' ${
            isAdmin ? '' : 'AND class_id = ANY($1::uuid[])'
          }`,
          classFilterParams
        ),
        query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM notifications WHERE is_read = FALSE ${
            isAdmin ? '' : 'AND (class_id IS NULL OR class_id = ANY($1::uuid[]))'
          }`,
          classFilterParams
        ),
        query<{ status: string; count: string }>(
          `SELECT status, COUNT(*)::text AS count FROM attendance_records
           WHERE attendance_date = $${classFilterParams.length + 1}::date
           ${isAdmin ? '' : 'AND class_id = ANY($1::uuid[])'}
           GROUP BY status`,
          [...classFilterParams, now.dateStr]
        ),
        query<{
          class_id: string;
          class_code: string;
          department: 'Data Science' | 'Artificial Intelligence';
          semester: number;
          student_count: string;
          present_count: string;
          late_count: string;
          absent_count: string;
          leave_count: string;
        }>(
          `SELECT
             c.id AS class_id,
             c.code AS class_code,
             c.department,
             c.semester,
             COUNT(DISTINCT s.id)::text AS student_count,
             COUNT(ar.id) FILTER (WHERE ar.status = 'Present')::text AS present_count,
             COUNT(ar.id) FILTER (WHERE ar.status = 'Late')::text AS late_count,
             COUNT(ar.id) FILTER (WHERE ar.status = 'Absent')::text AS absent_count,
             COUNT(ar.id) FILTER (WHERE ar.status = 'Leave')::text AS leave_count
           FROM classes c
           LEFT JOIN students s ON s.class_id = c.id
           LEFT JOIN attendance_records ar ON ar.class_id = c.id
           ${classWhere}
           GROUP BY c.id, c.code, c.department, c.semester
           ORDER BY c.department ASC, c.semester ASC`,
          classFilterParams
        ),
        query<{
          id: string;
          class_id: string;
          department: 'Data Science' | 'Artificial Intelligence';
          semester: number;
          class_code: string;
          subject_id: string;
          subject_code: string;
          subject_name: string;
          teacher_id: string;
          teacher_name: string;
          days_of_week: number[];
          start_time: string;
          end_time: string;
          early_checkin_minutes: number;
          grace_minutes: number;
          room: string | null;
          is_active: boolean;
          session_id: string | null;
          class_code_today: string | null;
          code_active: boolean | null;
          finalized_at: Date | null;
          marked_count: string;
          enrolled_count: string;
        }>(
          `SELECT
             l.id, l.class_id, c.department, c.semester, c.code AS class_code,
             l.subject_id, sub.code AS subject_code, sub.name AS subject_name,
             l.teacher_id, u.name AS teacher_name,
             l.days_of_week, l.start_time::text, l.end_time::text,
             l.early_checkin_minutes, l.grace_minutes, l.room, l.is_active,
             ls.id AS session_id, ls.class_code AS class_code_today,
             ls.code_active, ls.finalized_at,
             (SELECT COUNT(*)::text FROM attendance_records ar WHERE ar.lecture_id = l.id AND ar.attendance_date = $2::date) AS marked_count,
             (SELECT COUNT(*)::text FROM students st WHERE st.class_id = l.class_id) AS enrolled_count
           FROM lectures l
           JOIN classes c ON c.id = l.class_id
           JOIN subjects sub ON sub.id = l.subject_id
           JOIN users u ON u.id = l.teacher_id
           LEFT JOIN lecture_sessions ls ON ls.lecture_id = l.id AND ls.session_date = $2::date
           WHERE l.is_active = TRUE
             AND $1 = ANY(l.days_of_week)
             ${isAdmin ? '' : 'AND l.teacher_id = $3'}
           ORDER BY l.start_time ASC`,
          isAdmin ? [now.dayOfWeek, now.dateStr] : [now.dayOfWeek, now.dateStr, req.user!.id]
        ),
        query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM (
             SELECT s.id
             FROM students s
             JOIN attendance_records ar ON ar.student_id = s.id
             ${isAdmin ? '' : 'WHERE s.class_id = ANY($1::uuid[])'}
             GROUP BY s.id
             HAVING COUNT(*) FILTER (WHERE ar.status IN ('Present','Late','Absent')) > 0
                AND (COUNT(*) FILTER (WHERE ar.status IN ('Present','Late'))::float /
                     COUNT(*) FILTER (WHERE ar.status IN ('Present','Late','Absent'))::float) * 100 < 75
           ) low`,
          classFilterParams
        ),
      ]);

      const todayMap: Record<string, number> = { Present: 0, Late: 0, Absent: 0, Leave: 0 };
      for (const r of todayStatsRes.rows) {
        todayMap[r.status] = Number(r.count);
      }

      res.json({
        serverTimeKarachi: now.isoTimestamp,
        serverDateKarachi: now.dateStr,
        totals: {
          students: Number(studentsRes.rows[0]?.count ?? 0),
          teachers: Number(teachersRes.rows[0]?.count ?? 0),
          subjects: Number(subjectsRes.rows[0]?.count ?? 0),
          classes: Number(classesRes.rows[0]?.count ?? 0),
          todayLectures: todayLecturesRes.rows.length,
          pendingLeaves: Number(pendingLeavesRes.rows[0]?.count ?? 0),
          unreadNotifications: Number(unreadNotifRes.rows[0]?.count ?? 0),
          lowAttendanceStudents: Number(lowAttRes.rows[0]?.count ?? 0),
          presentToday: todayMap.Present,
          lateToday: todayMap.Late,
          absentToday: todayMap.Absent,
          leaveToday: todayMap.Leave,
        },
        classBreakdown: breakdownRes.rows.map((r) => {
          const present = Number(r.present_count);
          const late = Number(r.late_count);
          const absent = Number(r.absent_count);
          const leave = Number(r.leave_count);
          const denom = present + late + absent;
          return {
            classId: r.class_id,
            classCode: r.class_code,
            department: r.department,
            semester: r.semester,
            studentCount: Number(r.student_count),
            present,
            late,
            absent,
            leave,
            attendancePercentage: denom > 0 ? Number((((present + late) / denom) * 100).toFixed(1)) : null,
          };
        }),
        todayLectures: todayLecturesRes.rows.map((l) => {
          const evaluation = evaluateLectureWindow({
            daysOfWeek: l.days_of_week,
            startTime: l.start_time,
            endTime: l.end_time,
            earlyCheckinMinutes: l.early_checkin_minutes,
            graceMinutes: l.grace_minutes,
            now,
          });
          return {
            id: l.id,
            classId: l.class_id,
            department: l.department,
            semester: l.semester,
            classCode: l.class_code,
            subjectId: l.subject_id,
            subjectCode: l.subject_code,
            subjectName: l.subject_name,
            teacherId: l.teacher_id,
            teacherName: l.teacher_name,
            daysOfWeek: l.days_of_week,
            startTime: l.start_time,
            endTime: l.end_time,
            earlyCheckinMinutes: l.early_checkin_minutes,
            graceMinutes: l.grace_minutes,
            room: l.room,
            isActive: l.is_active,
            todayStatus: evaluation.status,
            todayCode: l.class_code_today,
            todaySessionId: l.session_id,
            todayCodeActive: Boolean(l.code_active),
            markedCount: Number(l.marked_count),
            enrolledCount: Number(l.enrolled_count),
            finalizedAt: l.finalized_at ? l.finalized_at.toISOString() : null,
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/classes', requireAuth, async (req, res, next) => {
    try {
      const isAdmin = req.user!.role === 'admin';
      const teacherClassIds = isAdmin ? [] : await getTeacherClassIds(req.user!.id);

      if (!isAdmin && teacherClassIds.length === 0) {
        res.json({ classes: [] });
        return;
      }

      const result = await query<{
        id: string;
        department: string;
        semester: number;
        code: string;
        student_count: string;
        subject_count: string;
      }>(
        `SELECT c.id, c.department, c.semester, c.code,
                COUNT(DISTINCT s.id)::text AS student_count,
                COUNT(DISTINCT sub.id)::text AS subject_count
         FROM classes c
         LEFT JOIN students s ON s.class_id = c.id
         LEFT JOIN subjects sub ON sub.class_id = c.id
         ${isAdmin ? '' : 'WHERE c.id = ANY($1::uuid[])'}
         GROUP BY c.id, c.department, c.semester, c.code
         ORDER BY c.department ASC, c.semester ASC`,
        isAdmin ? [] : [teacherClassIds]
      );

      res.json({
        classes: result.rows.map((r) => ({
          id: r.id,
          department: r.department,
          semester: r.semester,
          code: r.code,
          studentCount: Number(r.student_count),
          subjectCount: Number(r.subject_count),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // TEACHERS CRUD (Admin only)
  // =========================================================================

  app.get('/api/teachers', requireAuth, requireAdmin, async (_req, res, next) => {
    try {
      const result = await query<{
        id: string;
        name: string;
        email: string;
        department: string | null;
        is_active: boolean;
        created_at: Date;
        subject_count: string;
        lecture_count: string;
      }>(
        `SELECT u.id, u.name, u.email, u.department, u.is_active, u.created_at,
                (SELECT COUNT(*)::text FROM subjects s WHERE s.teacher_id = u.id) AS subject_count,
                (SELECT COUNT(*)::text FROM lectures l WHERE l.teacher_id = u.id AND l.is_active = TRUE) AS lecture_count
         FROM users u
         WHERE u.role = 'teacher'
         ORDER BY u.name ASC`
      );
      res.json({
        teachers: result.rows.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          department: r.department,
          isActive: r.is_active,
          subjectCount: Number(r.subject_count),
          lectureCount: Number(r.lecture_count),
          createdAt: r.created_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/teachers', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(120),
          email: z.string().trim().email().max(180),
          password: z.string().min(10, 'Password must be at least 10 characters.').max(128),
          department: DepartmentSchema.nullable().optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid teacher details.' });
        return;
      }

      const passwordHash = await bcrypt.hash(parsed.data.password, 12);
      const inserted = await query<{ id: string }>(
        `INSERT INTO users (name, email, password_hash, role, department, is_active)
         VALUES ($1, $2, $3, 'teacher', $4, TRUE)
         RETURNING id`,
        [parsed.data.name, parsed.data.email.toLowerCase(), passwordHash, parsed.data.department ?? null]
      );

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'teacher_created',
        entityType: 'teacher',
        entityId: inserted.rows[0].id,
        details: { email: parsed.data.email.toLowerCase(), department: parsed.data.department ?? null },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ id: inserted.rows[0].id });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/teachers/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid teacher ID.' });
        return;
      }

      const parsed = z
        .object({
          name: z.string().trim().min(2).max(120),
          email: z.string().trim().email().max(180),
          department: DepartmentSchema.nullable().optional(),
          isActive: z.boolean().optional(),
          newPassword: z.string().min(10).max(128).optional().or(z.literal('')),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid teacher update.' });
        return;
      }

      if (parsed.data.newPassword) {
        const hash = await bcrypt.hash(parsed.data.newPassword, 12);
        await query(
          `UPDATE users SET name = $2, email = $3, department = $4, is_active = COALESCE($5, is_active),
           password_hash = $6, updated_at = NOW()
           WHERE id = $1 AND role = 'teacher'`,
          [idCheck.data, parsed.data.name, parsed.data.email.toLowerCase(), parsed.data.department ?? null, parsed.data.isActive, hash]
        );
      } else {
        await query(
          `UPDATE users SET name = $2, email = $3, department = $4, is_active = COALESCE($5, is_active), updated_at = NOW()
           WHERE id = $1 AND role = 'teacher'`,
          [idCheck.data, parsed.data.name, parsed.data.email.toLowerCase(), parsed.data.department ?? null, parsed.data.isActive]
        );
      }

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'teacher_updated',
        entityType: 'teacher',
        entityId: idCheck.data,
        details: { name: parsed.data.name, isActive: parsed.data.isActive },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/teachers/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid teacher ID.' });
        return;
      }

      // Check if teacher has lectures assigned
      const lecCount = await query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM lectures WHERE teacher_id = $1`,
        [idCheck.data]
      );
      if (Number(lecCount.rows[0]?.count ?? 0) > 0) {
        res.status(409).json({
          error: 'Reassign or delete this teacher’s scheduled lectures before removing the account.',
        });
        return;
      }

      await query(`DELETE FROM users WHERE id = $1 AND role = 'teacher'`, [idCheck.data]);

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'teacher_deleted',
        entityType: 'teacher',
        entityId: idCheck.data,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // SUBJECTS CRUD
  // =========================================================================

  app.get('/api/subjects', requireAuth, async (req, res, next) => {
    try {
      const isAdmin = req.user!.role === 'admin';
      const classIdFilter = typeof req.query.classId === 'string' && UuidSchema.safeParse(req.query.classId).success
        ? req.query.classId
        : null;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (!isAdmin) {
        params.push(req.user!.id);
        conditions.push(`sub.teacher_id = $${params.length}`);
      }
      if (classIdFilter) {
        params.push(classIdFilter);
        conditions.push(`sub.class_id = $${params.length}`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const result = await query<{
        id: string;
        class_id: string;
        department: string;
        semester: number;
        class_code: string;
        code: string;
        name: string;
        teacher_id: string | null;
        teacher_name: string | null;
        credit_hours: number;
        created_at: Date;
      }>(
        `SELECT sub.id, sub.class_id, c.department, c.semester, c.code AS class_code,
                sub.code, sub.name, sub.teacher_id, u.name AS teacher_name, sub.credit_hours, sub.created_at
         FROM subjects sub
         JOIN classes c ON c.id = sub.class_id
         LEFT JOIN users u ON u.id = sub.teacher_id
         ${whereSql}
         ORDER BY c.department ASC, c.semester ASC, sub.code ASC`,
        params
      );

      res.json({
        subjects: result.rows.map((r) => ({
          id: r.id,
          classId: r.class_id,
          department: r.department,
          semester: r.semester,
          classCode: r.class_code,
          code: r.code,
          name: r.name,
          teacherId: r.teacher_id,
          teacherName: r.teacher_name,
          creditHours: r.credit_hours,
          createdAt: r.created_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/subjects', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const parsed = z
        .object({
          classId: UuidSchema,
          code: z.string().trim().min(2).max(24),
          name: z.string().trim().min(2).max(160),
          teacherId: UuidSchema.nullable().optional(),
          creditHours: z.coerce.number().int().min(1).max(6).default(3),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid subject details.' });
        return;
      }

      const inserted = await query<{ id: string }>(
        `INSERT INTO subjects (class_id, code, name, teacher_id, credit_hours)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [parsed.data.classId, parsed.data.code.toUpperCase(), parsed.data.name, parsed.data.teacherId ?? null, parsed.data.creditHours]
      );

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'subject_created',
        entityType: 'subject',
        entityId: inserted.rows[0].id,
        details: { code: parsed.data.code.toUpperCase(), name: parsed.data.name },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ id: inserted.rows[0].id });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/subjects/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid subject ID.' });
        return;
      }
      const parsed = z
        .object({
          classId: UuidSchema,
          code: z.string().trim().min(2).max(24),
          name: z.string().trim().min(2).max(160),
          teacherId: UuidSchema.nullable().optional(),
          creditHours: z.coerce.number().int().min(1).max(6).default(3),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid subject update.' });
        return;
      }

      await query(
        `UPDATE subjects SET class_id = $2, code = $3, name = $4, teacher_id = $5, credit_hours = $6 WHERE id = $1`,
        [idCheck.data, parsed.data.classId, parsed.data.code.toUpperCase(), parsed.data.name, parsed.data.teacherId ?? null, parsed.data.creditHours]
      );

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'subject_updated',
        entityType: 'subject',
        entityId: idCheck.data,
        details: { code: parsed.data.code.toUpperCase(), name: parsed.data.name },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/subjects/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid subject ID.' });
        return;
      }

      await query(`DELETE FROM subjects WHERE id = $1`, [idCheck.data]);

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'subject_deleted',
        entityType: 'subject',
        entityId: idCheck.data,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // STUDENTS CRUD & ENROLLMENT (stores only numeric descriptors, deletes them with student)
  // =========================================================================

  app.get('/api/students', requireAuth, async (req, res, next) => {
    try {
      const isAdmin = req.user!.role === 'admin';
      const teacherClassIds = isAdmin ? [] : await getTeacherClassIds(req.user!.id);

      if (!isAdmin && teacherClassIds.length === 0) {
        res.json({ students: [] });
        return;
      }

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (!isAdmin) {
        params.push(teacherClassIds);
        conditions.push(`s.class_id = ANY($1::uuid[])`);
      }
      if (typeof req.query.classId === 'string' && UuidSchema.safeParse(req.query.classId).success) {
        params.push(req.query.classId);
        conditions.push(`s.class_id = $${params.length}`);
      }
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        params.push(`%${req.query.search.trim()}%`);
        conditions.push(`(s.name ILIKE $${params.length} OR s.registration_number ILIKE $${params.length})`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const result = await query<{
        id: string;
        class_id: string;
        department: string;
        semester: number;
        class_code: string;
        name: string;
        registration_number: string;
        email: string | null;
        descriptor_count: number;
        consent_given: boolean;
        consent_at: Date;
        created_at: Date;
        present_count: string;
        late_count: string;
        absent_count: string;
        leave_count: string;
      }>(
        `SELECT
           s.id, s.class_id, c.department, c.semester, c.code AS class_code,
           s.name, s.registration_number, s.email,
           jsonb_array_length(s.face_descriptors) AS descriptor_count,
           s.consent_given, s.consent_at, s.created_at,
           COUNT(ar.id) FILTER (WHERE ar.status = 'Present')::text AS present_count,
           COUNT(ar.id) FILTER (WHERE ar.status = 'Late')::text AS late_count,
           COUNT(ar.id) FILTER (WHERE ar.status = 'Absent')::text AS absent_count,
           COUNT(ar.id) FILTER (WHERE ar.status = 'Leave')::text AS leave_count
         FROM students s
         JOIN classes c ON c.id = s.class_id
         LEFT JOIN attendance_records ar ON ar.student_id = s.id
         ${whereSql}
         GROUP BY s.id, c.department, c.semester, c.code
         ORDER BY c.department ASC, c.semester ASC, s.registration_number ASC`,
        params
      );

      res.json({
        students: result.rows.map((r) => {
          const present = Number(r.present_count);
          const late = Number(r.late_count);
          const absent = Number(r.absent_count);
          const leave = Number(r.leave_count);
          const totalCounted = present + late + absent;
          return {
            id: r.id,
            classId: r.class_id,
            department: r.department,
            semester: r.semester,
            classCode: r.class_code,
            name: r.name,
            registrationNumber: r.registration_number,
            email: r.email,
            descriptorCount: Number(r.descriptor_count),
            consentGiven: r.consent_given,
            consentAt: r.consent_at.toISOString(),
            createdAt: r.created_at.toISOString(),
            stats: {
              present,
              late,
              absent,
              leave,
              totalCounted,
              percentage: totalCounted > 0 ? Number((((present + late) / totalCounted) * 100).toFixed(1)) : null,
            },
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/students/:id', requireAuth, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid student ID.' });
        return;
      }

      const studentRes = await query<{
        id: string;
        class_id: string;
        department: string;
        semester: number;
        class_code: string;
        name: string;
        registration_number: string;
        email: string | null;
        descriptor_count: number;
        consent_given: boolean;
        consent_at: Date;
        created_at: Date;
      }>(
        `SELECT s.id, s.class_id, c.department, c.semester, c.code AS class_code,
                s.name, s.registration_number, s.email,
                jsonb_array_length(s.face_descriptors) AS descriptor_count,
                s.consent_given, s.consent_at, s.created_at
         FROM students s
         JOIN classes c ON c.id = s.class_id
         WHERE s.id = $1`,
        [idCheck.data]
      );

      if (studentRes.rows.length === 0) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }

      const student = studentRes.rows[0];
      const allowed = await canUserAccessClass(req.user!, student.class_id);
      if (!allowed) {
        res.status(403).json({ error: 'You do not have access to this student’s class.' });
        return;
      }

      const [recordsRes, leavesRes] = await Promise.all([
        query<{
          id: string;
          subject_code: string;
          subject_name: string;
          attendance_date: string;
          status: string;
          method: string;
          reason: string | null;
          marked_at: Date;
        }>(
          `SELECT ar.id, sub.code AS subject_code, sub.name AS subject_name,
                  ar.attendance_date::text, ar.status, ar.method, ar.reason, ar.marked_at
           FROM attendance_records ar
           JOIN subjects sub ON sub.id = ar.subject_id
           WHERE ar.student_id = $1
           ORDER BY ar.attendance_date DESC, ar.marked_at DESC
           LIMIT 200`,
          [student.id]
        ),
        query<{
          id: string;
          start_date: string;
          end_date: string;
          reason: string;
          status: string;
          review_note: string | null;
          created_at: Date;
        }>(
          `SELECT id, start_date::text, end_date::text, reason, status, review_note, created_at
           FROM leave_requests WHERE student_id = $1 ORDER BY created_at DESC`,
          [student.id]
        ),
      ]);

      const present = recordsRes.rows.filter((r) => r.status === 'Present').length;
      const late = recordsRes.rows.filter((r) => r.status === 'Late').length;
      const absent = recordsRes.rows.filter((r) => r.status === 'Absent').length;
      const leave = recordsRes.rows.filter((r) => r.status === 'Leave').length;
      const totalCounted = present + late + absent;

      res.json({
        student: {
          id: student.id,
          classId: student.class_id,
          department: student.department,
          semester: student.semester,
          classCode: student.class_code,
          name: student.name,
          registrationNumber: student.registration_number,
          email: student.email,
          descriptorCount: Number(student.descriptor_count),
          consentGiven: student.consent_given,
          consentAt: student.consent_at.toISOString(),
          createdAt: student.created_at.toISOString(),
          stats: {
            present,
            late,
            absent,
            leave,
            totalCounted,
            percentage: totalCounted > 0 ? Number((((present + late) / totalCounted) * 100).toFixed(1)) : null,
          },
        },
        records: recordsRes.rows.map((r) => ({
          id: r.id,
          subjectCode: r.subject_code,
          subjectName: r.subject_name,
          attendanceDate: r.attendance_date,
          status: r.status,
          method: r.method,
          reason: r.reason,
          markedAt: r.marked_at.toISOString(),
        })),
        leaves: leavesRes.rows.map((l) => ({
          id: l.id,
          startDate: l.start_date,
          endDate: l.end_date,
          reason: l.reason,
          status: l.status,
          reviewNote: l.review_note,
          createdAt: l.created_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/students', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(120),
          registrationNumber: z.string().trim().min(2).max(60),
          classId: UuidSchema,
          email: z.string().trim().email().max(180).nullable().optional().or(z.literal('')),
          descriptors: z
            .array(DescriptorSchema)
            .min(3, 'Capture at least 3 face angles (center, left, right) before enrolling.')
            .max(10),
          consentGiven: z.literal(true, { error: 'Written biometric consent must be confirmed.' }),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid student enrollment data.' });
        return;
      }

      const reg = normalizeRegNumber(parsed.data.registrationNumber);
      const inserted = await query<{ id: string }>(
        `INSERT INTO students (class_id, name, registration_number, email, face_descriptors, consent_given, consent_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, TRUE, NOW())
         RETURNING id`,
        [
          parsed.data.classId,
          parsed.data.name,
          reg,
          parsed.data.email ? parsed.data.email.toLowerCase() : null,
          JSON.stringify(parsed.data.descriptors),
        ]
      );

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'student_enrolled',
        entityType: 'student',
        entityId: inserted.rows[0].id,
        details: { registrationNumber: reg, angleCount: parsed.data.descriptors.length },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ id: inserted.rows[0].id });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/students/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid student ID.' });
        return;
      }

      const parsed = z
        .object({
          name: z.string().trim().min(2).max(120),
          registrationNumber: z.string().trim().min(2).max(60),
          classId: UuidSchema,
          email: z.string().trim().email().max(180).nullable().optional().or(z.literal('')),
          descriptors: z.array(DescriptorSchema).min(3).max(10).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid student update.' });
        return;
      }

      const reg = normalizeRegNumber(parsed.data.registrationNumber);

      if (parsed.data.descriptors) {
        await query(
          `UPDATE students SET class_id = $2, name = $3, registration_number = $4, email = $5,
           face_descriptors = $6::jsonb, updated_at = NOW()
           WHERE id = $1`,
          [
            idCheck.data,
            parsed.data.classId,
            parsed.data.name,
            reg,
            parsed.data.email ? parsed.data.email.toLowerCase() : null,
            JSON.stringify(parsed.data.descriptors),
          ]
        );
      } else {
        await query(
          `UPDATE students SET class_id = $2, name = $3, registration_number = $4, email = $5, updated_at = NOW()
           WHERE id = $1`,
          [idCheck.data, parsed.data.classId, parsed.data.name, reg, parsed.data.email ? parsed.data.email.toLowerCase() : null]
        );
      }

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'student_updated',
        entityType: 'student',
        entityId: idCheck.data,
        details: { registrationNumber: reg, descriptorsReplaced: Boolean(parsed.data.descriptors) },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/students/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid student ID.' });
        return;
      }

      // Hard delete permanently removes face_descriptors and cascades attendance & leave records
      const deleted = await query<{ registration_number: string }>(
        `DELETE FROM students WHERE id = $1 RETURNING registration_number`,
        [idCheck.data]
      );

      if (deleted.rows.length === 0) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'student_and_descriptors_deleted',
        entityType: 'student',
        entityId: idCheck.data,
        details: { registrationNumber: deleted.rows[0].registration_number },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // LECTURES / TIMETABLE (with strict overlap prevention)
  // =========================================================================

  app.get('/api/lectures', requireAuth, async (req, res, next) => {
    try {
      await finalizeClosedLectures();
      const now = getKarachiNow();
      const isAdmin = req.user!.role === 'admin';

      const conditions: string[] = [];
      const params: unknown[] = [now.dateStr];

      if (!isAdmin) {
        params.push(req.user!.id);
        conditions.push(`l.teacher_id = $${params.length}`);
      }
      if (typeof req.query.classId === 'string' && UuidSchema.safeParse(req.query.classId).success) {
        params.push(req.query.classId);
        conditions.push(`l.class_id = $${params.length}`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const result = await query<{
        id: string;
        class_id: string;
        department: string;
        semester: number;
        class_code: string;
        subject_id: string;
        subject_code: string;
        subject_name: string;
        teacher_id: string;
        teacher_name: string;
        days_of_week: number[];
        start_time: string;
        end_time: string;
        early_checkin_minutes: number;
        grace_minutes: number;
        room: string | null;
        is_active: boolean;
        session_id: string | null;
        today_code: string | null;
        code_active: boolean | null;
        finalized_at: Date | null;
        marked_count: string;
        enrolled_count: string;
      }>(
        `SELECT
           l.id, l.class_id, c.department, c.semester, c.code AS class_code,
           l.subject_id, sub.code AS subject_code, sub.name AS subject_name,
           l.teacher_id, u.name AS teacher_name,
           l.days_of_week, l.start_time::text, l.end_time::text,
           l.early_checkin_minutes, l.grace_minutes, l.room, l.is_active,
           ls.id AS session_id, ls.class_code AS today_code,
           ls.code_active, ls.finalized_at,
           (SELECT COUNT(*)::text FROM attendance_records ar WHERE ar.lecture_id = l.id AND ar.attendance_date = $1::date) AS marked_count,
           (SELECT COUNT(*)::text FROM students st WHERE st.class_id = l.class_id) AS enrolled_count
         FROM lectures l
         JOIN classes c ON c.id = l.class_id
         JOIN subjects sub ON sub.id = l.subject_id
         JOIN users u ON u.id = l.teacher_id
         LEFT JOIN lecture_sessions ls ON ls.lecture_id = l.id AND ls.session_date = $1::date
         ${whereSql}
         ORDER BY c.department ASC, c.semester ASC, l.start_time ASC`,
        params
      );

      res.json({
        serverTimeKarachi: now.isoTimestamp,
        lectures: result.rows.map((l) => {
          const evaluation = evaluateLectureWindow({
            daysOfWeek: l.days_of_week,
            startTime: l.start_time,
            endTime: l.end_time,
            earlyCheckinMinutes: l.early_checkin_minutes,
            graceMinutes: l.grace_minutes,
            now,
          });
          return {
            id: l.id,
            classId: l.class_id,
            department: l.department,
            semester: l.semester,
            classCode: l.class_code,
            subjectId: l.subject_id,
            subjectCode: l.subject_code,
            subjectName: l.subject_name,
            teacherId: l.teacher_id,
            teacherName: l.teacher_name,
            daysOfWeek: l.days_of_week,
            startTime: l.start_time,
            endTime: l.end_time,
            earlyCheckinMinutes: l.early_checkin_minutes,
            graceMinutes: l.grace_minutes,
            room: l.room,
            isActive: l.is_active,
            todayStatus: evaluation.status,
            todayCode: l.today_code,
            todaySessionId: l.session_id,
            todayCodeActive: Boolean(l.code_active),
            markedCount: Number(l.marked_count),
            enrolledCount: Number(l.enrolled_count),
            finalizedAt: l.finalized_at ? l.finalized_at.toISOString() : null,
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  const LectureBodySchema = z.object({
    classId: UuidSchema,
    subjectId: UuidSchema,
    teacherId: UuidSchema,
    daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1, 'Select at least one day of the week.'),
    startTime: TimeSchema,
    endTime: TimeSchema,
    earlyCheckinMinutes: z.coerce.number().int().min(0).max(120).default(15),
    graceMinutes: z.coerce.number().int().min(0).max(60).default(10),
    room: z.string().trim().max(80).nullable().optional(),
    isActive: z.boolean().default(true),
  });

  async function detectLectureOverlap(params: {
    excludeId?: string;
    classId: string;
    teacherId: string;
    daysOfWeek: number[];
    startTime: string;
    endTime: string;
  }): Promise<string | null> {
    const existing = await query<{
      id: string;
      class_id: string;
      teacher_id: string;
      subject_name: string;
      class_code: string;
      days_of_week: number[];
      start_time: string;
      end_time: string;
    }>(
      `SELECT l.id, l.class_id, l.teacher_id, sub.name AS subject_name, c.code AS class_code,
              l.days_of_week, l.start_time::text, l.end_time::text
       FROM lectures l
       JOIN subjects sub ON sub.id = l.subject_id
       JOIN classes c ON c.id = l.class_id
       WHERE l.is_active = TRUE
         AND (l.class_id = $1 OR l.teacher_id = $2)
         ${params.excludeId ? 'AND l.id <> $3' : ''}`,
      params.excludeId ? [params.classId, params.teacherId, params.excludeId] : [params.classId, params.teacherId]
    );

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    for (const row of existing.rows) {
      const sharedDays = row.days_of_week.filter((d) => params.daysOfWeek.includes(d));
      if (sharedDays.length === 0) continue;
      if (timeRangesOverlap(params.startTime, params.endTime, row.start_time, row.end_time)) {
        const who = row.class_id === params.classId ? `Class ${row.class_code}` : 'Selected teacher';
        const daysLabel = sharedDays.map((d) => dayNames[d]).join(', ');
        return `${who} already has "${row.subject_name}" scheduled on ${daysLabel} (${row.start_time.slice(0, 5)}–${row.end_time.slice(0, 5)}).`;
      }
    }
    return null;
  }

  app.post('/api/lectures', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const parsed = LectureBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid lecture schedule.' });
        return;
      }

      if (!timeRangesOverlap('00:00', parsed.data.endTime, parsed.data.startTime, '23:59') || parsed.data.endTime <= parsed.data.startTime) {
        res.status(400).json({ error: 'End time must be after start time.' });
        return;
      }

      const uniqueDays = [...new Set(parsed.data.daysOfWeek)].sort((a, b) => a - b);
      if (parsed.data.isActive) {
        const conflict = await detectLectureOverlap({
          classId: parsed.data.classId,
          teacherId: parsed.data.teacherId,
          daysOfWeek: uniqueDays,
          startTime: parsed.data.startTime,
          endTime: parsed.data.endTime,
        });
        if (conflict) {
          res.status(409).json({ error: conflict });
          return;
        }
      }

      const inserted = await query<{ id: string }>(
        `INSERT INTO lectures
           (class_id, subject_id, teacher_id, days_of_week, start_time, end_time, early_checkin_minutes, grace_minutes, room, is_active)
         VALUES ($1, $2, $3, $4::int[], $5::time, $6::time, $7, $8, $9, $10)
         RETURNING id`,
        [
          parsed.data.classId,
          parsed.data.subjectId,
          parsed.data.teacherId,
          uniqueDays,
          parsed.data.startTime,
          parsed.data.endTime,
          parsed.data.earlyCheckinMinutes,
          parsed.data.graceMinutes,
          parsed.data.room || null,
          parsed.data.isActive,
        ]
      );

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'lecture_created',
        entityType: 'lecture',
        entityId: inserted.rows[0].id,
        details: { startTime: parsed.data.startTime, endTime: parsed.data.endTime, daysOfWeek: uniqueDays },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ id: inserted.rows[0].id });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/lectures/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid lecture ID.' });
        return;
      }

      const parsed = LectureBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid lecture update.' });
        return;
      }

      if (parsed.data.endTime <= parsed.data.startTime) {
        res.status(400).json({ error: 'End time must be after start time.' });
        return;
      }

      const uniqueDays = [...new Set(parsed.data.daysOfWeek)].sort((a, b) => a - b);
      if (parsed.data.isActive) {
        const conflict = await detectLectureOverlap({
          excludeId: idCheck.data,
          classId: parsed.data.classId,
          teacherId: parsed.data.teacherId,
          daysOfWeek: uniqueDays,
          startTime: parsed.data.startTime,
          endTime: parsed.data.endTime,
        });
        if (conflict) {
          res.status(409).json({ error: conflict });
          return;
        }
      }

      await query(
        `UPDATE lectures
         SET class_id = $2, subject_id = $3, teacher_id = $4, days_of_week = $5::int[],
             start_time = $6::time, end_time = $7::time, early_checkin_minutes = $8,
             grace_minutes = $9, room = $10, is_active = $11, updated_at = NOW()
         WHERE id = $1`,
        [
          idCheck.data,
          parsed.data.classId,
          parsed.data.subjectId,
          parsed.data.teacherId,
          uniqueDays,
          parsed.data.startTime,
          parsed.data.endTime,
          parsed.data.earlyCheckinMinutes,
          parsed.data.graceMinutes,
          parsed.data.room || null,
          parsed.data.isActive,
        ]
      );

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'lecture_updated',
        entityType: 'lecture',
        entityId: idCheck.data,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/lectures/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid lecture ID.' });
        return;
      }

      await query(`DELETE FROM lectures WHERE id = $1`, [idCheck.data]);

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'lecture_deleted',
        entityType: 'lecture',
        entityId: idCheck.data,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/lectures/:id/session/open', requireAuth, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid lecture ID.' });
        return;
      }

      const rotate = Boolean(req.body?.rotate);
      const lecRes = await query<{ id: string; teacher_id: string; class_id: string }>(
        `SELECT id, teacher_id, class_id FROM lectures WHERE id = $1`,
        [idCheck.data]
      );
      if (lecRes.rows.length === 0) {
        res.status(404).json({ error: 'Lecture not found.' });
        return;
      }

      const lec = lecRes.rows[0];
      if (req.user!.role !== 'admin' && lec.teacher_id !== req.user!.id) {
        res.status(403).json({ error: 'You may only manage codes for your own lectures.' });
        return;
      }

      const now = getKarachiNow();
      const session = await ensureLectureSession(lec.id, now.dateStr, rotate);

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: rotate ? 'class_code_rotated' : 'class_code_opened',
        entityType: 'lecture_session',
        entityId: session.id,
        ipAddress: getClientIp(req),
      });

      res.json({ session });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/lectures/:id/session/toggle', requireAuth, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid lecture ID.' });
        return;
      }

      const lecRes = await query<{ id: string; teacher_id: string }>(
        `SELECT id, teacher_id FROM lectures WHERE id = $1`,
        [idCheck.data]
      );
      if (lecRes.rows.length === 0) {
        res.status(404).json({ error: 'Lecture not found.' });
        return;
      }
      if (req.user!.role !== 'admin' && lecRes.rows[0].teacher_id !== req.user!.id) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }

      const active = Boolean(req.body?.active);
      const now = getKarachiNow();
      await query(
        `UPDATE lecture_sessions SET code_active = $3 WHERE lecture_id = $1 AND session_date = $2::date`,
        [idCheck.data, now.dateStr, active]
      );

      res.json({ ok: true, codeActive: active });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/lectures/:id/finalize', requireAuth, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid lecture ID.' });
        return;
      }

      const lecRes = await query<{ id: string; teacher_id: string }>(
        `SELECT id, teacher_id FROM lectures WHERE id = $1`,
        [idCheck.data]
      );
      if (lecRes.rows.length === 0) {
        res.status(404).json({ error: 'Lecture not found.' });
        return;
      }
      if (req.user!.role !== 'admin' && lecRes.rows[0].teacher_id !== req.user!.id) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }

      const count = await finalizeClosedLectures(idCheck.data);
      res.json({ finalizedCount: count });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // ATTENDANCE RECORDS & MANUAL ATTENDANCE (required reason)
  // =========================================================================

  app.get('/api/attendance', requireAuth, async (req, res, next) => {
    try {
      await finalizeClosedLectures();
      const isAdmin = req.user!.role === 'admin';
      const teacherClassIds = isAdmin ? [] : await getTeacherClassIds(req.user!.id);

      if (!isAdmin && teacherClassIds.length === 0) {
        res.json({ records: [] });
        return;
      }

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (!isAdmin) {
        params.push(teacherClassIds);
        conditions.push(`ar.class_id = ANY($1::uuid[])`);
      }
      if (typeof req.query.classId === 'string' && UuidSchema.safeParse(req.query.classId).success) {
        params.push(req.query.classId);
        conditions.push(`ar.class_id = $${params.length}`);
      }
      if (typeof req.query.subjectId === 'string' && UuidSchema.safeParse(req.query.subjectId).success) {
        params.push(req.query.subjectId);
        conditions.push(`ar.subject_id = $${params.length}`);
      }
      if (typeof req.query.status === 'string' && ['Present', 'Late', 'Absent', 'Leave'].includes(req.query.status)) {
        params.push(req.query.status);
        conditions.push(`ar.status = $${params.length}`);
      }
      if (typeof req.query.fromDate === 'string' && DateSchema.safeParse(req.query.fromDate).success) {
        params.push(req.query.fromDate);
        conditions.push(`ar.attendance_date >= $${params.length}::date`);
      }
      if (typeof req.query.toDate === 'string' && DateSchema.safeParse(req.query.toDate).success) {
        params.push(req.query.toDate);
        conditions.push(`ar.attendance_date <= $${params.length}::date`);
      }
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        params.push(`%${req.query.search.trim()}%`);
        conditions.push(`(s.name ILIKE $${params.length} OR s.registration_number ILIKE $${params.length})`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const result = await query<{
        id: string;
        class_id: string;
        department: string;
        semester: number;
        class_code: string;
        subject_id: string;
        subject_code: string;
        subject_name: string;
        lecture_id: string;
        student_id: string;
        student_name: string;
        registration_number: string;
        attendance_date: string;
        status: string;
        method: string;
        liveness_verified: boolean;
        liveness_challenge: string | null;
        match_distance: number | null;
        reason: string | null;
        marked_by_name: string | null;
        marked_at: Date;
      }>(
        `SELECT
           ar.id, ar.class_id, c.department, c.semester, c.code AS class_code,
           ar.subject_id, sub.code AS subject_code, sub.name AS subject_name,
           ar.lecture_id, ar.student_id, s.name AS student_name, s.registration_number,
           ar.attendance_date::text, ar.status, ar.method, ar.liveness_verified,
           ar.liveness_challenge, ar.match_distance, ar.reason,
           u.name AS marked_by_name, ar.marked_at
         FROM attendance_records ar
         JOIN classes c ON c.id = ar.class_id
         JOIN subjects sub ON sub.id = ar.subject_id
         JOIN students s ON s.id = ar.student_id
         LEFT JOIN users u ON u.id = ar.marked_by
         ${whereSql}
         ORDER BY ar.attendance_date DESC, ar.marked_at DESC
         LIMIT 500`,
        params
      );

      res.json({
        records: result.rows.map((r) => ({
          id: r.id,
          classId: r.class_id,
          department: r.department,
          semester: r.semester,
          classCode: r.class_code,
          subjectId: r.subject_id,
          subjectCode: r.subject_code,
          subjectName: r.subject_name,
          lectureId: r.lecture_id,
          studentId: r.student_id,
          studentName: r.student_name,
          registrationNumber: r.registration_number,
          attendanceDate: r.attendance_date,
          status: r.status,
          method: r.method,
          livenessVerified: r.liveness_verified,
          livenessChallenge: r.liveness_challenge,
          matchDistance: r.match_distance,
          reason: r.reason,
          markedByName: r.marked_by_name,
          markedAt: r.marked_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/attendance/manual', requireAuth, async (req, res, next) => {
    try {
      const parsed = z
        .object({
          lectureId: UuidSchema,
          studentId: UuidSchema,
          attendanceDate: DateSchema,
          status: z.enum(['Present', 'Late', 'Absent', 'Leave']),
          reason: z.string().trim().min(5, 'A clear reason (at least 5 characters) is required for manual attendance.').max(500),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid manual attendance input.' });
        return;
      }

      const lecRes = await query<{ id: string; class_id: string; subject_id: string; teacher_id: string }>(
        `SELECT id, class_id, subject_id, teacher_id FROM lectures WHERE id = $1`,
        [parsed.data.lectureId]
      );
      if (lecRes.rows.length === 0) {
        res.status(404).json({ error: 'Lecture not found.' });
        return;
      }

      const lec = lecRes.rows[0];
      if (req.user!.role !== 'admin' && lec.teacher_id !== req.user!.id) {
        res.status(403).json({ error: 'You may only mark manual attendance for your assigned lectures.' });
        return;
      }

      const studentRes = await query<{ id: string; name: string; class_id: string }>(
        `SELECT id, name, class_id FROM students WHERE id = $1 AND class_id = $2`,
        [parsed.data.studentId, lec.class_id]
      );
      if (studentRes.rows.length === 0) {
        res.status(404).json({ error: 'Selected student does not belong to this lecture’s class.' });
        return;
      }

      const session = await ensureLectureSession(lec.id, parsed.data.attendanceDate, false);

      await query(
        `INSERT INTO attendance_records
           (class_id, subject_id, lecture_id, session_id, student_id, attendance_date, status, method, liveness_verified, marked_by, reason, marked_at)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7, 'manual', FALSE, $8, $9, NOW())
         ON CONFLICT (lecture_id, student_id, attendance_date) DO UPDATE SET
           status = EXCLUDED.status,
           method = 'manual',
           marked_by = EXCLUDED.marked_by,
           reason = EXCLUDED.reason,
           marked_at = NOW()`,
        [
          lec.class_id,
          lec.subject_id,
          lec.id,
          session.id,
          parsed.data.studentId,
          parsed.data.attendanceDate,
          parsed.data.status,
          req.user!.id,
          parsed.data.reason,
        ]
      );

      await syncLowAttendanceNotifications([parsed.data.studentId]);

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'manual_attendance_saved',
        entityType: 'attendance',
        entityId: parsed.data.studentId,
        details: {
          lectureId: lec.id,
          date: parsed.data.attendanceDate,
          status: parsed.data.status,
          reason: parsed.data.reason,
        },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // LEAVE REQUESTS (Review: Approve / Reject)
  // =========================================================================

  app.get('/api/leaves', requireAuth, async (req, res, next) => {
    try {
      const isAdmin = req.user!.role === 'admin';
      const teacherClassIds = isAdmin ? [] : await getTeacherClassIds(req.user!.id);

      if (!isAdmin && teacherClassIds.length === 0) {
        res.json({ leaves: [] });
        return;
      }

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (!isAdmin) {
        params.push(teacherClassIds);
        conditions.push(`lr.class_id = ANY($1::uuid[])`);
      }
      if (typeof req.query.status === 'string' && ['Pending', 'Approved', 'Rejected'].includes(req.query.status)) {
        params.push(req.query.status);
        conditions.push(`lr.status = $${params.length}`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const result = await query<{
        id: string;
        student_id: string;
        student_name: string;
        registration_number: string;
        class_id: string;
        department: string;
        semester: number;
        class_code: string;
        start_date: string;
        end_date: string;
        reason: string;
        status: string;
        face_verified: boolean;
        liveness_challenge: string | null;
        reviewed_by_name: string | null;
        review_note: string | null;
        reviewed_at: Date | null;
        created_at: Date;
      }>(
        `SELECT
           lr.id, lr.student_id, s.name AS student_name, s.registration_number,
           lr.class_id, c.department, c.semester, c.code AS class_code,
           lr.start_date::text, lr.end_date::text, lr.reason, lr.status,
           lr.face_verified, lr.liveness_challenge,
           u.name AS reviewed_by_name, lr.review_note, lr.reviewed_at, lr.created_at
         FROM leave_requests lr
         JOIN students s ON s.id = lr.student_id
         JOIN classes c ON c.id = lr.class_id
         LEFT JOIN users u ON u.id = lr.reviewed_by
         ${whereSql}
         ORDER BY CASE lr.status WHEN 'Pending' THEN 0 ELSE 1 END, lr.created_at DESC`,
        params
      );

      res.json({
        leaves: result.rows.map((l) => ({
          id: l.id,
          studentId: l.student_id,
          studentName: l.student_name,
          registrationNumber: l.registration_number,
          classId: l.class_id,
          department: l.department,
          semester: l.semester,
          classCode: l.class_code,
          startDate: l.start_date,
          endDate: l.end_date,
          reason: l.reason,
          status: l.status,
          faceVerified: l.face_verified,
          livenessChallenge: l.liveness_challenge,
          reviewedByName: l.reviewed_by_name,
          reviewNote: l.review_note,
          reviewedAt: l.reviewed_at ? l.reviewed_at.toISOString() : null,
          createdAt: l.created_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/leaves/:id/review', requireAuth, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid leave request ID.' });
        return;
      }

      const parsed = z
        .object({
          decision: z.enum(['Approved', 'Rejected']),
          reviewNote: z.string().trim().max(500).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review decision.' });
        return;
      }

      const leaveRes = await query<{
        id: string;
        student_id: string;
        class_id: string;
        start_date: string;
        end_date: string;
      }>(
        `SELECT id, student_id, class_id, start_date::text, end_date::text FROM leave_requests WHERE id = $1`,
        [idCheck.data]
      );
      if (leaveRes.rows.length === 0) {
        res.status(404).json({ error: 'Leave request not found.' });
        return;
      }

      const leave = leaveRes.rows[0];
      const allowed = await canUserAccessClass(req.user!, leave.class_id);
      if (!allowed) {
        res.status(403).json({ error: 'You do not have permission to review leave requests for this class.' });
        return;
      }

      await query(
        `UPDATE leave_requests
         SET status = $2, reviewed_by = $3, review_note = $4, reviewed_at = NOW()
         WHERE id = $1`,
        [leave.id, parsed.data.decision, req.user!.id, parsed.data.reviewNote || null]
      );

      // If approved, convert any auto_absent / existing sessions inside date range to Leave
      if (parsed.data.decision === 'Approved') {
        await query(
          `UPDATE attendance_records
           SET status = 'Leave', method = 'approved_leave', marked_by = $4, reason = $5
           WHERE student_id = $1
             AND attendance_date BETWEEN $2::date AND $3::date
             AND status = 'Absent'`,
          [leave.student_id, leave.start_date, leave.end_date, req.user!.id, 'Approved leave request']
        );
        await syncLowAttendanceNotifications([leave.student_id]);
      }

      // Mark corresponding notification read
      await query(`UPDATE notifications SET is_read = TRUE WHERE related_id = $1`, [leave.id]);

      await logActivity({
        userId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: `leave_${parsed.data.decision.toLowerCase()}`,
        entityType: 'leave_request',
        entityId: leave.id,
        details: { reviewNote: parsed.data.reviewNote || null },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // NOTIFICATIONS
  // =========================================================================

  app.get('/api/notifications', requireAuth, async (req, res, next) => {
    try {
      const isAdmin = req.user!.role === 'admin';
      const teacherClassIds = isAdmin ? [] : await getTeacherClassIds(req.user!.id);

      const result = await query<{
        id: string;
        type: 'leave_request' | 'low_attendance';
        title: string;
        message: string;
        class_id: string | null;
        student_id: string | null;
        is_read: boolean;
        created_at: Date;
      }>(
        `SELECT id, type, title, message, class_id, student_id, is_read, created_at
         FROM notifications
         ${isAdmin ? '' : 'WHERE class_id IS NULL OR class_id = ANY($1::uuid[])'}
         ORDER BY is_read ASC, created_at DESC
         LIMIT 100`,
        isAdmin ? [] : [teacherClassIds.length > 0 ? teacherClassIds : ['00000000-0000-0000-0000-000000000000']]
      );

      res.json({
        notifications: result.rows.map((n) => ({
          id: n.id,
          type: n.type,
          title: n.title,
          message: n.message,
          classId: n.class_id,
          studentId: n.student_id,
          isRead: n.is_read,
          createdAt: n.created_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/notifications/:id/read', requireAuth, async (req, res, next) => {
    try {
      const idCheck = UuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid notification ID.' });
        return;
      }
      await query(`UPDATE notifications SET is_read = TRUE WHERE id = $1`, [idCheck.data]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/notifications/read-all', requireAuth, async (req, res, next) => {
    try {
      const isAdmin = req.user!.role === 'admin';
      if (isAdmin) {
        await query(`UPDATE notifications SET is_read = TRUE WHERE is_read = FALSE`);
      } else {
        const classIds = await getTeacherClassIds(req.user!.id);
        if (classIds.length > 0) {
          await query(
            `UPDATE notifications SET is_read = TRUE WHERE is_read = FALSE AND class_id = ANY($1::uuid[])`,
            [classIds]
          );
        }
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // REPORTS (Daily / Weekly / Monthly + CSV export; approved Leave excluded from %)
  // =========================================================================

  async function buildReportData(req: Request) {
    await finalizeClosedLectures();
    const now = getKarachiNow();
    const period = ['daily', 'weekly', 'monthly'].includes(String(req.query.period))
      ? (String(req.query.period) as 'daily' | 'weekly' | 'monthly')
      : 'monthly';

    const defaultFrom =
      period === 'daily'
        ? now.dateStr
        : period === 'weekly'
          ? addDaysToDateStr(now.dateStr, -6)
          : addDaysToDateStr(now.dateStr, -29);

    const fromDate =
      typeof req.query.fromDate === 'string' && DateSchema.safeParse(req.query.fromDate).success
        ? req.query.fromDate
        : defaultFrom;
    const toDate =
      typeof req.query.toDate === 'string' && DateSchema.safeParse(req.query.toDate).success
        ? req.query.toDate
        : now.dateStr;

    const isAdmin = req.user!.role === 'admin';
    const teacherClassIds = isAdmin ? [] : await getTeacherClassIds(req.user!.id);
    const classIdFilter =
      typeof req.query.classId === 'string' && UuidSchema.safeParse(req.query.classId).success
        ? req.query.classId
        : null;

    if (!isAdmin && teacherClassIds.length === 0) {
      return { period, fromDate, toDate, summary: [], records: [], trend: [] };
    }

    const conditions: string[] = [`ar.attendance_date BETWEEN $1::date AND $2::date`];
    const params: unknown[] = [fromDate, toDate];

    if (!isAdmin) {
      params.push(teacherClassIds);
      conditions.push(`ar.class_id = ANY($${params.length}::uuid[])`);
    }
    if (classIdFilter) {
      params.push(classIdFilter);
      conditions.push(`ar.class_id = $${params.length}`);
    }

    const whereSql = `WHERE ${conditions.join(' AND ')}`;

    const [studentSummaryRes, trendRes, detailRes] = await Promise.all([
      query<{
        student_id: string;
        student_name: string;
        registration_number: string;
        class_code: string;
        department: string;
        semester: number;
        present_count: string;
        late_count: string;
        absent_count: string;
        leave_count: string;
      }>(
        `SELECT
           s.id AS student_id,
           s.name AS student_name,
           s.registration_number,
           c.code AS class_code,
           c.department,
           c.semester,
           COUNT(ar.id) FILTER (WHERE ar.status = 'Present')::text AS present_count,
           COUNT(ar.id) FILTER (WHERE ar.status = 'Late')::text AS late_count,
           COUNT(ar.id) FILTER (WHERE ar.status = 'Absent')::text AS absent_count,
           COUNT(ar.id) FILTER (WHERE ar.status = 'Leave')::text AS leave_count
         FROM attendance_records ar
         JOIN students s ON s.id = ar.student_id
         JOIN classes c ON c.id = ar.class_id
         ${whereSql}
         GROUP BY s.id, s.name, s.registration_number, c.code, c.department, c.semester
         ORDER BY c.department ASC, c.semester ASC, s.registration_number ASC`,
        params
      ),
      query<{
        attendance_date: string;
        present_count: string;
        late_count: string;
        absent_count: string;
        leave_count: string;
      }>(
        `SELECT
           ar.attendance_date::text,
           COUNT(*) FILTER (WHERE ar.status = 'Present')::text AS present_count,
           COUNT(*) FILTER (WHERE ar.status = 'Late')::text AS late_count,
           COUNT(*) FILTER (WHERE ar.status = 'Absent')::text AS absent_count,
           COUNT(*) FILTER (WHERE ar.status = 'Leave')::text AS leave_count
         FROM attendance_records ar
         ${whereSql}
         GROUP BY ar.attendance_date
         ORDER BY ar.attendance_date ASC`,
        params
      ),
      query<{
        attendance_date: string;
        class_code: string;
        subject_code: string;
        subject_name: string;
        student_name: string;
        registration_number: string;
        status: string;
        method: string;
        reason: string | null;
      }>(
        `SELECT
           ar.attendance_date::text, c.code AS class_code,
           sub.code AS subject_code, sub.name AS subject_name,
           s.name AS student_name, s.registration_number,
           ar.status, ar.method, ar.reason
         FROM attendance_records ar
         JOIN classes c ON c.id = ar.class_id
         JOIN subjects sub ON sub.id = ar.subject_id
         JOIN students s ON s.id = ar.student_id
         ${whereSql}
         ORDER BY ar.attendance_date DESC, c.code ASC, s.registration_number ASC
         LIMIT 2000`,
        params
      ),
    ]);

    return {
      period,
      fromDate,
      toDate,
      summary: studentSummaryRes.rows.map((r) => {
        const present = Number(r.present_count);
        const late = Number(r.late_count);
        const absent = Number(r.absent_count);
        const leave = Number(r.leave_count);
        const counted = present + late + absent; // Approved Leave strictly excluded
        return {
          studentId: r.student_id,
          studentName: r.student_name,
          registrationNumber: r.registration_number,
          classCode: r.class_code,
          department: r.department,
          semester: r.semester,
          present,
          late,
          absent,
          leave,
          counted,
          percentage: counted > 0 ? Number((((present + late) / counted) * 100).toFixed(1)) : null,
        };
      }),
      trend: trendRes.rows.map((t) => ({
        date: t.attendance_date,
        present: Number(t.present_count),
        late: Number(t.late_count),
        absent: Number(t.absent_count),
        leave: Number(t.leave_count),
      })),
      records: detailRes.rows.map((r) => ({
        attendanceDate: r.attendance_date,
        classCode: r.class_code,
        subjectCode: r.subject_code,
        subjectName: r.subject_name,
        studentName: r.student_name,
        registrationNumber: r.registration_number,
        status: r.status,
        method: r.method,
        reason: r.reason,
      })),
    };
  }

  app.get('/api/reports', requireAuth, async (req, res, next) => {
    try {
      const report = await buildReportData(req);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/reports/export/csv', requireAuth, async (req, res, next) => {
    try {
      const report = await buildReportData(req);
      const header = [
        'Date',
        'Class',
        'Subject Code',
        'Subject Name',
        'Registration Number',
        'Student Name',
        'Status',
        'Method',
        'Reason',
      ].join(',');

      const rows = report.records.map((r) =>
        [
          sanitizeCsvCell(r.attendanceDate),
          sanitizeCsvCell(r.classCode),
          sanitizeCsvCell(r.subjectCode),
          sanitizeCsvCell(r.subjectName),
          sanitizeCsvCell(r.registrationNumber),
          sanitizeCsvCell(r.studentName),
          sanitizeCsvCell(r.status),
          sanitizeCsvCell(r.method),
          sanitizeCsvCell(r.reason ?? ''),
        ].join(',')
      );

      const csv = [header, ...rows].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="unitrack-attendance-${report.fromDate}-to-${report.toDate}.csv"`
      );
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // ACTIVITY LOGS (Admin only)
  // =========================================================================

  app.get('/api/activity-logs', requireAuth, requireAdmin, async (_req, res, next) => {
    try {
      const result = await query<{
        id: string;
        actor_name: string;
        actor_role: string;
        action: string;
        entity_type: string | null;
        entity_id: string | null;
        details: Record<string, unknown> | null;
        ip_address: string | null;
        created_at: Date;
      }>(
        `SELECT id, actor_name, actor_role, action, entity_type, entity_id, details, ip_address, created_at
         FROM activity_logs
         ORDER BY created_at DESC
         LIMIT 250`
      );
      res.json({
        logs: result.rows.map((l) => ({
          id: l.id,
          actorName: l.actor_name,
          actorRole: l.actor_role,
          action: l.action,
          entityType: l.entity_type,
          entityId: l.entity_id,
          details: l.details,
          ipAddress: l.ip_address,
          createdAt: l.created_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // CENTRAL ERROR HANDLER (sanitized messages; never leaks DB internals)
  // =========================================================================

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DatabaseUnavailableError) {
      res.status(503).json({ error: err.message, code: 'DB_NOT_CONFIGURED' });
      return;
    }

    const pgErr = err as { code?: string; message?: string };
    if (pgErr?.code === '23505') {
      res.status(409).json({ error: 'A record with that unique value already exists.' });
      return;
    }
    if (pgErr?.code === '23503') {
      res.status(409).json({ error: 'Cannot complete this operation because linked records exist.' });
      return;
    }
    if (pgErr?.code === '22P02') {
      res.status(400).json({ error: 'Invalid identifier or value format.' });
      return;
    }

    console.error('API Error:', err instanceof Error ? err.message : 'Unknown error');
    res.status(500).json({ error: 'An unexpected server error occurred. Verify database connectivity and try again.' });
  });

  return app;
}
