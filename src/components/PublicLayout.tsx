import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';

function UniTrackMark() {
  return (
    <span className="w-9 h-9 rounded-lg overflow-hidden bg-black border border-slate-200/80 shrink-0 inline-flex items-center justify-center">
      <img
        src="/assets/aistudio/WhatsApp_Image_2026-12-30_at_9.07.19_PM_96bfaf4c.jpeg"
        alt="UniTrack logo"
        className="w-full h-full object-cover scale-[1.52]"
      />
    </span>
  );
}

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const isHome = location.pathname === '/';

  const navLinks = [
    { to: '/attendance', label: 'Mark Attendance' },
    { to: '/leave', label: 'Leave Request' },
    { to: isHome ? '#contact' : '/#contact', label: 'Contact Us', isAnchor: isHome },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0B1F3A]">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200/90">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand mark & wordmark */}
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#0B1F3A] whitespace-nowrap shrink-0"
          >
            <UniTrackMark />
            <span>UniTrack</span>
          </Link>

          {/* Zone 2: Minimal single-line navigation */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]">
            {navLinks.map((item) =>
              item.isAnchor ? (
                <a
                  key={item.label}
                  href={item.to}
                  className="hover:text-[#0B1F3A] transition-colors whitespace-nowrap shrink-0"
                >
                  {item.label}
                </a>
              ) : (
                <Link
                  key={item.label}
                  to={item.to}
                  className={`transition-colors whitespace-nowrap shrink-0 ${
                    location.pathname === item.to
                      ? 'text-[#0F766E] font-semibold'
                      : 'hover:text-[#0B1F3A]'
                  }`}
                >
                  {item.label}
                </Link>
              )
            )}
          </nav>

          {/* Zone 3: Single primary staff action */}
          <div className="hidden md:flex items-center shrink-0">
            <Link
              to="/login"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] transition-colors whitespace-nowrap shrink-0"
            >
              Portal Sign In
            </Link>
          </div>

          <button
            type="button"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileMenuOpen((o) => !o)}
            className="md:hidden p-2 text-[#0B1F3A] hover:bg-slate-100 rounded-lg"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden bg-white border-t border-slate-200 px-6 py-4 space-y-2">
            <Link
              to="/attendance"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm font-medium text-[#0B1F3A]"
            >
              Mark Attendance
            </Link>
            <Link
              to="/leave"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm font-medium text-[#0B1F3A]"
            >
              Student Leave Request
            </Link>
            <Link
              to="/login"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm font-medium text-[#0F766E]"
            >
              Faculty &amp; Admin Portal
            </Link>
            <a
              href={isHome ? '#contact' : '/#contact'}
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm font-medium text-[#475569]"
            >
              Contact Us
            </a>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="bg-white border-t border-slate-200">
        <div className="max-w-6xl mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#475569]">
          <p>© {new Date().getFullYear()} UniTrack</p>
          <p>Data Science &amp; Artificial Intelligence · Asia/Karachi</p>
        </div>
      </footer>
    </div>
  );
}
