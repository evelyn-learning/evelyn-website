'use client';

export function SignOutButton({ to = '/schools' }: { to?: string }) {
  return (
    <button
      type="button"
      onClick={async () => {
        await fetch('/api/schools/signout', { method: 'POST' });
        // The tools keep the Google connection id in this browser; clear it
        // so the next person at this computer does not inherit it.
        try {
          localStorage.removeItem('plagiarism_teacher_id');
          localStorage.removeItem('plagiarism_teacher_email');
        } catch {
          /* storage blocked */
        }
        window.location.href = to;
      }}
      className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
    >
      Sign out
    </button>
  );
}
