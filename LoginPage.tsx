import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { AlertBanner } from '../components/AlertBanner';
import { useAuth } from '../context/AuthContext';

export function LoginPage() {
  const { user, health, login, setupFirstAdmin, refreshAuth } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupName, setSetupName] = useState('');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) {
      navigate('/dashboard', { replace: true });
    }
  }, [user, navigate]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFirstAdminSetup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await setupFirstAdmin(setupName, setupEmail, setupPassword);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create initial administrator account.');
    } finally {
      setSubmitting(false);
    }
  }

  const dbDisconnected = health && !health.databaseConnected;
  const showSetupForm = Boolean(health?.canClaimFirstAdmin);

  return (
    <PublicLayout>
      <div className="max-w-lg mx-auto px-6 py-16 sm:py-24">
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="w-11 h-11 rounded-xl overflow-hidden bg-black border border-slate-200 shrink-0 inline-flex items-center justify-center">
                <img
                  src="/assets/aistudio/WhatsApp_Image_2026-12-30_at_9.07.19_PM_96bfaf4c.jpeg"
                  alt="UniTrack logo"
                  className="w-full h-full object-cover scale-[1.52]"
                />
              </span>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E]">
                <Lock className="w-3.5 h-3.5" />
                <span>Faculty &amp; Administration</span>
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B1F3A]">
              {showSetupForm ? 'Create Initial Administrator' : 'Sign in to UniTrack'}
            </h1>
            <p className="text-sm text-[#475569] leading-relaxed">
              {showSetupForm
                ? 'No administrator account exists in the database yet. Complete this one-time setup or set ADMIN_EMAIL and ADMIN_PASSWORD in your environment variables.'
                : 'Authorized administrators and faculty members sign in with their university account credentials.'}
            </p>
          </div>

          {dbDisconnected && (
            <AlertBanner
              tone="warning"
              title="Database connection required"
              message="Set DATABASE_URL to your Neon PostgreSQL connection string and execute schema.sql before signing in. You may optionally configure ADMIN_EMAIL and ADMIN_PASSWORD in environment variables."
            />
          )}

          {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}

          {showSetupForm ? (
            <form onSubmit={handleFirstAdminSetup} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="setup-name" className="block text-sm font-medium text-[#0B1F3A]">
                  Full name
                </label>
                <input
                  id="setup-name"
                  type="text"
                  required
                  minLength={2}
                  value={setupName}
                  onChange={(e) => setSetupName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-[#0F766E]"
                  placeholder="System Administrator"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="setup-email" className="block text-sm font-medium text-[#0B1F3A]">
                  Administrator email
                </label>
                <input
                  id="setup-email"
                  type="email"
                  required
                  value={setupEmail}
                  onChange={(e) => setSetupEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-[#0F766E]"
                  placeholder="admin@university.edu"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="setup-password" className="block text-sm font-medium text-[#0B1F3A]">
                  Password (minimum 10 characters)
                </label>
                <input
                  id="setup-password"
                  type="password"
                  required
                  minLength={10}
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-[#0F766E]"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] disabled:opacity-60 transition-colors"
              >
                {submitting ? 'Creating Account...' : 'Create Administrator Account'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="block text-sm font-medium text-[#0B1F3A]">
                  Email address
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-[#0F766E]"
                  placeholder="faculty@university.edu"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="login-password" className="block text-sm font-medium text-[#0B1F3A]">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-[#0F766E]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || Boolean(dbDisconnected)}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>

              {dbDisconnected && (
                <button
                  type="button"
                  onClick={() => refreshAuth()}
                  className="w-full py-2 text-xs font-medium text-[#0F766E] hover:underline"
                >
                  Retry database connection check
                </button>
              )}
            </form>
          )}

          <div className="pt-4 border-t border-slate-200 flex items-center justify-between text-xs text-[#475569]">
            <span>Students do not need an account.</span>
            <Link to="/attendance" className="text-[#0F766E] font-medium hover:underline">
              Mark Attendance
            </Link>
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}
