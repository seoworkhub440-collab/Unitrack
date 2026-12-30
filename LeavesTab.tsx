import React, { useState, useEffect, useCallback } from 'react';
import { Check, X } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import { getLeaveColorClass, formatDateTimeShort } from '../../lib/format';
import type { LeaveRequestItem } from '../../types';

export function LeavesTab({ onChanged }: { onChanged: () => Promise<void> }) {
  const [leaves, setLeaves] = useState<LeaveRequestItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [reviewTarget, setReviewTarget] = useState<{
    item: LeaveRequestItem;
    decision: 'Approved' | 'Rejected';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  const loadLeaves = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiRequest<{ leaves: LeaveRequestItem[] }>(`/api/leaves${qs}`);
      setLeaves(res.leaves);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load leave requests.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadLeaves();
  }, [loadLeaves]);

  async function confirmReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewTarget) return;
    const { item, decision } = reviewTarget;
    setBusyId(item.id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/leaves/${item.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, reviewNote: reviewNote.trim() || undefined }),
      });
      setNotice(`Leave request ${decision.toLowerCase()}.`);
      setReviewTarget(null);
      setReviewNote('');
      await loadLeaves();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update leave request.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
          {[
            { value: '', label: 'All' },
            { value: 'Pending', label: 'Pending' },
            { value: 'Approved', label: 'Approved' },
            { value: 'Rejected', label: 'Rejected' },
          ].map((tab) => (
            <button
              key={tab.label}
              type="button"
              onClick={() => setStatusFilter(tab.value)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                statusFilter === tab.value
                  ? 'bg-white text-[#0B1F3A] shadow-sm'
                  : 'text-[#475569] hover:text-[#0B1F3A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-[#475569]">
          Approved leave is automatically excluded from attendance percentage calculations.
        </p>
      </div>

      {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}
      {notice && <AlertBanner tone="success" message={notice} onDismiss={() => setNotice('')} />}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8FAFC] border-b border-slate-200 text-xs font-semibold text-[#475569]">
              <tr>
                <th className="px-5 py-3.5">Student &amp; Class</th>
                <th className="px-5 py-3.5">Date Range</th>
                <th className="px-5 py-3.5">Reason</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-[#475569]">Loading leave requests...</td>
                </tr>
              ) : leaves.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-[#475569]">No leave requests found.</td>
                </tr>
              ) : (
                leaves.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <p className="font-medium text-[#0B1F3A]">{l.studentName}</p>
                      <p className="text-xs text-[#64748B] font-mono">
                        {l.registrationNumber} · {l.classCode}
                      </p>
                    </td>
                    <td className="px-5 py-4 font-mono text-xs text-[#0B1F3A] whitespace-nowrap">
                      {l.startDate} → {l.endDate}
                    </td>
                    <td className="px-5 py-4 text-xs text-[#475569] max-w-sm">
                      <p>{l.reason}</p>
                      <p className="text-[#64748B] mt-1">
                        Face verified · Submitted {formatDateTimeShort(l.createdAt)}
                      </p>
                    </td>
                    <td className="px-5 py-4">
                      <p className={`text-xs font-semibold ${getLeaveColorClass(l.status)}`}>{l.status}</p>
                      {l.reviewedByName && (
                        <p className="text-xs text-[#64748B] mt-0.5">{l.reviewedByName}</p>
                      )}
                      {l.reviewNote && (
                        <p className="text-xs text-[#475569] mt-0.5 italic">“{l.reviewNote}”</p>
                      )}
                    </td>
                    <td className="px-5 py-4 text-right whitespace-nowrap">
                      {l.status === 'Pending' ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === l.id}
                            onClick={() => {
                              setReviewNote('');
                              setReviewTarget({ item: l, decision: 'Approved' });
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#15803D] rounded-lg hover:bg-[#166534] disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busyId === l.id}
                            onClick={() => {
                              setReviewNote('');
                              setReviewTarget({ item: l, decision: 'Rejected' });
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#B91C1C] border border-[#FECACA] rounded-lg hover:bg-red-50 disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-[#64748B]">Reviewed</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={Boolean(reviewTarget)}
        title={reviewTarget?.decision === 'Approved' ? 'Approve Leave Request' : 'Reject Leave Request'}
        onClose={() => setReviewTarget(null)}
      >
        {reviewTarget && (
          <form onSubmit={confirmReview} className="space-y-4">
            <p className="text-sm text-[#475569]">
              Confirm <strong className="text-[#0B1F3A]">{reviewTarget.decision.toLowerCase()}</strong> status for{' '}
              <strong className="text-[#0B1F3A]">{reviewTarget.item.studentName}</strong> ({reviewTarget.item.startDate} to {reviewTarget.item.endDate}).
            </p>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#475569]">Review note (optional)</label>
              <textarea
                rows={3}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Add any departmental remarks..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2 text-sm text-[#475569] border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === reviewTarget.item.id}
                className={`px-5 py-2 text-sm font-medium text-white rounded-lg disabled:opacity-50 ${
                  reviewTarget.decision === 'Approved' ? 'bg-[#15803D]' : 'bg-[#B91C1C]'
                }`}
              >
                Confirm {reviewTarget.decision}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
