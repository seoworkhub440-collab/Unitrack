export type UserRole = 'admin' | 'teacher';
export type Department = 'Data Science' | 'Artificial Intelligence';
export type AttendanceStatus = 'Present' | 'Late' | 'Absent' | 'Leave';
export type LeaveStatus = 'Pending' | 'Approved' | 'Rejected';
export type LectureWindowStatus = 'not_open' | 'present' | 'late' | 'closed' | 'not_scheduled';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department: Department | null;
  isActive: boolean;
  createdAt: string;
}

export interface ClassItem {
  id: string;
  department: Department;
  semester: number;
  code: string;
  studentCount?: number;
  subjectCount?: number;
}

export interface SubjectItem {
  id: string;
  classId: string;
  department: Department;
  semester: number;
  classCode: string;
  code: string;
  name: string;
  teacherId: string | null;
  teacherName: string | null;
  creditHours: number;
  createdAt: string;
}

export interface TeacherItem {
  id: string;
  name: string;
  email: string;
  department: Department | null;
  isActive: boolean;
  subjectCount: number;
  lectureCount: number;
  createdAt: string;
}

export interface StudentItem {
  id: string;
  classId: string;
  department: Department;
  semester: number;
  classCode: string;
  name: string;
  registrationNumber: string;
  email: string | null;
  descriptorCount: number;
  consentGiven: boolean;
  consentAt: string;
  createdAt: string;
  stats?: {
    present: number;
    late: number;
    absent: number;
    leave: number;
    totalCounted: number;
    percentage: number | null;
  };
}

export interface LectureItem {
  id: string;
  classId: string;
  department: Department;
  semester: number;
  classCode: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  earlyCheckinMinutes: number;
  graceMinutes: number;
  room: string | null;
  isActive: boolean;
  todayStatus?: LectureWindowStatus;
  todayCode?: string | null;
  todaySessionId?: string | null;
  todayCodeActive?: boolean;
  markedCount?: number;
  enrolledCount?: number;
  finalizedAt?: string | null;
}

export interface AttendanceRecord {
  id: string;
  classId: string;
  department: Department;
  semester: number;
  classCode: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  lectureId: string;
  studentId: string;
  studentName: string;
  registrationNumber: string;
  attendanceDate: string;
  status: AttendanceStatus;
  method: string;
  livenessVerified: boolean;
  livenessChallenge: string | null;
  matchDistance: number | null;
  reason: string | null;
  markedByName: string | null;
  markedAt: string;
}

export interface LeaveRequestItem {
  id: string;
  studentId: string;
  studentName: string;
  registrationNumber: string;
  classId: string;
  department: Department;
  semester: number;
  classCode: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: LeaveStatus;
  faceVerified: boolean;
  livenessChallenge: string | null;
  reviewedByName: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  type: 'leave_request' | 'low_attendance';
  title: string;
  message: string;
  classId: string | null;
  studentId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLogItem {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface DashboardSummary {
  serverTimeKarachi: string;
  serverDateKarachi: string;
  totals: {
    students: number;
    teachers: number;
    subjects: number;
    classes: number;
    todayLectures: number;
    pendingLeaves: number;
    unreadNotifications: number;
    lowAttendanceStudents: number;
    presentToday: number;
    lateToday: number;
    absentToday: number;
    leaveToday: number;
  };
  classBreakdown: Array<{
    classId: string;
    classCode: string;
    department: Department;
    semester: number;
    studentCount: number;
    present: number;
    late: number;
    absent: number;
    leave: number;
    attendancePercentage: number | null;
  }>;
  todayLectures: LectureItem[];
}
