import crypto from 'crypto';
import { query, withTransaction } from './db.ts';
import { getKarachiNow, evaluateLectureWindow } from './time.ts';

export async function logActivity(params: {
  userId?: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  details?: Record<string, unknown> | null;
  ipAddress?: string | null;
}): Promise<void> {
  try {
    await query(
      `INSERT INTO activity_logs (user_id, actor_name, actor_role, action, entity_type, entity_id, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        params.userId ?? null,
        params.actorName,
        params.actorRole,
        params.action,
        params.entityType ?? null,
        params.entityId ?? null,
        params.details ? JSON.stringify(params.details) : null,
        params.ipAddress ?? null,
      ]
    );
  } catch (err) {
    console.error('Activity log write failed:', err instanceof Error ? err.message : 'Unknown');
  }
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateClassCode(): string {
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

export async function ensureLectureSession(
  lectureId: string,
  sessionDate: string,
  forceRotateCode = false
): Promise<{
  id: string;
  lectureId: string;
  sessionDate: string;
  classCode: string;
  codeActive: boolean;
  finalizedAt: string | null;
}> {
  if (forceRotateCode) {
    const newCode = generateClassCode();
    const res = await query<{
      id: string;
      lecture_id: string;
      session_date: string;
      class_code: string;
      code_active: boolean;
      finalized_at: Date | null;
    }>(
      `INSERT INTO lecture_sessions (lecture_id, session_date, class_code, code_active)
       VALUES ($1, $2, $3, TRUE)
       ON CONFLICT (lecture_id, session_date) DO UPDATE SET
         class_code = EXCLUDED.class_code,
         code_active = TRUE
       RETURNING id, lecture_id, session_date::text, class_code, code_active, finalized_at`,
      [lectureId, sessionDate, newCode]
    );
    const row = res.rows[0];
    return {
      id: row.id,
      lectureId: row.lecture_id,
      sessionDate: row.session_date,
      classCode: row.class_code,
      codeActive: row.code_active,
      finalizedAt: row.finalized_at ? row.finalized_at.toISOString() : null,
    };
  }

  const existing = await query<{
    id: string;
    lecture_id: string;
    session_date: string;
    class_code: string;
    code_active: boolean;
    finalized_at: Date | null;
  }>(
    `SELECT id, lecture_id, session_date::text, class_code, code_active, finalized_at
     FROM lecture_sessions
     WHERE lecture_id = $1 AND session_date = $2`,
    [lectureId, sessionDate]
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    return {
      id: row.id,
      lectureId: row.lecture_id,
      sessionDate: row.session_date,
      classCode: row.class_code,
      codeActive: row.code_active,
      finalizedAt: row.finalized_at ? row.finalized_at.toISOString() : null,
    };
  }

  const newCode = generateClassCode();
  const inserted = await query<{
    id: string;
    lecture_id: string;
    session_date: string;
    class_code: string;
    code_active: boolean;
    finalized_at: Date | null;
  }>(
    `INSERT INTO lecture_sessions (lecture_id, session_date, class_code, code_active)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (lecture_id, session_date) DO UPDATE SET lecture_id = EXCLUDED.lecture_id
     RETURNING id, lecture_id, session_date::text, class_code, code_active, finalized_at`,
    [lectureId, sessionDate, newCode]
  );
  const row = inserted.rows[0];
  return {
    id: row.id,
    lectureId: row.lecture_id,
    sessionDate: row.session_date,
    classCode: row.class_code,
    codeActive: row.code_active,
    finalizedAt: row.finalized_at ? row.finalized_at.toISOString() : null,
  };
}

/**
 * Automatically closes any lectures scheduled today (Asia/Karachi) whose end_time has passed,
 * marking unmarked students with approved leave as 'Leave' and all other unmarked students as 'Absent'.
 */
export async function finalizeClosedLectures(lectureIdFilter?: string): Promise<number> {
  const now = getKarachiNow();
  const params: unknown[] = [now.dayOfWeek];
  let filterSql = '';
  if (lectureIdFilter) {
    params.push(lectureIdFilter);
    filterSql = ` AND l.id = $2`;
  }

  const lecturesRes = await query<{
    id: string;
    class_id: string;
    subject_id: string;
    days_of_week: number[];
    start_time: string;
    end_time: string;
    early_checkin_minutes: number;
    grace_minutes: number;
  }>(
    `SELECT l.id, l.class_id, l.subject_id, l.days_of_week, l.start_time::text, l.end_time::text,
            l.early_checkin_minutes, l.grace_minutes
     FROM lectures l
     LEFT JOIN lecture_sessions ls ON ls.lecture_id = l.id AND ls.session_date = $${params.length + 1}::date
     WHERE l.is_active = TRUE
       AND $1 = ANY(l.days_of_week)
       AND (ls.finalized_at IS NULL)${filterSql}`,
    [...params, now.dateStr]
  );

  let finalizedCount = 0;

  for (const lec of lecturesRes.rows) {
    const evaluation = evaluateLectureWindow({
      daysOfWeek: lec.days_of_week,
      startTime: lec.start_time,
      endTime: lec.end_time,
      earlyCheckinMinutes: lec.early_checkin_minutes,
      graceMinutes: lec.grace_minutes,
      now,
    });

    if (evaluation.status !== 'closed') continue;

    const affectedStudentIds: string[] = [];

    await withTransaction(async (client) => {
      const sessionCode = generateClassCode();
      const sessionRes = await client.query<{ id: string }>(
        `INSERT INTO lecture_sessions (lecture_id, session_date, class_code, code_active)
         VALUES ($1, $2::date, $3, FALSE)
         ON CONFLICT (lecture_id, session_date) DO UPDATE SET code_active = FALSE
         RETURNING id`,
        [lec.id, now.dateStr, sessionCode]
      );
      const sessionId = sessionRes.rows[0].id;

      // Mark approved-leave students as 'Leave'
      const leaveRes = await client.query<{ student_id: string }>(
        `INSERT INTO attendance_records
           (class_id, subject_id, lecture_id, session_id, student_id, attendance_date, status, method, liveness_verified, reason)
         SELECT s.class_id, $1, $2, $3, s.id, $4::date, 'Leave', 'approved_leave', FALSE, 'Approved leave request'
         FROM students s
         WHERE s.class_id = $5
           AND EXISTS (
             SELECT 1 FROM leave_requests lr
             WHERE lr.student_id = s.id
               AND lr.status = 'Approved'
               AND $4::date BETWEEN lr.start_date AND lr.end_date
           )
           AND NOT EXISTS (
             SELECT 1 FROM attendance_records ar
             WHERE ar.lecture_id = $2 AND ar.student_id = s.id AND ar.attendance_date = $4::date
           )
         ON CONFLICT (lecture_id, student_id, attendance_date) DO NOTHING
         RETURNING student_id`,
        [lec.subject_id, lec.id, sessionId, now.dateStr, lec.class_id]
      );
      leaveRes.rows.forEach((r) => affectedStudentIds.push(r.student_id));

      // Mark remaining unmarked students as 'Absent'
      const absentRes = await client.query<{ student_id: string }>(
        `INSERT INTO attendance_records
           (class_id, subject_id, lecture_id, session_id, student_id, attendance_date, status, method, liveness_verified, reason)
         SELECT s.class_id, $1, $2, $3, s.id, $4::date, 'Absent', 'auto_absent', FALSE, 'Unmarked after lecture close'
         FROM students s
         WHERE s.class_id = $5
           AND NOT EXISTS (
             SELECT 1 FROM attendance_records ar
             WHERE ar.lecture_id = $2 AND ar.student_id = s.id AND ar.attendance_date = $4::date
           )
         ON CONFLICT (lecture_id, student_id, attendance_date) DO NOTHING
         RETURNING student_id`,
        [lec.subject_id, lec.id, sessionId, now.dateStr, lec.class_id]
      );
      absentRes.rows.forEach((r) => affectedStudentIds.push(r.student_id));

      await client.query(
        `UPDATE lecture_sessions SET finalized_at = NOW(), code_active = FALSE WHERE id = $1`,
        [sessionId]
      );
    });

    finalizedCount++;
    if (affectedStudentIds.length > 0) {
      await syncLowAttendanceNotifications(affectedStudentIds);
    }
  }

  return finalizedCount;
}

/**
 * Evaluates student attendance percentage (excluding approved Leave from denominator)
 * and records an in-app notification if below 75%.
 */
export async function syncLowAttendanceNotifications(studentIds?: string[]): Promise<void> {
  const now = getKarachiNow();
  const params: unknown[] = [];
  let filterSql = '';
  if (studentIds && studentIds.length > 0) {
    params.push(studentIds);
    filterSql = `WHERE s.id = ANY($1::uuid[])`;
  }

  const res = await query<{
    student_id: string;
    student_name: string;
    registration_number: string;
    class_id: string;
    class_code: string;
    present_count: string;
    late_count: string;
    absent_count: string;
  }>(
    `SELECT
       s.id AS student_id,
       s.name AS student_name,
       s.registration_number,
       s.class_id,
       c.code AS class_code,
       COUNT(ar.id) FILTER (WHERE ar.status = 'Present')::text AS present_count,
       COUNT(ar.id) FILTER (WHERE ar.status = 'Late')::text AS late_count,
       COUNT(ar.id) FILTER (WHERE ar.status = 'Absent')::text AS absent_count
     FROM students s
     JOIN classes c ON c.id = s.class_id
     LEFT JOIN attendance_records ar ON ar.student_id = s.id
     ${filterSql}
     GROUP BY s.id, s.name, s.registration_number, s.class_id, c.code`,
    params
  );

  for (const row of res.rows) {
    const present = Number(row.present_count);
    const late = Number(row.late_count);
    const absent = Number(row.absent_count);
    const totalCounted = present + late + absent; // Approved Leave strictly excluded
    if (totalCounted === 0) continue;

    const pct = ((present + late) / totalCounted) * 100;
    if (pct < 75) {
      const dedupKey = `low_att:${row.student_id}:${now.dateStr}`;
      const pctText = pct.toFixed(1);
      await query(
        `INSERT INTO notifications (type, title, message, class_id, student_id, target_role, dedup_key)
         VALUES ('low_attendance', $1, $2, $3, $4, 'all', $5)
         ON CONFLICT (dedup_key) DO UPDATE SET
           message = EXCLUDED.message`,
        [
          `Low Attendance Warning: ${row.student_name}`,
          `${row.student_name} (${row.registration_number}, ${row.class_code}) is at ${pctText}% attendance (${present + late}/${totalCounted} counted lectures, excluding approved leave).`,
          row.class_id,
          row.student_id,
          dedupKey,
        ]
      );
    }
  }
}

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  if (neutralized.includes(',') || neutralized.includes('"') || neutralized.includes('\n')) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}
