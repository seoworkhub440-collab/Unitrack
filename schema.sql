-- UniTrack - Smart University Face Attendance
-- PostgreSQL Schema (Neon compatible)
-- Run this script once in your Neon SQL Editor or via psql.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Staff accounts (Admin & Teacher)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'teacher')),
  department TEXT NULL CHECK (department IS NULL OR department IN ('Data Science', 'Artificial Intelligence')),
  failed_login_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Revocable server-side sessions (httpOnly cookie stores raw token; DB stores SHA-256 hash)
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- 3. Classes (Department + Semester 1-8)
CREATE TABLE IF NOT EXISTS classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department TEXT NOT NULL CHECK (department IN ('Data Science', 'Artificial Intelligence')),
  semester INT NOT NULL CHECK (semester BETWEEN 1 AND 8),
  code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (department, semester)
);

-- Seed the 16 canonical university classes (structural taxonomy only, zero demo users/records)
INSERT INTO classes (department, semester, code) VALUES
  ('Data Science', 1, 'DS-S1'),
  ('Data Science', 2, 'DS-S2'),
  ('Data Science', 3, 'DS-S3'),
  ('Data Science', 4, 'DS-S4'),
  ('Data Science', 5, 'DS-S5'),
  ('Data Science', 6, 'DS-S6'),
  ('Data Science', 7, 'DS-S7'),
  ('Data Science', 8, 'DS-S8'),
  ('Artificial Intelligence', 1, 'AI-S1'),
  ('Artificial Intelligence', 2, 'AI-S2'),
  ('Artificial Intelligence', 3, 'AI-S3'),
  ('Artificial Intelligence', 4, 'AI-S4'),
  ('Artificial Intelligence', 5, 'AI-S5'),
  ('Artificial Intelligence', 6, 'AI-S6'),
  ('Artificial Intelligence', 7, 'AI-S7'),
  ('Artificial Intelligence', 8, 'AI-S8')
ON CONFLICT (department, semester) DO NOTHING;

-- 4. Subjects linked to class and assigned teacher
CREATE TABLE IF NOT EXISTS subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  teacher_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  credit_hours INT NOT NULL DEFAULT 3 CHECK (credit_hours BETWEEN 1 AND 6),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (class_id, code)
);

CREATE INDEX IF NOT EXISTS idx_subjects_class_id ON subjects(class_id);
CREATE INDEX IF NOT EXISTS idx_subjects_teacher_id ON subjects(teacher_id);

-- 5. Students (stores ONLY numeric 128-d face descriptors, never photos)
CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  registration_number TEXT NOT NULL UNIQUE,
  email TEXT NULL,
  face_descriptors JSONB NOT NULL,
  consent_given BOOLEAN NOT NULL CHECK (consent_given = TRUE),
  consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_students_class_id ON students(class_id);
CREATE INDEX IF NOT EXISTS idx_students_reg ON students(registration_number);

-- 6. Weekly lecture timetable
CREATE TABLE IF NOT EXISTS lectures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  days_of_week INT[] NOT NULL CHECK (array_length(days_of_week, 1) >= 1),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  early_checkin_minutes INT NOT NULL DEFAULT 15 CHECK (early_checkin_minutes BETWEEN 0 AND 120),
  grace_minutes INT NOT NULL DEFAULT 10 CHECK (grace_minutes BETWEEN 0 AND 60),
  room TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_lectures_class_id ON lectures(class_id);
CREATE INDEX IF NOT EXISTS idx_lectures_teacher_id ON lectures(teacher_id);
CREATE INDEX IF NOT EXISTS idx_lectures_subject_id ON lectures(subject_id);

-- 7. Date-specific lecture sessions (holds teacher-displayed class code & close finalization)
CREATE TABLE IF NOT EXISTS lecture_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lecture_id UUID NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  session_date DATE NOT NULL,
  class_code TEXT NOT NULL,
  code_active BOOLEAN NOT NULL DEFAULT TRUE,
  finalized_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lecture_id, session_date)
);

CREATE INDEX IF NOT EXISTS idx_lecture_sessions_date ON lecture_sessions(session_date);

-- 8. Attendance records (strictly one record per student per lecture date)
CREATE TABLE IF NOT EXISTS attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  lecture_id UUID NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES lecture_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Present', 'Late', 'Absent', 'Leave')),
  method TEXT NOT NULL CHECK (method IN ('face', 'manual', 'auto_absent', 'approved_leave')),
  liveness_verified BOOLEAN NOT NULL DEFAULT FALSE,
  liveness_challenge TEXT NULL,
  match_distance REAL NULL,
  marked_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NULL,
  marked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lecture_id, student_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_class_date ON attendance_records(class_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_student ON attendance_records(student_id);
CREATE INDEX IF NOT EXISTS idx_attendance_subject ON attendance_records(subject_id);

-- 9. Student leave requests (verified via live face check before submission)
CREATE TABLE IF NOT EXISTS leave_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  face_verified BOOLEAN NOT NULL DEFAULT TRUE,
  liveness_challenge TEXT NULL,
  match_distance REAL NULL,
  reviewed_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  review_note TEXT NULL,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_class_status ON leave_requests(class_id, status);
CREATE INDEX IF NOT EXISTS idx_leave_requests_student_dates ON leave_requests(student_id, start_date, end_date);

-- 10. In-app notifications (leave requests & attendance below 75%)
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL CHECK (type IN ('leave_request', 'low_attendance')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  class_id UUID NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id UUID NULL REFERENCES students(id) ON DELETE CASCADE,
  related_id UUID NULL,
  target_role TEXT NOT NULL DEFAULT 'all' CHECK (target_role IN ('admin', 'teacher', 'all')),
  target_user_id UUID NULL REFERENCES users(id) ON DELETE CASCADE,
  dedup_key TEXT NULL UNIQUE,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC);

-- 11. Audit activity log
CREATE TABLE IF NOT EXISTS activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NULL,
  entity_id TEXT NULL,
  details JSONB NULL,
  ip_address TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON activity_logs(created_at DESC);

-- 12. Serverless-safe rate limiting table
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INT NOT NULL DEFAULT 1,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  blocked_until TIMESTAMPTZ NULL
);
