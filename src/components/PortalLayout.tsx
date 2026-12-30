import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  BookOpen,
  CalendarClock,
  ClipboardCheck,
  CalendarOff,
  FileBarChart2,
  Bell,
  History,
  Settings,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types';

export type PortalSection =
  | 'overview'
  | 'students'
  | 'academics'
  | 'timetable'
  | 'attendance'
  | 'leaves'
  | 'reports'
  | 'notifications'
  | 'logs'
  | 'settings';

interface NavEntry {
  id: PortalSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavEntry[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'students', label: 'Students', icon: Users },
  { id: 'academics', label: 'Subjects & Faculty', icon: BookOpen, adminOnly: true },
  { id: 'timetable', label: 'Timetable', icon: CalendarClock },
  { id: 'attendance', label: 'Attendance Records', icon: ClipboardCheck },
  { id: 'leaves', label: 'Leave Requests', icon: CalendarOff },
  { id: 'reports', label: 'Reports & Export', icon: FileBarChart2 },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'logs', label: 'Activity Log', icon: History, adminOnly: true },
  { id: 'settings', label: 'Account Settings', icon: Settings },
];

export function PortalLayout({
  user,
  activeSection,
  onSelectSection,
  unreadCount,
  serverTimeKarachi,
  onLogout,
  children,
}: {
  user: AuthUser;
  activeSection: PortalSection;
  onSelectSection: (section: PortalSection) => void;
  unreadCount: number;
  serverTimeKarachi: string;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const visibleItems = NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin');
  const activeLabel = visibleItems.find((i) => i.id === activeSection)?.label || 'Overview';

  const sidebarContent = (
    <div className="h-full flex flex-col bg-[#0B1F3A] text-white">
      <div className="h-16 px-6 flex items-center justify-between border-b border-white/10">
        <Link to="/" className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight whitespace-nowrap">
          <span className="w-8 h-8 rounded-lg overflow-hidden bg-black border border-white/15 shrink-0 inline-flex items-center justify-center">
            <img
              src="/assets/aistudio/WhatsApp_Image_2026-12-30_at_9.07.19_PM_96bfaf4c.jpeg"
              alt="UniTrack logo"
              className="w-full h-full object-cover scale-[1.52]"
            />
          </span>
          <span>UniTrack</span>
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden p-1.5 text-slate-300 hover:text-white"
          aria-label="Close sidebar"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                setSidebarOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#0F766E] text-white'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'notifications' && unreadCount > 0 && (
                <span className="text-xs font-semibold tabular-nums text-[#CCFBF1]">
                  {unreadCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 space-y-3">
        <div className="text-xs">
          <p className="font-semibold text-white truncate">{user.name}</p>
          <p className="text-slate-300 truncate capitalize">
            {user.role}{user.department ? ` · ${user.department}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 border border-white/15 rounded-lg hover:bg-white/10 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0B1F3A]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 fixed inset-y-0 left-0 z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="w-64 shrink-0 h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/40"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 -ml-2 text-[#0B1F3A] hover:bg-slate-100 rounded-lg"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-[#475569] hidden sm:inline">Portal</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-semibold text-[#0B1F3A] truncate">{activeLabel}</h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {serverTimeKarachi && (
              <span className="hidden md:inline text-xs text-[#475569] tabular-nums whitespace-nowrap">
                {serverTimeKarachi}
              </span>
            )}
            <Link
              to="/attendance"
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E] transition-colors whitespace-nowrap shrink-0"
            >
              Public Attendance
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1400px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
