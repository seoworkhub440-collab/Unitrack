import React, { useState } from 'react';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import type { AuthUser } from '../../types';

export function SettingsTab({ user }: { user: AuthUser }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setSuccess(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-xl space-y-8">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 text-sm">
        <h2 className="text-base font-semibold text-[#0B1F3A]">Account Profile</h2>
        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100">
          <span className="text-[#475569]">Name</span>
          <span className="col-span-2 font-medium text-[#0B1F3A]">{user.name}</span>
          <span className="text-[#475569]">Email</span>
          <span className="col-span-2 text-[#0B1F3A]">{user.email}</span>
          <span className="text-[#475569]">Role</span>
          <span className="col-span-2 capitalize font-medium text-[#0F766E]">{user.role}</span>
          {user.department && (
            <>
              <span className="text-[#475569]">Department</span>
              <span className="col-span-2 text-[#0B1F3A]">{user.department}</span>
            </>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[#0B1F3A]">Change Password</h2>
          <p className="text-xs text-[#475569] mt-0.5">
            Changing your password updates your bcrypt hash and signs out all other active sessions.
          </p>
        </div>

        {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}
        {success && <AlertBanner tone="success" message={success} onDismiss={() => setSuccess('')} />}

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[#475569]">Current password</label>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[#475569]">New password (minimum 10 characters)</label>
          <input
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[#475569]">Confirm new password</label>
          <input
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 text-sm font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] disabled:opacity-50"
        >
          {saving ? 'Updating...' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
