import type { Metadata } from 'next';
import { portalMetadata } from '../../seo';
import { ActivityExample } from './ActivityExample';

export const metadata: Metadata = portalMetadata('/demo/activity');

export default function ActivityExamplePage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="mb-2 text-3xl font-bold text-slate-900">Tutor beside an activity: working example</h1>
      <p className="mb-6 max-w-3xl text-slate-600">
        This page plays the part of your app. The activity on the left is ours; the tutor on the right is the same
        hosted panel you embed. Every message this page sends the panel is printed below it, in the exact form your
        app would send. The format is described in the{' '}
        <a className="text-blue-700 underline" href="/docs/activity">documentation</a>.
      </p>
      <ActivityExample />
    </div>
  );
}
