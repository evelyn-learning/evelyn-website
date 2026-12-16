import { NextRequest, NextResponse } from 'next/server';
import { listSubmissions } from '@/lib/google/classroom-client';
import { extractTextFromDriveFile } from '@/lib/google/drive-extract';
import { analyzeText, type AnalyzeContext } from '@/lib/plagiarism/analyze-text';
import { webSearchMissing } from '@/lib/plagiarism/report';
import { GoogleAuthError } from '@/lib/google/token-refresh';
import type { ClassroomSubmission } from '@/lib/google/types';
import { schoolGate, memberTeacherId } from '@/lib/schools/session';

interface AnalyzedSubmission {
  id: string;
  fileName: string;
  studentName: string;
  studentEmail?: string;
  driveFileId: string;
  submittedAt?: string;
  status: 'complete' | 'error';
  result?: Awaited<ReturnType<typeof analyzeText>>;
  error?: string;
}

const CONCURRENCY = 3;

async function processOne(
  teacherId: string,
  sub: ClassroomSubmission,
  context: AnalyzeContext | undefined
): Promise<AnalyzedSubmission> {
  const attachment = sub.attachments[0];
  if (!attachment) {
    return {
      id: sub.id,
      fileName: '(no attachment)',
      studentName: sub.studentName,
      studentEmail: sub.studentEmail,
      driveFileId: '',
      submittedAt: sub.submittedAt,
      status: 'error',
      error: 'No Drive attachment on this submission.',
    };
  }

  try {
    const extracted = await extractTextFromDriveFile(teacherId, attachment.driveFileId);
    const wordCount = extracted.text.trim().split(/\s+/).length;

    // Observability: log the size and type of what was extracted, so we can
    // diagnose why the same essay scores differently across PDF / Word /
    // Google Doc. None of the text itself is logged: it is student work.
    console.log(
      '[classroom.analyze] extracted',
      JSON.stringify({
        submissionId: sub.id,
        driveFileId: attachment.driveFileId,
        mimeType: extracted.mimeType,
        fileName: extracted.fileName,
        chars: extracted.text.length,
        words: wordCount,
      })
    );

    if (wordCount < 50) {
      return {
        id: sub.id,
        fileName: extracted.fileName,
        studentName: sub.studentName,
        studentEmail: sub.studentEmail,
        driveFileId: attachment.driveFileId,
        submittedAt: sub.submittedAt,
        status: 'error',
        error: `Submission has only ${wordCount} words; minimum 50 required for analysis.`,
      };
    }

    const result = await analyzeText({ text: extracted.text, context });

    return {
      id: sub.id,
      fileName: extracted.fileName,
      studentName: sub.studentName,
      studentEmail: sub.studentEmail,
      driveFileId: attachment.driveFileId,
      submittedAt: sub.submittedAt,
      status: 'complete',
      result,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Analysis failed';
    // Log server-side so failures are debuggable from pm2 logs.
    // Includes student id + drive file id + the full error so we can correlate
    // a "Failed" badge in the UI with a specific log line.
    console.error(
      '[classroom.analyze] submission failed',
      JSON.stringify({
        submissionId: sub.id,
        studentId: sub.studentId,
        driveFileId: attachment.driveFileId,
        fileName: attachment.title,
        error: msg,
        stack: err instanceof Error ? err.stack : undefined,
      })
    );
    return {
      id: sub.id,
      fileName: attachment.title || attachment.driveFileId,
      studentName: sub.studentName,
      studentEmail: sub.studentEmail,
      driveFileId: attachment.driveFileId,
      submittedAt: sub.submittedAt,
      status: 'error',
      // The detail above is for our log; the teacher gets plain wording.
      error: msg.startsWith('Unsupported Drive attachment')
        ? 'This file type is not supported. Please use a Google Doc, Word, PDF or text file.'
        : 'This submission could not be analyzed. Please try again.',
    };
  }
}

async function runWithConcurrency<T>(items: T[], limit: number, fn: (t: T) => Promise<AnalyzedSubmission>): Promise<AnalyzedSubmission[]> {
  const results: AnalyzedSubmission[] = [];
  let cursor = 0;
  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) {
    workers.push((async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        const out = await fn(items[idx]);
        results[idx] = out;
      }
    })());
  }
  await Promise.all(workers);
  return results;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ courseId: string; assignmentId: string }> }
) {
  const { courseId, assignmentId } = await params;
  let body: { teacherId?: string; context?: AnalyzeContext } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const gate = await schoolGate(req, 'plagiarism', 'classroom');
  if (gate.kind === 'blocked') return gate.response;

  // A school member can only read their own Classroom, whatever id is sent.
  const teacherId = gate.kind === 'school' ? memberTeacherId(gate.ctx) ?? undefined : body.teacherId;
  if (!teacherId) {
    return NextResponse.json({ error: 'teacherId required' }, { status: 400 });
  }

  try {
    const submissions = await listSubmissions(teacherId, courseId, assignmentId);
    const turnedIn = submissions.filter(s => s.attachments.length > 0);

    const analyzed = await runWithConcurrency(turnedIn, CONCURRENCY, sub =>
      processOne(teacherId, sub, body.context)
    );

    // A check whose web search did not run is not charged.
    if (gate.kind === 'school') await gate.record(analyzed.filter(a => a.result && !webSearchMissing(a.result)).length);

    const skipped = submissions
      .filter(s => s.attachments.length === 0)
      .map<AnalyzedSubmission>(s => ({
        id: s.id,
        fileName: '(no attachment)',
        studentName: s.studentName,
        studentEmail: s.studentEmail,
        driveFileId: '',
        submittedAt: s.submittedAt,
        status: 'error',
        error: 'Student has not turned in any Drive attachment.',
      }));

    return NextResponse.json({ submissions: [...analyzed, ...skipped] });
  } catch (err) {
    if (err instanceof GoogleAuthError) {
      return NextResponse.json({ error: 'Please reconnect Google Classroom.', code: err.code }, { status: 401 });
    }
    console.error('[classroom.analyze] failed:', err);
    return NextResponse.json({ error: 'The submissions could not be analyzed. Please try again.' }, { status: 500 });
  }
}
