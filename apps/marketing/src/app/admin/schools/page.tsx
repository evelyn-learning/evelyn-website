import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { authOptions } from '@/lib/auth';
import { allSchoolOverviews } from '@/lib/schools/admin-data';
import { OwnerSchools } from './OwnerSchools';

export const dynamic = 'force-dynamic';

export default async function AdminSchoolsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/admin/login');
  const schools = await allSchoolOverviews();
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
      </main>
    </div>
  );
}
