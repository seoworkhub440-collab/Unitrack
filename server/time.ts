export const KARACHI_TZ = 'Asia/Karachi';

export interface KarachiNow {
  dateStr: string;       // YYYY-MM-DD
  timeStr: string;       // HH:MM:SS
  shortTimeStr: string;  // HH:MM
  dayOfWeek: number;     // 0 (Sun) .. 6 (Sat)
  minutesSinceMidnight: number;
  isoTimestamp: string;  // Formatted display string in Asia/Karachi
}

export function getKarachiNow(reference: Date = new Date()): KarachiNow {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: KARACHI_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'short',
  });

  const parts = formatter.formatToParts(reference);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';

  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  let hour = Number(pick('hour'));
  if (hour === 24) hour = 0;
  const minute = Number(pick('minute'));
  const second = Number(pick('second'));
  const weekday = pick('weekday');

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  const ss = String(second).padStart(2, '0');

  return {
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${hh}:${mm}:${ss}`,
    shortTimeStr: `${hh}:${mm}`,
    dayOfWeek: weekdayMap[weekday] ?? 0,
    minutesSinceMidnight: hour * 60 + minute + second / 60,
    isoTimestamp: `${year}-${month}-${day} ${hh}:${mm}:${ss} PKT`,
  };
}

export function timeToMinutes(timeStr: string): number {
  const clean = timeStr.trim();
  const [hStr, mStr, sStr] = clean.split(':');
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  const s = Number(sStr ?? 0);
  return h * 60 + m + s / 60;
}

export function formatTime12Hour(timeStr: string): string {
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

export type WindowStatus = 'not_open' | 'present' | 'late' | 'closed' | 'not_scheduled';

export function evaluateLectureWindow(params: {
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  earlyCheckinMinutes: number;
  graceMinutes: number;
  now?: KarachiNow;
}): {
  status: WindowStatus;
  opensAtMinutes: number;
  graceEndsMinutes: number;
  endsAtMinutes: number;
} {
  const now = params.now ?? getKarachiNow();
  const start = timeToMinutes(params.startTime);
  const end = timeToMinutes(params.endTime);
  const opensAt = start - params.earlyCheckinMinutes;
  const graceEnds = start + params.graceMinutes;

  if (!params.daysOfWeek.includes(now.dayOfWeek)) {
    return { status: 'not_scheduled', opensAtMinutes: opensAt, graceEndsMinutes: graceEnds, endsAtMinutes: end };
  }

  const current = now.minutesSinceMidnight;

  if (current < opensAt) {
    return { status: 'not_open', opensAtMinutes: opensAt, graceEndsMinutes: graceEnds, endsAtMinutes: end };
  }
  if (current <= graceEnds && current <= end) {
    return { status: 'present', opensAtMinutes: opensAt, graceEndsMinutes: graceEnds, endsAtMinutes: end };
  }
  if (current <= end) {
    return { status: 'late', opensAtMinutes: opensAt, graceEndsMinutes: graceEnds, endsAtMinutes: end };
  }
  return { status: 'closed', opensAtMinutes: opensAt, graceEndsMinutes: graceEnds, endsAtMinutes: end };
}

export function timeRangesOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
  const a1 = timeToMinutes(startA);
  const a2 = timeToMinutes(endA);
  const b1 = timeToMinutes(startB);
  const b2 = timeToMinutes(endB);
  return a1 < b2 && b1 < a2;
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}
