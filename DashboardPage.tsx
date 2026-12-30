import React, { useState, useEffect, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import { PortalLayout, type PortalSection } from '../components/PortalLayout';
import { AlertBanner } from '../components/AlertBanner';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { OverviewTab } from './dashboard/OverviewTab';
import { StudentsTab } from './dashboard/StudentsTab';
import { AcademicsTab } from './dashboard/AcademicsTab';
import { TimetableTab } from './dashboard/TimetableTab';
import { AttendanceRecordsTab } from './dashboard/AttendanceRecordsTab';
import { LeavesTab } from './dashboard/LeavesTab';
import { ReportsTab } from './dashboard/ReportsTab';
import { NotificationsTab } from './dashboard/NotificationsTab';
import { ActivityLogsTab } from './dashboard/ActivityLogsTab';
import { SettingsTab } from './dashboard/SettingsTab';
import type {
  ClassItem,
  DashboardSummary,
  LectureItem,
  StudentItem,
  SubjectItem,
  TeacherItem,
} from '../types';

export function DashboardPage() {
  const { user, loading: authLoading, logout } = useAuth();
  const [section, setSection] = useState<PortalSection>('overview');

  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [teachers, setTeachers] = useState<TeacherItem[]>([]);
  const [lectures, setLectures] = useState<LectureItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const isAdmin = user?.role === 'admin';

  const loadAll = useCallback(async () => {
    if (!user) return;
    setError('');
    try {
      const [dashRes, classesRes, stuRes, subRes, lecRes, teacherRes] = await Promise.all([
        apiRequest<DashboardSummary>('/api/dashboard'),
        apiRequest<{ classes: ClassItem[] }>('/api/classes'),
        apiRequest<{ students: StudentItem[] }>('/api/students'),
        apiRequest<{ subjects: SubjectItem[] }>('/api/subjects'),
        apiRequest<{ lectures: LectureItem[] }>('/api/lectures'),
        user.role === 'admin'
          ? apiRequest<{ teachers: TeacherItem[] }>('/api/teachers')
          : Promise.resolve({ teachers: [] as TeacherItem[] }),
      ]);
      setDashboard(dashRes);
      setClasses(classesRes.classes);
      setStudents(stuRes.students);
      setSubjects(subRes.subjects);
      setLectures(lecRes.lectures);
      setTeachers(teacherRes.teachers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load portal data.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadAll();
    }
  }, [user, loadAll]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-[#475569]">
        Verifying session...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return (
    <PortalLayout
      user={user}
      activeSection={section}
      onSelectSection={setSection}
      unreadCount={dashboard?.totals.unreadNotifications ?? 0}
      serverTimeKarachi={dashboard?.serverTimeKarachi ?? ''}
      onLogout={logout}
    >
      <div className="space-y-6">
        {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}

        {loading || !dashboard ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-[#475569]">
            Loading university portal data...
          </div>
        ) : (
          <>
            {section === 'overview' && (
              <OverviewTab data={dashboard} onNavigate={setSection} />
            )}
            {section === 'students' && (
              <StudentsTab
                isAdmin={isAdmin}
                classes={classes}
                students={students}
                onRefresh={loadAll}
              />
            )}
            {section === 'academics' && isAdmin && (
              <AcademicsTab
                classes={classes}
                teachers={teachers}
                subjects={subjects}
                onRefresh={loadAll}
              />
            )}
            {section === 'timetable' && (
              <TimetableTab
                isAdmin={isAdmin}
                classes={classes}
                subjects={subjects}
                teachers={teachers}
                lectures={lectures}
                onRefresh={loadAll}
              />
            )}
            {section === 'attendance' && (
              <AttendanceRecordsTab
                classes={classes}
                lectures={lectures}
                students={students}
                serverDateKarachi={dashboard.serverDateKarachi}
                onRecordsChanged={loadAll}
              />
            )}
            {section === 'leaves' && <LeavesTab onChanged={loadAll} />}
            {section === 'reports' && <ReportsTab classes={classes} />}
            {section === 'notifications' && <NotificationsTab onChanged={loadAll} />}
            {section === 'logs' && isAdmin && <ActivityLogsTab />}
            {section === 'settings' && <SettingsTab user={user} />}
          </>
        )}
      </div>
    </PortalLayout>
  );
}
