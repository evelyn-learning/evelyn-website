'use client';

import { useState } from 'react';

const input =
  'w-full rounded-lg border border-slate-300 px-3 py-2.5 text-slate-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200';

/** Sign-in without Google: an email address, then the six-digit code we send to it. */
export function EmailCodeSignIn() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const post = async (path: string, body: Record<string, string>) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'That did not go through. Please try again.');
        return false;
      }
      return true;
    } catch {
      setError('That did not go through. Please check your connection and try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (step === 'email') {
    return (
      <form
        className="space-y-3 text-left"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await post('/api/account/email/start', { email })) setStep('code');
        }}
      >
        <label htmlFor="account-email" className="block text-sm font-medium text-slate-700">Email address</label>
        <input id="account-email" type="email" required autoComplete="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="w-full rounded-xl border border-slate-300 bg-white px-6 py-3 font-semibold text-slate-800 transition hover:bg-slate-100 disabled:opacity-60">
          {busy ? 'Sending…' : 'Email me a sign-in code'}
        </button>
      </form>
    );
  }

  return (
    <form
      className="space-y-3 text-left"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await post('/api/account/email/verify', { email, code })) window.location.href = '/schools/app';
      }}
    >
      <p className="text-sm text-slate-600">
        We sent a six-digit code to <span className="font-medium text-slate-900">{email}</span>. It works for 15 minutes.
      </p>
      <label htmlFor="account-code" className="block text-sm font-medium text-slate-700">Sign-in code</label>
      <input
        id="account-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        autoFocus
        maxLength={6}
        pattern="[0-9]{6}"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        className={`${input} text-center text-2xl tracking-[0.4em]`}
      />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={busy || code.length !== 6} className="w-full rounded-xl bg-primary-600 px-6 py-3 font-semibold text-white transition hover:bg-primary-700 disabled:opacity-60">
        {busy ? 'Checking…' : 'Sign in'}
      </button>
      <button
        type="button"
        className="w-full text-sm font-medium text-primary-600 hover:underline"
        onClick={() => {
          setStep('email');
          setCode('');
          setError('');
        }}
      >
        Use a different address or send a new code
      </button>
    </form>
  );
}
