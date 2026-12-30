import type { AttendanceStatus, LectureWindowStatus, LeaveStatus } from '../types';

export const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function formatDays(days: number[]): string {
  return [...days]
    .sort((a, b) => a - b)
    .map((d) => DAY_LABELS[d] ?? String(d))
    .join(', ');
}

export function formatTime12Hour(timeStr: string): string {
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatDateTimeShort(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

export function formatWindowStatusLabel(status?: LectureWindowStatus): {
  label: string;
  colorClass: string;
} {
  switch (status) {
    case 'present':
      return { label: 'Open (Present)', colorClass: 'text-[#15803D]' };
    case 'late':
      return { label: 'Open (Late)', colorClass: 'text-[#B45309]' };
    case 'not_open':
      return { label: 'Not Open Yet', colorClass: 'text-[#475569]' };
    case 'closed':
      return { label: 'Closed', colorClass: 'text-[#B91C1C]' };
    default:
      return { label: 'Not Scheduled Today', colorClass: 'text-[#64748B]' };
  }
}

export function getAttendanceColorClass(status: AttendanceStatus): string {
  switch (status) {
    case 'Present':
      return 'text-[#15803D]';
    case 'Late':
      return 'text-[#B45309]';
    case 'Absent':
      return 'text-[#B91C1C]';
    case 'Leave':
      return 'text-[#1D4ED8]';
  }
}

export function getLeaveColorClass(status: LeaveStatus): string {
  switch (status) {
    case 'Approved':
      return 'text-[#15803D]';
    case 'Rejected':
      return 'text-[#B91C1C]';
    case 'Pending':
      return 'text-[#B45309]';
  }
}
