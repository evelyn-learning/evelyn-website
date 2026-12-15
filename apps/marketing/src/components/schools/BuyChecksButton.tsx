'use client';

import { useState } from 'react';

/** Sends a personal account to the payment page for one pack. */
export function BuyChecksButton({ label, className }: { label: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <span className="inline-flex flex-col items-center gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            const res = await fetch('/api/account/checkout', { method: 'POST' });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data?.url) {
              window.location.href = data.url;
              return;
            }
            setError(data?.error || 'Payment is not available right now. Please try again later.');
          } catch {
            setError('Please check your connection and try again.');
          }
          setBusy(false);
        }}
        className={className ?? 'rounded-xl bg-primary-600 px-6 py-3 font-semibold text-white transition hover:bg-primary-700 disabled:opacity-60'}
      >
        {busy ? 'Opening payment…' : label}
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}
