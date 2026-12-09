'use client';

import dynamic from 'next/dynamic';

const Loading = () => (
  <div className="flex h-96 items-center justify-center rounded-2xl bg-white">
    <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" />
  </div>
);

const PlagiarismDetector = dynamic(() => import('@/components/plagiarism-detection/PlagiarismDetector'), { ssr: false, loading: Loading });
const EssayScoringDemo = dynamic(() => import('@/components/demos/EssayScoringDemo'), { ssr: false, loading: Loading });

/** The full tools, as on the access-code page. No demo tracking in here:
 *  nothing a school member does is sent to the demo analytics. */
export function SchoolTool({ tool }: { tool: 'plagiarism' | 'essay' }) {
  return tool === 'plagiarism' ? <PlagiarismDetector /> : <EssayScoringDemo />;
}
