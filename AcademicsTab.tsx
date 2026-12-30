import React, { useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import type { ClassItem, Department, SubjectItem, TeacherItem } from '../../types';

export function AcademicsTab({
  classes,
  teachers,
  subjects,
  onRefresh,
}: {
  classes: ClassItem[];
  teachers: TeacherItem[];
  subjects: SubjectItem[];
  onRefresh: () => Promise<void>;
}) {
  const [view, setView] = useState<'subjects' | 'teachers'>('subjects');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'teacher'; item: TeacherItem }
    | { kind: 'subject'; item: SubjectItem }
    | null
  >(null);

  // Teacher modal state
  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<TeacherItem | null>(null);
  const [teacherForm, setTeacherForm] = useState({
    name: '',
    email: '',
    department: 'Data Science' as Department,
    password: '',
    isActive: true,
  });

  // Subject modal state
  const [subjectModalOpen, setSubjectModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<SubjectItem | null>(null);
  const [subjectForm, setSubjectForm] = useState({
    classId: classes[0]?.id || '',
    code: '',
    name: '',
    teacherId: '',
    creditHours: 3,
  });

  function openNewTeacher() {
    setEditingTeacher(null);
    setTeacherForm({ name: '', email: '', department: 'Data Science', password: '', isActive: true });
    setTeacherModalOpen(true);
  }

  function openEditTeacher(t: TeacherItem) {
    setEditingTeacher(t);
    setTeacherForm({
      name: t.name,
      email: t.email,
      department: t.department || 'Data Science',
      password: '',
      isActive: t.isActive,
    });
    setTeacherModalOpen(true);
  }

  async function saveTeacher(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      if (editingTeacher) {
        await apiRequest(`/api/teachers/${editingTeacher.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: teacherForm.name,
            email: teacherForm.email,
            department: teacherForm.department,
            isActive: teacherForm.isActive,
            newPassword: teacherForm.password || undefined,
          }),
        });
        setNotice('Faculty account updated.');
      } else {
        await apiRequest('/api/teachers', {
          method: 'POST',
          body: JSON.stringify({
            name: teacherForm.name,
            email: teacherForm.email,
            department: teacherForm.department,
            password: teacherForm.password,
          }),
        });
        setNotice('Faculty account created.');
      }
      setTeacherModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save faculty account.');
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    setError('');
    setNotice('');
    try {
      if (target.kind === 'teacher') {
        await apiRequest(`/api/teachers/${target.item.id}`, { method: 'DELETE' });
        setNotice('Faculty account deleted.');
      } else {
        await apiRequest(`/api/subjects/${target.item.id}`, { method: 'DELETE' });
        setNotice('Subject deleted.');
      }
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete record.');
    }
  }

  function openNewSubject() {
    setEditingSubject(null);
    setSubjectForm({
      classId: classes[0]?.id || '',
      code: '',
      name: '',
      teacherId: '',
      creditHours: 3,
    });
    setSubjectModalOpen(true);
  }

  function openEditSubject(s: SubjectItem) {
    setEditingSubject(s);
    setSubjectForm({
      classId: s.classId,
      code: s.code,
      name: s.name,
      teacherId: s.teacherId || '',
      creditHours: s.creditHours,
    });
    setSubjectModalOpen(true);
  }

  async function saveSubject(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const payload = {
        classId: subjectForm.classId,
        code: subjectForm.code,
        name: subjectForm.name,
        teacherId: subjectForm.teacherId || null,
        creditHours: Number(subjectForm.creditHours),
      };
      if (editingSubject) {
        await apiRequest(`/api/subjects/${editingSubject.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setNotice('Subject updated.');
      } else {
        await apiRequest('/api/subjects', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Subject added.');
      }
      setSubjectModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save subject.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setView('subjects')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors ${
              view === 'subjects' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-[#475569] hover:text-[#0B1F3A]'
            }`}
          >
            Subjects ({subjects.length})
          </button>
          <button
            type="button"
            onClick={() => setView('teachers')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors ${
              view === 'teachers' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-[#475569] hover:text-[#0B1F3A]'
            }`}
          >
            Faculty ({teachers.length})
          </button>
        </div>

        <button
          type="button"
          onClick={view === 'subjects' ? openNewSubject : openNewTeacher}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E] transition-colors self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          {view === 'subjects' ? 'Add Subject' : 'Add Teacher'}
        </button>
      </div>

      {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}
      {notice && <AlertBanner tone="success" message={notice} onDismiss={() => setNotice('')} />}

      {view === 'subjects' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8FAFC] border-b border-slate-200 text-xs font-semibold text-[#475569]">
                <tr>
                  <th className="px-5 py-3.5">Code</th>
                  <th className="px-5 py-3.5">Subject Name</th>
                  <th className="px-5 py-3.5">Class</th>
                  <th className="px-5 py-3.5">Assigned Faculty</th>
                  <th className="px-5 py-3.5 text-right">Credits</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {subjects.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-[#475569]">
                      No subjects added yet. Click “Add Subject” to configure curriculum courses.
                    </td>
                  </tr>
                ) : (
                  subjects.map((sub) => (
                    <tr key={sub.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5 font-mono text-xs font-semibold text-[#0B1F3A]">{sub.code}</td>
                      <td className="px-5 py-3.5 font-medium text-[#0B1F3A]">{sub.name}</td>
                      <td className="px-5 py-3.5 text-[#475569]">{sub.classCode} · {sub.department}</td>
                      <td className="px-5 py-3.5 text-[#475569]">{sub.teacherName || 'Unassigned'}</td>
                      <td className="px-5 py-3.5 text-right tabular-nums text-[#475569]">{sub.creditHours}</td>
                      <td className="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditSubject(sub)}
                          aria-label={`Edit ${sub.name}`}
                          className="p-1.5 text-[#475569] hover:text-[#0B1F3A] hover:bg-slate-100 rounded"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ kind: 'subject', item: sub })}
                          aria-label={`Delete ${sub.name}`}
                          className="p-1.5 text-[#B91C1C] hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8FAFC] border-b border-slate-200 text-xs font-semibold text-[#475569]">
                <tr>
                  <th className="px-5 py-3.5">Faculty Name</th>
                  <th className="px-5 py-3.5">Email</th>
                  <th className="px-5 py-3.5">Department</th>
                  <th className="px-5 py-3.5 text-right">Subjects</th>
                  <th className="px-5 py-3.5 text-right">Lectures</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {teachers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-[#475569]">
                      No faculty accounts exist yet. Click “Add Teacher” to provision accounts.
                    </td>
                  </tr>
                ) : (
                  teachers.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5 font-medium text-[#0B1F3A]">{t.name}</td>
                      <td className="px-5 py-3.5 text-[#475569]">{t.email}</td>
                      <td className="px-5 py-3.5 text-[#475569]">{t.department || 'General'}</td>
                      <td className="px-5 py-3.5 text-right tabular-nums text-[#475569]">{t.subjectCount}</td>
                      <td className="px-5 py-3.5 text-right tabular-nums text-[#475569]">{t.lectureCount}</td>
                      <td className={`px-5 py-3.5 text-xs font-semibold ${t.isActive ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
                        {t.isActive ? 'Active' : 'Inactive'}
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditTeacher(t)}
                          aria-label={`Edit ${t.name}`}
                          className="p-1.5 text-[#475569] hover:text-[#0B1F3A] hover:bg-slate-100 rounded"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ kind: 'teacher', item: t })}
                          aria-label={`Delete ${t.name}`}
                          className="p-1.5 text-[#B91C1C] hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Teacher Modal */}
      <Modal
        open={teacherModalOpen}
        title={editingTeacher ? 'Edit Faculty Account' : 'Add Faculty Account'}
        onClose={() => setTeacherModalOpen(false)}
      >
        <form onSubmit={saveTeacher} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">Full name</label>
            <input
              type="text"
              required
              value={teacherForm.name}
              onChange={(e) => setTeacherForm((p) => ({ ...p, name: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">Email address</label>
            <input
              type="email"
              required
              value={teacherForm.email}
              onChange={(e) => setTeacherForm((p) => ({ ...p, email: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">Department</label>
            <select
              value={teacherForm.department}
              onChange={(e) => setTeacherForm((p) => ({ ...p, department: e.target.value as Department }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Data Science">Data Science</option>
              <option value="Artificial Intelligence">Artificial Intelligence</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">
              {editingTeacher ? 'Reset password (optional, min 10 characters)' : 'Temporary password (min 10 characters)'}
            </label>
            <input
              type="password"
              required={!editingTeacher}
              minLength={teacherForm.password ? 10 : undefined}
              value={teacherForm.password}
              onChange={(e) => setTeacherForm((p) => ({ ...p, password: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          {editingTeacher && (
            <label className="flex items-center gap-2 text-sm text-[#0B1F3A]">
              <input
                type="checkbox"
                checked={teacherForm.isActive}
                onChange={(e) => setTeacherForm((p) => ({ ...p, isActive: e.target.checked }))}
              />
              Account active
            </label>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setTeacherModalOpen(false)}
              className="px-4 py-2 text-sm text-[#475569] border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg">
              Save Faculty
            </button>
          </div>
        </form>
      </Modal>

      {/* Subject Modal */}
      <Modal
        open={subjectModalOpen}
        title={editingSubject ? 'Edit Subject' : 'Add Subject'}
        onClose={() => setSubjectModalOpen(false)}
      >
        <form onSubmit={saveSubject} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">Class cohort</label>
            <select
              required
              value={subjectForm.classId}
              onChange={(e) => setSubjectForm((p) => ({ ...p, classId: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.department}, Semester {c.semester}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Subject code</label>
              <input
                type="text"
                required
                placeholder="e.g. GE-309"
                value={subjectForm.code}
                onChange={(e) => setSubjectForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Credit hours</label>
              <input
                type="number"
                min={1}
                max={6}
                required
                value={subjectForm.creditHours}
                onChange={(e) => setSubjectForm((p) => ({ ...p, creditHours: Number(e.target.value) }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">Subject title</label>
            <input
              type="text"
              required
              placeholder="e.g. Statistical Inference"
              value={subjectForm.name}
              onChange={(e) => setSubjectForm((p) => ({ ...p, name: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">Assigned faculty member</label>
            <select
              value={subjectForm.teacherId}
              onChange={(e) => setSubjectForm((p) => ({ ...p, teacherId: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Unassigned</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.email})
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setSubjectModalOpen(false)}
              className="px-4 py-2 text-sm text-[#475569] border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg">
              Save Subject
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(pendingDelete)}
        title={pendingDelete?.kind === 'teacher' ? 'Remove Faculty Account' : 'Delete Subject'}
        onClose={() => setPendingDelete(null)}
      >
        {pendingDelete && (
          <div className="space-y-4">
            <p className="text-sm text-[#475569] leading-relaxed">
              {pendingDelete.kind === 'teacher'
                ? `Remove faculty account "${pendingDelete.item.name}"? Assigned lectures must be reassigned or removed first.`
                : `Delete subject "${pendingDelete.item.code} — ${pendingDelete.item.name}" and its linked lecture schedule?`}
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
                onClick={confirmDelete}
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
