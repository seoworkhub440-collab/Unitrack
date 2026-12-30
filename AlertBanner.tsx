import React from 'react';

export function AlertBanner({
  tone = 'error',
  title,
  message,
  onDismiss,
}: {
  tone?: 'error' | 'success' | 'info' | 'warning';
  title?: string;
  message: string;
  onDismiss?: () => void;
}) {
  const styles = {
    error: 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]',
    success: 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]',
    info: 'bg-[#F0FDFA] border-[#99F6E4] text-[#115E59]',
    warning: 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]',
  }[tone];

  return (
    <div role="alert" className={`flex items-start justify-between gap-4 border px-4 py-3 text-sm rounded-lg ${styles}`}>
      <div className="min-w-0">
        {title && <p className="font-semibold mb-0.5">{title}</p>}
        <p className="leading-relaxed">{message}</p>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-medium underline underline-offset-2 shrink-0 hover:opacity-80"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}
