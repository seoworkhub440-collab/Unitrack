import React, { useState } from 'react';
import { Plus, Pencil, Trash2, CheckSquare } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import { DAY_LABELS, formatDays, formatTime12Hour, formatWindowStatusLabel } from '../../lib/format';
import type { ClassItem, LectureItem, SubjectItem, TeacherItem } from '../../types';

export function TimetableTab({
  isAdmin,
  classes,
  subjects,
  teachers,
  lectures,
  onRefresh,
}: {
  isAdmin: boolean;
  classes: ClassItem[];
  subjects: SubjectItem[];
  teachers: TeacherItem[];
  lectures: LectureItem[];
  onRefresh: () => Promise<void>;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LectureItem | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<LectureItem | null>(null);

  const [form, setForm] = useState({
    classId: classes[0]?.id || '',
    subjectId: '',
    teacherId: '',
    daysOfWeek: [1, 3] as number[],
    startTime: '09:00',
    endTime: '10:40',
    earlyCheckinMinutes: 15,
    graceMinutes: 10,
    room: '',
    isActive: true,
  });

  const classSubjects = subjects.filter((s) => s.classId === form.classId);

  function openNew() {
    const defaultClassId = classes[0]?.id || '';
    const firstSub = subjects.find((s) => s.classId === defaultClassId);
    setEditing(null);
    setForm({
      classId: defaultClassId,
      subjectId: firstSub?.id || '',
      teacherId: firstSub?.teacherId || teachers[0]?.id || '',
      daysOfWeek: [1, 3],
      startTime: '09:00',
      endTime: '10:40',
      earlyCheckinMinutes: 15,
      graceMinutes: 10,
      room: '',
      isActive: true,
    });
    setError('');
    setModalOpen(true);
  }

  function openEdit(l: LectureItem) {
    setEditing(l);
    setForm({
      classId: l.classId,
      subjectId: l.subjectId,
      teacherId: l.teacherId,
      daysOfWeek: [...l.daysOfWeek],
      startTime: l.startTime.slice(0, 5),
      endTime: l.endTime.slice(0, 5),
      earlyCheckinMinutes: l.earlyCheckinMinutes,
      graceMinutes: l.graceMinutes,
      room: l.room || '',
      isActive: l.isActive,
    });
    setError('');
    setModalOpen(true);
  }

  function toggleDay(day: number) {
    setForm((prev) => {
      const exists = prev.daysOfWeek.includes(day);
      return {
        ...prev,
        daysOfWeek: exists
          ? prev.daysOfWeek.filter((d) => d !== day)
          : [...prev.daysOfWeek, day].sort((a, b) => a - b),
      };
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const payload = {
        ...form,
        earlyCheckinMinutes: Number(form.earlyCheckinMinutes),
        graceMinutes: Number(form.graceMinutes),
      };
      if (editing) {
        await apiRequest(`/api/lectures/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setNotice('Lecture schedule updated.');
      } else {
        await apiRequest('/api/lectures', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Lecture added to timetable.');
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save lecture.');
    }
  }

  async function confirmDeleteLecture() {
    if (!pendingDelete) return;
    const l = pendingDelete;
    setPendingDelete(null);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/lectures/${l.id}`, { method: 'DELETE' });
      setNotice('Lecture schedule deleted.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete lecture.');
    }
  }

  async function handleFinalize(id: string) {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/lectures/${id}/finalize`, { method: 'POST' });
      setNotice('Closed lecture finalized. Unmarked students without approved leave are recorded as Absent.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finalize lecture.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <p className="text-sm text-[#475569]">
          Timetable windows run on authoritative server time (<span className="font-medium text-[#0B1F3A]">Asia/Karachi</span>). Overlapping class or faculty schedules are prevented automatically.
        </p>
        {isAdmin && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E] self-start sm:self-auto whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Schedule Lecture
          </button>
        )}
      </div>

      {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}
      {notice && <AlertBanner tone="success" message={notice} onDismiss={() => setNotice('')} />}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8FAFC] border-b border-slate-200 text-xs font-semibold text-[#475569]">
              <tr>
                <th className="px-5 py-3.5">Class &amp; Subject</th>
                <th className="px-5 py-3.5">Faculty</th>
                <th className="px-5 py-3.5">Schedule &amp; Cutoffs</th>
                <th className="px-5 py-3.5">Today Status</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lectures.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-[#475569]">
                    No lectures scheduled yet.
                  </td>
                </tr>
              ) : (
                lectures.map((l) => {
                  const statusMeta = formatWindowStatusLabel(l.todayStatus);
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-4">
                        <p className="font-semibold text-[#0B1F3A]">{l.subjectCode} — {l.subjectName}</p>
                        <p className="text-xs text-[#475569] mt-0.5">
                          {l.classCode}{l.room ? ` · Room ${l.room}` : ''}
                        </p>
                      </td>
                      <td className="px-5 py-4 text-[#475569]">{l.teacherName}</td>
                      <td className="px-5 py-4 text-xs text-[#475569] tabular-nums space-y-0.5">
                        <p className="font-medium text-[#0B1F3A]">
                          {formatDays(l.daysOfWeek)} · {formatTime12Hour(l.startTime)} – {formatTime12Hour(l.endTime)}
                        </p>
                        <p>Early: {l.earlyCheckinMinutes}m · Grace: {l.graceMinutes}m</p>
                      </td>
                      <td className="px-5 py-4">
                        <p className={`text-xs font-semibold ${statusMeta.colorClass}`}>{statusMeta.label}</p>
                        <p className="text-xs text-[#64748B] tabular-nums mt-0.5">
                          {l.markedCount ?? 0}/{l.enrolledCount ?? 0} marked
                        </p>
                      </td>
                      <td className="px-5 py-4 text-right space-x-1 whitespace-nowrap">
                        {l.todayStatus === 'closed' && !l.finalizedAt && (
                          <button
                            type="button"
                            disabled={busyId === l.id}
                            onClick={() => handleFinalize(l.id)}
                            title="Finalize unmarked students as Absent"
                            className="p-1.5 text-[#B45309] hover:bg-amber-50 rounded"
                          >
                            <CheckSquare className="w-4 h-4" />
                          </button>
                        )}
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(l)}
                              aria-label="Edit lecture"
                              className="p-1.5 text-[#475569] hover:text-[#0B1F3A] hover:bg-slate-100 rounded"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(l)}
                              aria-label="Delete lecture"
                              className="p-1.5 text-[#B91C1C] hover:bg-red-50 rounded"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Lecture Modal */}
      <Modal
        open={modalOpen}
        title={editing ? 'Edit Lecture Schedule' : 'Schedule New Lecture'}
        onClose={() => setModalOpen(false)}
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {error && <AlertBanner tone="error" message={error} />}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Class</label>
              <select
                required
                value={form.classId}
                onChange={(e) => {
                  const cid = e.target.value;
                  const first = subjects.find((s) => s.classId === cid);
                  setForm((p) => ({
                    ...p,
                    classId: cid,
                    subjectId: first?.id || '',
                    teacherId: first?.teacherId || p.teacherId,
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.department} S{c.semester}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Subject</label>
              <select
                required
                value={form.subjectId}
                onChange={(e) => {
                  const sub = classSubjects.find((s) => s.id === e.target.value);
                  setForm((p) => ({
                    ...p,
                    subjectId: e.target.value,
                    teacherId: sub?.teacherId || p.teacherId,
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select subject</option>
                {classSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Assigned teacher</label>
              <select
                required
                value={form.teacherId}
                onChange={(e) => setForm((p) => ({ ...p, teacherId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select teacher</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Room (optional)</label>
              <input
                type="text"
                value={form.room}
                onChange={(e) => setForm((p) => ({ ...p, room: e.target.value }))}
                placeholder="e.g. Lab 204"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-[#475569]">Lecture days</span>
            <div className="flex flex-wrap gap-2">
              {DAY_LABELS.map((label, dayIdx) => {
                const selected = form.daysOfWeek.includes(dayIdx);
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => toggleDay(dayIdx)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      selected
                        ? 'bg-[#0F766E] border-[#0F766E] text-white'
                        : 'bg-white border-slate-300 text-[#475569] hover:border-[#0B1F3A]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Start time</label>
              <input
                type="time"
                required
                value={form.startTime}
                onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">End time</label>
              <input
                type="time"
                required
                value={form.endTime}
                onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Early (min)</label>
              <input
                type="number"
                min={0}
                max={120}
                value={form.earlyCheckinMinutes}
                onChange={(e) => setForm((p) => ({ ...p, earlyCheckinMinutes: Number(e.target.value) }))}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Grace (min)</label>
              <input
                type="number"
                min={0}
                max={60}
                value={form.graceMinutes}
                onChange={(e) => setForm((p) => ({ ...p, graceMinutes: Number(e.target.value) }))}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm text-[#475569] border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg">
              Save Lecture
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(pendingDelete)}
        title="Delete Lecture Schedule"
        onClose={() => setPendingDelete(null)}
      >
        {pendingDelete && (
          <div className="space-y-4">
            <p className="text-sm text-[#475569]">
              Delete the scheduled lecture for <strong className="text-[#0B1F3A]">{pendingDelete.subjectCode} — {pendingDelete.subjectName}</strong> ({pendingDelete.classCode})?
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-4 py-2 text-sm text-[#475569] border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteLecture}
                className="px-5 py-2 text-sm font-medium text-white bg-[#B91C1C] rounded-lg hover:bg-[#991B1B]"
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
