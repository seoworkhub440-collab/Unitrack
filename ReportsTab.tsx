import React, { useState, useEffect, useCallback } from 'react';
import { Download, FileText } from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AlertBanner } from '../../components/AlertBanner';
import { apiRequest } from '../../lib/api';
import type { ClassItem } from '../../types';

interface ReportResponse {
  period: 'daily' | 'weekly' | 'monthly';
  fromDate: string;
  toDate: string;
  summary: Array<{
    studentId: string;
    studentName: string;
    registrationNumber: string;
    classCode: string;
    department: string;
    semester: number;
    present: number;
    late: number;
    absent: number;
    leave: number;
    counted: number;
    percentage: number | null;
  }>;
  trend: Array<{
    date: string;
    present: number;
    late: number;
    absent: number;
    leave: number;
  }>;
  records: Array<{
    attendanceDate: string;
    classCode: string;
    subjectCode: string;
    subjectName: string;
    studentName: string;
    registrationNumber: string;
    status: string;
    method: string;
    reason: string | null;
  }>;
}

export function ReportsTab({ classes }: { classes: ClassItem[] }) {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [classId, setClassId] = useState('');
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ period });
      if (classId) qs.set('classId', classId);
      const data = await apiRequest<ReportResponse>(`/api/reports?${qs.toString()}`);
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate attendance report.');
    } finally {
      setLoading(false);
    }
  }, [period, classId]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  async function handleExportCsv() {
    setError('');
    try {
      const qs = new URLSearchParams({ period });
      if (classId) qs.set('classId', classId);
      const res = await fetch(`/api/reports/export/csv?${qs.toString()}`, {
        credentials: 'include',
        headers: { 'X-Requested-With': 'UniTrack' },
      });
      if (!res.ok) {
        throw new Error('Unable to export CSV report.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `unitrack-${period}-report.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export CSV report.');
    }
  }

  function handleExportPdf() {
    if (!report) return;
    const doc = new jsPDF({ orientation: 'landscape' });

    doc.setFillColor(11, 31, 58); // #0B1F3A Navy
    doc.rect(0, 0, doc.internal.pageSize.getWidth(), 24, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.text('UniTrack — University Attendance Report', 14, 15);

    doc.setTextColor(71, 85, 105);
    doc.setFontSize(9);
    doc.text(
      `Period: ${report.period.toUpperCase()} (${report.fromDate} to ${report.toDate})   |   Approved leave is excluded from attendance percentage.`,
      14,
      32
    );

    autoTable(doc, {
      startY: 38,
      head: [['Reg #', 'Student Name', 'Class', 'Present', 'Late', 'Absent', 'Leave (Excl.)', 'Counted', 'Attendance %']],
      body: report.summary.map((s) => [
        s.registrationNumber,
        s.studentName,
        s.classCode,
        String(s.present),
        String(s.late),
        String(s.absent),
        String(s.leave),
        String(s.counted),
        s.percentage === null ? '—' : `${s.percentage.toFixed(1)}%`,
      ]),
      headStyles: { fillColor: [15, 118, 110], textColor: 255 },
      styles: { fontSize: 8.5, cellPadding: 3 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    doc.save(`unitrack-${report.period}-${report.fromDate}-to-${report.toDate}.pdf`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-4 py-1.5 text-xs font-medium capitalize rounded-md transition-colors ${
                  period === p ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-[#475569] hover:text-[#0B1F3A]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <select
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All Accessible Classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.department} S{c.semester}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!report || report.records.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#0B1F3A] border border-slate-300 bg-white rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            disabled={!report || report.summary.length === 0}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#132f57] disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {error && <AlertBanner tone="error" message={error} onDismiss={() => setError('')} />}

      {report && (
        <p className="text-xs text-[#475569] tabular-nums">
          Report window: {report.fromDate} through {report.toDate} · Formula: (Present + Late) ÷ (Present + Late + Absent). Approved Leave is excluded.
        </p>
      )}

      {/* Trend Line Chart */}
      {report && report.trend.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-[#0B1F3A]">Daily Attendance Trend</h2>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={report.trend} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="present" name="Present" stroke="#15803D" strokeWidth={2} />
                <Line type="monotone" dataKey="late" name="Late" stroke="#B45309" strokeWidth={2} />
                <Line type="monotone" dataKey="absent" name="Absent" stroke="#B91C1C" strokeWidth={2} />
                <Line type="monotone" dataKey="leave" name="Leave" stroke="#1D4ED8" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Summary Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8FAFC] border-b border-slate-200 text-xs font-semibold text-[#475569]">
              <tr>
                <th className="px-5 py-3.5">Registration #</th>
                <th className="px-5 py-3.5">Student</th>
                <th className="px-5 py-3.5">Class</th>
                <th className="px-5 py-3.5 text-right text-[#15803D]">Present</th>
                <th className="px-5 py-3.5 text-right text-[#B45309]">Late</th>
                <th className="px-5 py-3.5 text-right text-[#B91C1C]">Absent</th>
                <th className="px-5 py-3.5 text-right text-[#1D4ED8]">Leave</th>
                <th className="px-5 py-3.5 text-right">Attendance %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-[#475569]">Generating report...</td>
                </tr>
              ) : !report || report.summary.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-[#475569]">
                    No attendance records exist for this reporting period.
                  </td>
                </tr>
              ) : (
                report.summary.map((row) => (
                  <tr key={row.studentId} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 font-mono text-xs font-semibold text-[#0B1F3A]">{row.registrationNumber}</td>
                    <td className="px-5 py-3.5 font-medium text-[#0B1F3A]">{row.studentName}</td>
                    <td className="px-5 py-3.5 text-[#475569]">{row.classCode}</td>
                    <td className="px-5 py-3.5 text-right tabular-nums">{row.present}</td>
                    <td className="px-5 py-3.5 text-right tabular-nums">{row.late}</td>
                    <td className="px-5 py-3.5 text-right tabular-nums">{row.absent}</td>
                    <td className="px-5 py-3.5 text-right tabular-nums">{row.leave}</td>
                    <td
                      className={`px-5 py-3.5 text-right tabular-nums font-semibold ${
                        row.percentage === null
                          ? 'text-[#64748B]'
                          : row.percentage < 75
                            ? 'text-[#B91C1C]'
                            : 'text-[#15803D]'
                      }`}
                    >
                      {row.percentage === null ? '—' : `${row.percentage.toFixed(1)}%`}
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
