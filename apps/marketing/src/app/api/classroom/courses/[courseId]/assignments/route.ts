import { NextRequest, NextResponse } from 'next/server';
import { listAssignments } from '@/lib/google/classroom-client';
import { GoogleAuthError } from '@/lib/google/token-refresh';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ courseId: string }> }
) {
  const { courseId } = await params;
  const teacherId = new URL(req.url).searchParams.get('teacherId');
  if (!teacherId) {
    return NextResponse.json({ error: 'teacherId required' }, { status: 400 });
  }
  try {
    const assignments = await listAssignments(teacherId, courseId);
    return NextResponse.json({ assignments });
  } catch (err) {
    if (err instanceof GoogleAuthError) {
      return NextResponse.json({ error: 'Please reconnect Google Classroom.', code: err.code }, { status: 401 });
    }
    console.error('[classroom.assignments] Failed to list assignments:', err);
    return NextResponse.json({ error: 'Assignments could not be loaded. Please try again.' }, { status: 500 });
  }
}
