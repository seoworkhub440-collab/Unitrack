import React, { useState, useEffect, useCallback } from 'react';
import { CheckCheck } from 'lucide-react';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import { formatDateTimeShort } from '../../lib/format';
import type { NotificationItem } from '../../types';

export function NotificationsTab({ onChanged }: { onChanged: () => Promise<void> }) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/notifications');
      setItems(res.notifications);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  async function markRead(id: string) {
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
      await loadNotifications();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update notification.');
    }
  }

  async function markAllRead() {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      await loadNotifications();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark notifications read.');
    }
  }

  const unread = items.filter((i) => !i.isRead).length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-[#475569]">
          Alerts for new student leave requests and enrolled students whose attendance falls below 75%.
        </p>
        {unread > 0 && (
          <button
            type="button"
            onClick={markAllRead}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#0B1F3A] border border-slate-300 bg-white rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Mark all read ({unread})
          </button>
        )}
      </div>

      {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {loading ? (
          <p className="p-10 text-center text-sm text-[#475569]">Loading notifications...</p>
        ) : items.length === 0 ? (
          <p className="p-10 text-center text-sm text-[#475569]">No notifications at this time.</p>
        ) : (
          items.map((n) => (
            <div
              key={n.id}
              className={`p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                n.isRead ? 'bg-white' : 'bg-[#F0FDFA]'
              }`}
            >
              <div className="space-y-1">
                <p
                  className={`text-xs font-semibold ${
                    n.type === 'low_attendance' ? 'text-[#B91C1C]' : 'text-[#1D4ED8]'
                  }`}
                >
                  {n.type === 'low_attendance' ? 'Low Attendance Alert' : 'Leave Request'}
                  <span className="text-slate-300 mx-2">·</span>
                  <span className="text-[#64748B] font-normal tabular-nums">{formatDateTimeShort(n.createdAt)}</span>
                </p>
                <p className="text-sm font-semibold text-[#0B1F3A]">{n.title}</p>
                <p className="text-sm text-[#475569]">{n.message}</p>
              </div>
              {!n.isRead && (
                <button
                  type="button"
                  onClick={() => markRead(n.id)}
                  className="text-xs font-medium text-[#0F766E] hover:underline shrink-0"
                >
                  Mark read
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
