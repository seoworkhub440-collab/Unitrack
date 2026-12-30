import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { formatTime12Hour, formatWindowStatusLabel } from '../../lib/format';
import type { DashboardSummary } from '../../types';
import type { PortalSection } from '../../components/PortalLayout';

export function OverviewTab({
  data,
  onNavigate,
}: {
  data: DashboardSummary;
  onNavigate: (section: PortalSection) => void;
}) {
  const activeBreakdown = data.classBreakdown.filter(
    (c) => c.studentCount > 0 || c.present + c.late + c.absent + c.leave > 0
  );

  return (
    <div className="space-y-8">
      {/* Totals Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-[#475569]">Enrolled Students</p>
          <p className="text-3xl font-bold text-[#0B1F3A] mt-2 tabular-nums">{data.totals.students}</p>
          <p className="text-xs text-[#475569] mt-1">{data.totals.classes} active class cohort(s)</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-[#475569]">Today’s Lectures</p>
          <p className="text-3xl font-bold text-[#0B1F3A] mt-2 tabular-nums">{data.totals.todayLectures}</p>
          <p className="text-xs text-[#475569] mt-1">{data.totals.subjects} assigned subject(s)</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-[#475569]">Pending Leave Requests</p>
          <p className="text-3xl font-bold text-[#B45309] mt-2 tabular-nums">{data.totals.pendingLeaves}</p>
          <button
            type="button"
            onClick={() => onNavigate('leaves')}
            className="text-xs font-medium text-[#0F766E] hover:underline mt-1"
          >
            Review queue
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-[#475569]">Below 75% Attendance</p>
          <p className="text-3xl font-bold text-[#B91C1C] mt-2 tabular-nums">
            {data.totals.lowAttendanceStudents}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('notifications')}
            className="text-xs font-medium text-[#0F766E] hover:underline mt-1"
          >
            View alerts ({data.totals.unreadNotifications} unread)
          </button>
        </div>
      </div>

      {/* Today's Status Summary Row */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-2 sm:grid-cols-4 gap-6 text-sm tabular-nums">
        <div>
          <p className="text-xs text-[#475569]">Present today</p>
          <p className="text-2xl font-semibold text-[#15803D] mt-1">{data.totals.presentToday}</p>
        </div>
        <div>
          <p className="text-xs text-[#475569]">Late today</p>
          <p className="text-2xl font-semibold text-[#B45309] mt-1">{data.totals.lateToday}</p>
        </div>
        <div>
          <p className="text-xs text-[#475569]">Absent today</p>
          <p className="text-2xl font-semibold text-[#B91C1C] mt-1">{data.totals.absentToday}</p>
        </div>
        <div>
          <p className="text-xs text-[#475569]">Approved leave today</p>
          <p className="text-2xl font-semibold text-[#1D4ED8] mt-1">{data.totals.leaveToday}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
        {/* Today's Lectures */}
        <section className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#0B1F3A]">Today’s Scheduled Lectures</h2>
              <p className="text-xs text-[#475569] mt-0.5 tabular-nums">{data.serverDateKarachi} · Asia/Karachi</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('timetable')}
              className="text-xs font-medium text-[#0F766E] hover:underline whitespace-nowrap"
            >
              Full timetable
            </button>
          </div>

          {data.todayLectures.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#475569] border border-dashed border-slate-200 rounded-lg">
              No lectures are scheduled for today. Configure lectures inside the Timetable tab.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {data.todayLectures.map((lec) => {
                const statusMeta = formatWindowStatusLabel(lec.todayStatus);
                return (
                  <div key={lec.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-semibold text-[#0B1F3A] truncate">
                        {lec.subjectCode} — {lec.subjectName}
                      </p>
                      <p className="text-xs text-[#475569] tabular-nums">
                        {lec.classCode} · {formatTime12Hour(lec.startTime)} – {formatTime12Hour(lec.endTime)}
                        {lec.room ? ` · Room ${lec.room}` : ''}
                      </p>
                      <p className={`text-xs font-medium ${statusMeta.colorClass}`}>
                        {statusMeta.label} · {lec.markedCount ?? 0}/{lec.enrolledCount ?? 0} recorded
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <span className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-semibold ${statusMeta.colorClass} bg-slate-100`}>
                        {statusMeta.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Class-wise Chart */}
        <section className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[#0B1F3A]">Class-Wise Attendance Distribution</h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Cumulative records grouped by class cohort. Approved leave is excluded from percentages.
            </p>
          </div>

          {activeBreakdown.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#475569] border border-dashed border-slate-200 rounded-lg">
              No student enrollments or attendance records exist yet. Enroll students to populate class charts.
            </div>
          ) : (
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activeBreakdown} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="classCode" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="present" name="Present" fill="#15803D" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="late" name="Late" fill="#B45309" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="absent" name="Absent" fill="#B91C1C" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="leave" name="Leave" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
