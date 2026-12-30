import React, { useState, useEffect, useCallback } from 'react';
import { Plus } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import { getAttendanceColorClass, formatDateTimeShort } from '../../lib/format';
import type { AttendanceRecord, AttendanceStatus, ClassItem, LectureItem, StudentItem } from '../../types';

export function AttendanceRecordsTab({
  classes,
  lectures,
  students,
  serverDateKarachi,
  onRecordsChanged,
}: {
  classes: ClassItem[];
  lectures: LectureItem[];
  students: StudentItem[];
  serverDateKarachi: string;
  onRecordsChanged: () => Promise<void>;
}) {
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [filters, setFilters] = useState({
    classId: '',
    status: '',
    fromDate: '',
    toDate: '',
    search: '',
  });

  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    lectureId: lectures[0]?.id || '',
    studentId: '',
    attendanceDate: serverDateKarachi || '',
    status: 'Present' as AttendanceStatus,
    reason: '',
  });
  const [saving, setSaving] = useState(false);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (filters.classId) qs.set('classId', filters.classId);
      if (filters.status) qs.set('status', filters.status);
      if (filters.fromDate) qs.set('fromDate', filters.fromDate);
      if (filters.toDate) qs.set('toDate', filters.toDate);
      if (filters.search.trim()) qs.set('search', filters.search.trim());
      const res = await apiRequest<{ records: AttendanceRecord[] }>(`/api/attendance?${qs.toString()}`);
      setRecords(res.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load attendance records.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  const selectedLecture = lectures.find((l) => l.id === manualForm.lectureId);
  const eligibleStudents = selectedLecture
    ? students.filter((s) => s.classId === selectedLecture.classId)
    : [];

  async function saveManual(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/attendance/manual', {
        method: 'POST',
        body: JSON.stringify(manualForm),
      });
      setManualOpen(false);
      setNotice('Manual attendance record saved and logged.');
      setManualForm((p) => ({ ...p, reason: '' }));
      await loadRecords();
      await onRecordsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save manual attendance.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 flex-1">
          <input
            type="search"
            placeholder="Name or reg #..."
            value={filters.search}
            onChange={(e) => setFilters((p) => ({ ...p, search: e.target.value }))}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          />
          <select
            value={filters.classId}
            onChange={(e) => setFilters((p) => ({ ...p, classId: e.target.value }))}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All Classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>{c.code} · {c.department} S{c.semester}</option>
            ))}
          </select>
          <select
            value={filters.status}
            onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value }))}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All Statuses</option>
            <option value="Present">Present</option>
            <option value="Late">Late</option>
            <option value="Absent">Absent</option>
            <option value="Leave">Leave</option>
          </select>
          <input
            type="date"
            value={filters.fromDate}
            onChange={(e) => setFilters((p) => ({ ...p, fromDate: e.target.value }))}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          />
          <input
            type="date"
            value={filters.toDate}
            onChange={(e) => setFilters((p) => ({ ...p, toDate: e.target.value }))}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          />
        </div>

        <button
          type="button"
          disabled={lectures.length === 0}
          onClick={() => {
            const firstLec = lectures[0];
            const firstStu = firstLec ? students.find((s) => s.classId === firstLec.classId) : undefined;
            setManualForm({
              lectureId: firstLec?.id || '',
              studentId: firstStu?.id || '',
              attendanceDate: serverDateKarachi || '',
              status: 'Present',
              reason: '',
            });
            setManualOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] disabled:opacity-50 whitespace-nowrap self-start lg:self-auto"
        >
          <Plus className="w-4 h-4" />
          Manual Entry
        </button>
      </div>

      {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}
      {notice && <AlertBanner tone="success" message={notice} onDismiss={() => setNotice('')} />}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8FAFC] border-b border-slate-200 text-xs font-semibold text-[#475569]">
              <tr>
                <th className="px-5 py-3.5">Date</th>
                <th className="px-5 py-3.5">Student</th>
                <th className="px-5 py-3.5">Class &amp; Subject</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5">Method &amp; Reason</th>
                <th className="px-5 py-3.5">Recorded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-[#475569]">Loading attendance records...</td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-[#475569]">
                    No attendance records match your filters.
                  </td>
                </tr>
              ) : (
                records.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 font-mono text-xs text-[#0B1F3A] whitespace-nowrap">{r.attendanceDate}</td>
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-[#0B1F3A]">{r.studentName}</p>
                      <p className="text-xs font-mono text-[#64748B]">{r.registrationNumber}</p>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#475569]">
                      <p className="font-medium text-[#0B1F3A]">{r.subjectCode} — {r.subjectName}</p>
                      <p>{r.classCode}</p>
                    </td>
                    <td className={`px-5 py-3.5 text-xs font-semibold ${getAttendanceColorClass(r.status)}`}>
                      {r.status}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#475569]">
                      <p className="capitalize">{r.method.replace('_', ' ')}{r.markedByName ? ` · ${r.markedByName}` : ''}</p>
                      {r.reason && <p className="text-[#64748B] mt-0.5">{r.reason}</p>}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#64748B] tabular-nums whitespace-nowrap">
                      {formatDateTimeShort(r.markedAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Manual Attendance Modal */}
      <Modal
        open={manualOpen}
        title="Manual Attendance Entry"
        onClose={() => setManualOpen(false)}
      >
        <form onSubmit={saveManual} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">Lecture</label>
            <select
              required
              value={manualForm.lectureId}
              onChange={(e) => {
                const lec = lectures.find((l) => l.id === e.target.value);
                const firstStu = lec ? students.find((s) => s.classId === lec.classId) : undefined;
                setManualForm((p) => ({
                  ...p,
                  lectureId: e.target.value,
                  studentId: firstStu?.id || '',
                }));
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {lectures.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.classCode} · {l.subjectCode} — {l.subjectName}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">Student</label>
            <select
              required
              value={manualForm.studentId}
              onChange={(e) => setManualForm((p) => ({ ...p, studentId: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Select enrolled student</option>
              {eligibleStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.registrationNumber} — {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Date</label>
              <input
                type="date"
                required
                value={manualForm.attendanceDate}
                onChange={(e) => setManualForm((p) => ({ ...p, attendanceDate: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Status</label>
              <select
                required
                value={manualForm.status}
                onChange={(e) => setManualForm((p) => ({ ...p, status: e.target.value as AttendanceStatus }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Present">Present</option>
                <option value="Late">Late</option>
                <option value="Absent">Absent</option>
                <option value="Leave">Leave</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">
              Required reason (recorded in audit log)
            </label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={manualForm.reason}
              onChange={(e) => setManualForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="Explain why attendance is being entered or adjusted manually."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              className="px-4 py-2 text-sm text-[#475569] border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Manual Entry'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
