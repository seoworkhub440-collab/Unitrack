import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Camera, Plus, Search, Eye, Pencil, Trash2, CheckCircle2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import {
  loadFaceModels,
  detectSingleFaceWithMetrics,
  describeCameraError,
} from '../../lib/faceEngine';
import { getAttendanceColorClass, getLeaveColorClass } from '../../lib/format';
import type { AttendanceStatus, ClassItem, LeaveStatus, StudentItem } from '../../types';

const ANGLES = ['Center (look straight)', 'Turn slightly left', 'Turn slightly right'] as const;

interface StudentProfileData {
  student: StudentItem;
  records: Array<{
    id: string;
    subjectCode: string;
    subjectName: string;
    attendanceDate: string;
    status: AttendanceStatus;
    method: string;
    reason: string | null;
    markedAt: string;
  }>;
  leaves: Array<{
    id: string;
    startDate: string;
    endDate: string;
    reason: string;
    status: LeaveStatus;
    reviewNote: string | null;
    createdAt: string;
  }>;
}

export function StudentsTab({
  isAdmin,
  classes,
  students,
  onRefresh,
}: {
  isAdmin: boolean;
  classes: ClassItem[];
  students: StudentItem[];
  onRefresh: () => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Enrollment / edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentItem | null>(null);
  const [form, setForm] = useState({
    name: '',
    registrationNumber: '',
    classId: classes[0]?.id || '',
    email: '',
    consentGiven: false,
  });
  const [descriptors, setDescriptors] = useState<number[][]>([]);
  const [capturing, setCapturing] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [camError, setCamError] = useState('');

  // Profile modal
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileData, setProfileData] = useState<StudentProfileData | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<StudentItem | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  // The <video> element only exists after cameraActive is true, so attach the stream here.
  useEffect(() => {
    const video = videoRef.current;
    if (cameraActive && video && streamRef.current) {
      video.srcObject = streamRef.current;
      video.play().catch(() => {});
    }
  }, [cameraActive]);

  const filtered = students.filter((s) => {
    if (classFilter && s.classId !== classFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        s.name.toLowerCase().includes(q) ||
        s.registrationNumber.toLowerCase().includes(q) ||
        s.classCode.toLowerCase().includes(q)
      );
    }
    return true;
  });

  function openEnroll() {
    setEditingStudent(null);
    setForm({
      name: '',
      registrationNumber: '',
      classId: classes[0]?.id || '',
      email: '',
      consentGiven: false,
    });
    setDescriptors([]);
    setCamError('');
    setModalOpen(true);
  }

  function openEdit(s: StudentItem) {
    setEditingStudent(s);
    setForm({
      name: s.name,
      registrationNumber: s.registrationNumber,
      classId: s.classId,
      email: s.email || '',
      consentGiven: true,
    });
    setDescriptors([]);
    setCamError('');
    setModalOpen(true);
  }

  function closeModal() {
    stopCamera();
    setModalOpen(false);
  }

  async function startCamera() {
    setCamError('');
    try {
      await loadFaceModels();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch (err) {
      setCamError(describeCameraError(err));
    }
  }

  async function captureAngle() {
    const video = videoRef.current;
    if (!video || !cameraActive) return;
    setCapturing(true);
    setCamError('');
    try {
      const sample = await detectSingleFaceWithMetrics(video);
      if (!sample) {
        setCamError('No face detected. Face the camera clearly in good lighting and try again.');
        return;
      }
      setDescriptors((prev) => [...prev, sample.descriptor]);
    } catch (err) {
      setCamError(err instanceof Error ? err.message : 'Unable to capture face descriptor.');
    } finally {
      setCapturing(false);
    }
  }

  async function saveStudent(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setCamError('');

    if (!editingStudent && descriptors.length < 3) {
      setCamError('Capture all 3 face angles (center, left, right) before enrolling the student.');
      return;
    }
    if (!editingStudent && !form.consentGiven) {
      setCamError('Confirm written biometric consent before enrolling.');
      return;
    }

    setSaving(true);
    try {
      if (editingStudent) {
        await apiRequest(`/api/students/${editingStudent.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: form.name,
            registrationNumber: form.registrationNumber,
            classId: form.classId,
            email: form.email || null,
            descriptors: descriptors.length >= 3 ? descriptors : undefined,
          }),
        });
        setNotice('Student profile updated.');
      } else {
        await apiRequest('/api/students', {
          method: 'POST',
          body: JSON.stringify({
            name: form.name,
            registrationNumber: form.registrationNumber,
            classId: form.classId,
            email: form.email || null,
            descriptors,
            consentGiven: true,
          }),
        });
        setNotice('Student enrolled with numeric face descriptors (no photos stored).');
      }
      closeModal();
      await onRefresh();
    } catch (err) {
      setCamError(err instanceof Error ? err.message : 'Unable to save student.');
    } finally {
      setSaving(false);
    }
  }

  async function openProfile(studentId: string) {
    setProfileOpen(true);
    setProfileLoading(true);
    setProfileData(null);
    try {
      const data = await apiRequest<StudentProfileData>(`/api/students/${studentId}`);
      setProfileData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student profile.');
      setProfileOpen(false);
    } finally {
      setProfileLoading(false);
    }
  }

  async function confirmDeleteStudent() {
    if (!pendingDelete) return;
    const s = pendingDelete;
    setPendingDelete(null);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/students/${s.id}`, { method: 'DELETE' });
      setNotice('Student and biometric descriptors permanently deleted.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete student.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row gap-3 flex-1 max-w-2xl">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or registration number..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All Classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.department} S{c.semester}
              </option>
            ))}
          </select>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={openEnroll}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E] transition-colors self-start md:self-auto whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Enroll Student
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
                <th className="px-5 py-3.5">Registration #</th>
                <th className="px-5 py-3.5">Student Name</th>
                <th className="px-5 py-3.5">Class</th>
                <th className="px-5 py-3.5 text-right">Angles</th>
                <th className="px-5 py-3.5 text-right">Attendance %</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-[#475569]">
                    {students.length === 0
                      ? 'No students enrolled yet.'
                      : 'No students match the current search or class filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const pct = s.stats?.percentage;
                  const pctColor =
                    pct === null || pct === undefined
                      ? 'text-[#64748B]'
                      : pct < 75
                        ? 'text-[#B91C1C]'
                        : 'text-[#15803D]';
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5 font-mono text-xs font-semibold text-[#0B1F3A]">
                        {s.registrationNumber}
                      </td>
                      <td className="px-5 py-3.5 font-medium text-[#0B1F3A]">{s.name}</td>
                      <td className="px-5 py-3.5 text-[#475569]">{s.classCode} · {s.department}</td>
                      <td className="px-5 py-3.5 text-right tabular-nums text-[#475569]">{s.descriptorCount}</td>
                      <td className={`px-5 py-3.5 text-right tabular-nums font-semibold ${pctColor}`}>
                        {pct === null || pct === undefined ? '—' : `${pct.toFixed(1)}%`}
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-1 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openProfile(s.id)}
                          aria-label={`View profile for ${s.name}`}
                          className="p-1.5 text-[#0F766E] hover:bg-[#CCFBF1]/50 rounded"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(s)}
                              aria-label={`Edit ${s.name}`}
                              className="p-1.5 text-[#475569] hover:text-[#0B1F3A] hover:bg-slate-100 rounded"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(s)}
                              aria-label={`Delete ${s.name}`}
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

      {/* Enroll / Edit Student Modal */}
      <Modal
        open={modalOpen}
        title={editingStudent ? 'Edit Student & Optional Face Re-Enrollment' : 'Enroll New Student'}
        onClose={closeModal}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={saveStudent} className="space-y-5">
          {camError && <AlertBanner tone="error" message={camError} onDismiss={() => setCamError('')} />}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Full name</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Registration number</label>
              <input
                type="text"
                required
                value={form.registrationNumber}
                onChange={(e) => setForm((p) => ({ ...p, registrationNumber: e.target.value.toUpperCase() }))}
                placeholder="e.g. 2026-UAM-5601"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Class cohort</label>
              <select
                required
                value={form.classId}
                onChange={(e) => setForm((p) => ({ ...p, classId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.department} (Sem {c.semester})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Email (optional)</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Multi-angle Face Capture */}
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-[#0B1F3A]">
                  Multi-Angle Face Descriptors {editingStudent ? '(Optional Update)' : '(Required: 3 angles)'}
                </p>
                <p className="text-xs text-[#475569]">
                  Only numeric 128-element descriptors are saved. Photos are never stored.
                </p>
              </div>
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startCamera}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E]"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Open Camera
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={capturing || descriptors.length >= 6}
                    onClick={captureAngle}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-[#0B1F3A] rounded-lg disabled:opacity-50"
                  >
                    {capturing
                      ? 'Capturing...'
                      : `Capture Angle ${Math.min(descriptors.length + 1, 3)}`}
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg text-[#475569]"
                  >
                    Stop
                  </button>
                </div>
              )}
            </div>

            {cameraActive && (
              <div className="aspect-[16/9] w-full rounded-lg overflow-hidden bg-[#0B1F3A] border border-slate-200">
                <video ref={videoRef} muted playsInline className="w-full h-full object-cover" />
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 text-xs">
              {ANGLES.map((label, idx) => {
                const done = idx < descriptors.length;
                return (
                  <div
                    key={label}
                    className={`p-2.5 rounded-lg border flex items-center gap-1.5 ${
                      done ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]' : 'border-slate-200 text-[#475569]'
                    }`}
                  >
                    {done && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                    <span className="truncate">{label}</span>
                  </div>
                );
              })}
            </div>

            {descriptors.length > 0 && (
              <button
                type="button"
                onClick={() => setDescriptors([])}
                className="text-xs text-[#B91C1C] hover:underline"
              >
                Reset captured angles ({descriptors.length})
              </button>
            )}
          </div>

          {!editingStudent && (
            <label className="flex items-start gap-2.5 text-xs text-[#475569] bg-[#F8FAFC] p-3.5 rounded-lg border border-slate-200">
              <input
                type="checkbox"
                required
                checked={form.consentGiven}
                onChange={(e) => setForm((p) => ({ ...p, consentGiven: e.target.checked }))}
                className="mt-0.5"
              />
              <span>
                The student has provided informed consent to enroll numeric facial descriptors solely for automated university attendance verification. No photographs will be retained, and descriptors will be permanently deleted upon student removal.
              </span>
            </label>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 text-sm text-[#475569] border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingStudent ? 'Save Changes' : 'Enroll Student'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Student Profile Modal */}
      <Modal
        open={profileOpen}
        title="Student Attendance Profile"
        onClose={() => setProfileOpen(false)}
        maxWidthClass="max-w-3xl"
      >
        {profileLoading || !profileData ? (
          <p className="text-sm text-[#475569] py-8 text-center">Loading student profile...</p>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-xl font-bold text-[#0B1F3A]">{profileData.student.name}</h3>
                <p className="text-sm text-[#475569] font-mono">
                  {profileData.student.registrationNumber} · {profileData.student.classCode} ({profileData.student.department})
                </p>
                {profileData.student.email && (
                  <p className="text-xs text-[#475569] mt-1">{profileData.student.email}</p>
                )}
              </div>
              <div className="text-right tabular-nums">
                <p className="text-xs text-[#475569]">Attendance (excl. Leave)</p>
                <p
                  className={`text-2xl font-bold ${
                    profileData.student.stats?.percentage != null && profileData.student.stats.percentage < 75
                      ? 'text-[#B91C1C]'
                      : 'text-[#15803D]'
                  }`}
                >
                  {profileData.student.stats?.percentage == null
                    ? '—'
                    : `${profileData.student.stats.percentage.toFixed(1)}%`}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-4 text-center tabular-nums text-xs">
              <div className="p-3 bg-[#F8FAFC] rounded-lg">
                <p className="text-[#475569]">Present</p>
                <p className="text-lg font-semibold text-[#15803D]">{profileData.student.stats?.present ?? 0}</p>
              </div>
              <div className="p-3 bg-[#F8FAFC] rounded-lg">
                <p className="text-[#475569]">Late</p>
                <p className="text-lg font-semibold text-[#B45309]">{profileData.student.stats?.late ?? 0}</p>
              </div>
              <div className="p-3 bg-[#F8FAFC] rounded-lg">
                <p className="text-[#475569]">Absent</p>
                <p className="text-lg font-semibold text-[#B91C1C]">{profileData.student.stats?.absent ?? 0}</p>
              </div>
              <div className="p-3 bg-[#F8FAFC] rounded-lg">
                <p className="text-[#475569]">Leave</p>
                <p className="text-lg font-semibold text-[#1D4ED8]">{profileData.student.stats?.leave ?? 0}</p>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-[#0B1F3A]">Recent Attendance Records</h4>
              {profileData.records.length === 0 ? (
                <p className="text-xs text-[#475569]">No attendance records yet.</p>
              ) : (
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                  {profileData.records.map((r) => (
                    <div key={r.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-[#475569]">{r.attendanceDate}</span>
                        <span className="mx-2 text-slate-300">·</span>
                        <span className="font-medium text-[#0B1F3A]">{r.subjectCode} {r.subjectName}</span>
                        {r.reason && <span className="block text-[#64748B] mt-0.5">Reason: {r.reason}</span>}
                      </div>
                      <span className={`font-semibold ${getAttendanceColorClass(r.status)}`}>{r.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-[#0B1F3A]">Leave Requests</h4>
              {profileData.leaves.length === 0 ? (
                <p className="text-xs text-[#475569]">No leave requests submitted.</p>
              ) : (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                  {profileData.leaves.map((l) => (
                    <div key={l.id} className="px-4 py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-[#0B1F3A]">{l.startDate} to {l.endDate}</p>
                        <p className="text-[#475569] mt-0.5">{l.reason}</p>
                      </div>
                      <span className={`font-semibold whitespace-nowrap ${getLeaveColorClass(l.status)}`}>
                        {l.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(pendingDelete)}
        title="Confirm Permanent Student Deletion"
        onClose={() => setPendingDelete(null)}
      >
        {pendingDelete && (
          <div className="space-y-4">
            <p className="text-sm text-[#475569] leading-relaxed">
              Permanently delete <strong className="text-[#0B1F3A]">{pendingDelete.name}</strong> ({pendingDelete.registrationNumber})? Their stored numeric face descriptors, attendance records, and leave requests will be permanently erased.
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
                onClick={confirmDeleteStudent}
                className="px-5 py-2 text-sm font-medium text-white bg-[#B91C1C] rounded-lg hover:bg-[#991B1B]"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
