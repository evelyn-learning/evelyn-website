import { redirect } from 'next/navigation';
import { currentSchoolContext } from '@/lib/schools/session';
import { SchoolTool } from '@/components/schools/SchoolTool';

export default async function SchoolPlagiarismPage() {
  const ctx = await currentSchoolContext();
  if (!ctx) redirect('/schools');
  if (!ctx.school.tools.includes('plagiarism')) redirect(ctx.school.tools.includes('essay') ? '/schools/app/essay' : '/schools');
  return <SchoolTool tool="plagiarism" personal={ctx.school.plan === 'personal'} />;
}
