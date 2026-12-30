import React, { useEffect, useState } from 'react';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import { formatDateTimeShort } from '../../lib/format';
import type { ActivityLogItem } from '../../types';

export function ActivityLogsTab() {
  const [logs, setLogs] = useState<ActivityLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    apiRequest<{ logs: ActivityLogItem[] }>('/api/activity-logs')
      .then((res) => setLogs(res.logs))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load activity log.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <p className="text-sm text-[#475569]">
        Chronological record of authentication events, enrollment updates, manual attendance entries, leave reviews, and schedule changes.
      </p>

      {error && <AlertBanner tone="error" message={error} />}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8FAFC] border-b border-slate-200 text-xs font-semibold text-[#475569]">
              <tr>
                <th className="px-5 py-3.5">Timestamp</th>
                <th className="px-5 py-3.5">Actor</th>
                <th className="px-5 py-3.5">Action</th>
                <th className="px-5 py-3.5">Details</th>
                <th className="px-5 py-3.5">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-[#475569]">Loading audit log...</td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-[#475569]">No activity recorded yet.</td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 text-xs text-[#475569] tabular-nums whitespace-nowrap">
                      {formatDateTimeShort(l.createdAt)}
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-[#0B1F3A] text-xs">{l.actorName}</p>
                      <p className="text-xs text-[#64748B] capitalize">{l.actorRole}</p>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-[#0F766E]">
                      {l.action.replace(/_/g, ' ')}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#475569] max-w-sm truncate">
                      {l.details ? JSON.stringify(l.details) : '—'}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-[#64748B] whitespace-nowrap">
                      {l.ipAddress || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
