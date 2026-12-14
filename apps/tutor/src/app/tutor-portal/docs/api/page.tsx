import type { Metadata } from 'next';
import { apiEndpoints, apiCategories } from '../../data/api-endpoints';
import { minuteCounting } from '../../data/facts';
import { portalMetadata } from '../../seo';
import { DocsBreadcrumb } from '../components/DocsBreadcrumb';

export const metadata: Metadata = portalMetadata('/docs/api');
import { EndpointCard } from '../components/EndpointCard';
import { Callout } from '../components/Callout';

export default function ApiReferencePage() {
  return (
    <div>
      <DocsBreadcrumb path="/docs/api" />
      <h1 className="mb-2 text-3xl font-bold text-slate-900">API Reference</h1>
      <p className="mb-8 text-lg text-slate-600">
        The partner API: pull session facts and learning state, push student context, and turn your
        own material into lessons. Every route is partner-scoped — you only ever see your own
        students and sessions.
      </p>

      <div className="mb-6 rounded-lg bg-slate-900 px-4 py-3">
        <p className="text-xs text-slate-400">Base URL</p>
        <code className="text-sm text-green-400">https://www.evelynlearning.com/api/portal/v1</code>
      </div>

      <Callout type="info" title="Authentication">
        Every request is HMAC-signed with your partner secret (<code>x-evelyn-partner</code>,{' '}
        <code>x-evelyn-timestamp</code>, <code>x-evelyn-signature</code>). Send JSON bodies with{' '}
        <code>content-type: application/json</code>. See{' '}
        <a href="/docs/authentication" className="underline">Authentication</a>.
      </Callout>

      {apiCategories.map((category) => {
        const endpoints = apiEndpoints.filter((e) => e.category === category);
        return (
          <div key={category} className="mt-10">
            <h2 className="mb-4 text-xl font-semibold text-slate-900">{category}</h2>
            <div className="space-y-3">
              {endpoints.map((ep) => (
                <EndpointCard
                  key={`${ep.method}-${ep.path}`}
                  method={ep.method}
                  path={ep.path}
                  description={ep.description}
                />
              ))}
            </div>
          </div>
        );
      })}

      <h2 className="mb-3 mt-10 text-xl font-semibold text-slate-900">Typical flow after a session</h2>
      <ol className="mb-6 list-decimal space-y-2 pl-5 text-sm text-slate-600">
        <li>Your page receives <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">evelyn:session_ended</code> and tells your backend, or your server receives the <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">session.ended</code> <a href="/docs/webhooks" className="text-blue-600 underline">webhook</a>.</li>
        <li>Backend calls <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">GET /sessions/summary?ids=…</code> for active minutes, turns and board items.</li>
        <li>Backend calls <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">GET /gaps</code> and <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">GET /mastery</code> (or <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">/learner-state</code>) for the student and stores the result for parent and teacher dashboards.</li>
        <li>Optionally <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">POST /assigned-practice</code> to show the homework the tutor set.</li>
      </ol>

      {/* 2026-11-24: this section said durationSec was the invoiced number. The text is data/facts.ts minuteCounting, the same on the pricing page. */}
      <h2 className="mb-3 mt-10 text-xl font-semibold text-slate-900">How minutes are counted</h2>
      <p className="mb-4 text-sm text-slate-600">{minuteCounting().balance}</p>
      <p className="mb-6 text-sm text-slate-600">{minuteCounting().reported}</p>

      <h2 className="mb-3 mt-10 text-xl font-semibold text-slate-900">Error format</h2>
      <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-sm text-slate-100">
        <code>{`{ "error": "unauthorized", "reason": "bad_signature" }
{ "error": "bad_request",  "reason": "studentId required" }
{ "error": "bad_request",  "issues": [ { "path": ["text"], "message": "…" } ] }`}</code>
      </pre>
      <p className="mt-3 text-sm text-slate-500">
        Status codes and reasons are listed under{' '}
        <a href="/docs/authentication" className="text-blue-600 underline">Authentication</a>.
      </p>

      {/* 2026-12-14: the usage records behind the dashboard's API log and our own view of an integration. */}
      <h2 id="what-we-record" className="mb-3 mt-10 text-xl font-semibold text-slate-900">What we record</h2>
      <p className="mb-3 text-sm text-slate-600">
        So that we can see how an integration is going and help when it fails, we keep a small record of how your
        account uses the service. It describes your integration, not your students: none of it adds any personal
        data about a student.
      </p>
      <ul className="mb-3 list-disc space-y-1.5 pl-5 text-sm text-slate-600">
        <li>Which developer package and version made a session link or an API call, when one of our packages made it.</li>
        <li>For each API call: the address of the server that sent it and its software signature (the User-Agent header), with the time, method, path, status and error code. Bodies and query strings are not kept.</li>
        <li>The options a session link used: voice or typed, the lesson&apos;s language, whether the student may change the language, and whether it was worksheet help or a lesson.</li>
        <li>Session links that were refused, counted by reason (expired, signature did not match, no minutes left, and so on). The link itself is not kept.</li>
        <li>The dates of your first API call, your first session and your first completed session.</li>
        <li>How many different student ids had a session each day. Only the count: the ids are not listed.</li>
      </ul>
      <p className="text-sm text-slate-500">
        API calls and refused links are kept for 14 days. Your own API calls and refused links are shown on the
        dashboard&apos;s API log page.
      </p>
    </div>
  );
}
