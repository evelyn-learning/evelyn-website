import { redirect } from 'next/navigation';
import { currentSchoolContext } from '@/lib/schools/session';
import { SchoolTool } from '@/components/schools/SchoolTool';

export default async function SchoolEssayPage() {
  const ctx = await currentSchoolContext();
  if (!ctx) redirect('/schools');
  if (!ctx.school.tools.includes('essay')) redirect('/schools/app');
  return <SchoolTool tool="essay" />;
}
