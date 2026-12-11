import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { authOptions } from '@/lib/auth';
import { allSchoolOverviews, personalAccounts } from '@/lib/schools/admin-data';
import { OwnerSchools } from './OwnerSchools';

export const dynamic = 'force-dynamic';

export default async function AdminSchoolsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/admin/login');
  const [schools, personal] = await Promise.all([allSchoolOverviews(), personalAccounts()]);
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' }) : '');
  return (
    <div className="min-h-screen bg-gray-100">
      <header className="bg-white shadow">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-6 sm:px-6 lg:px-8">
          <Link href="/admin" className="text-gray-500 hover:text-gray-700" aria-label="Back to admin"><ArrowLeft className="h-5 w-5" /></Link>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Schools</h1>
            <p className="text-sm text-gray-500">School accounts for the workspace at /schools. Counts only; no student work is shown here.</p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <OwnerSchools schools={schools} />

        <section className="mt-8 rounded-xl bg-white p-6 shadow">
          <h2 className="text-lg font-semibold text-gray-900">Personal accounts</h2>
          <p className="mt-1 text-sm text-gray-500">
            {personal.total} signed up · {personal.paying} bought a pack · ${personal.paidUsd.toFixed(2)} paid. Individuals who sign up at /account and buy checks in packs.
          </p>
          {personal.rows.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase text-gray-500">
                  <tr>
                    <th className="py-2 pr-6 font-medium">Email</th>
                    <th className="py-2 pr-6 font-medium">Signed up</th>
                    <th className="py-2 pr-6 font-medium">Last sign-in</th>
                    <th className="py-2 pr-6 text-right font-medium">Checks bought</th>
                    <th className="py-2 pr-6 text-right font-medium">Used</th>
                    <th className="py-2 text-right font-medium">Paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {personal.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-6 text-gray-900">{r.email}</td>
                      <td className="py-2 pr-6 text-gray-600">{day(r.createdAt)}</td>
                      <td className="py-2 pr-6 text-gray-600">{day(r.lastLoginAt)}</td>
                      <td className="py-2 pr-6 text-right tabular-nums">{r.bought}</td>
                      <td className="py-2 pr-6 text-right tabular-nums">{r.used}</td>
                      <td className="py-2 text-right tabular-nums">${r.paidUsd.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
