/**
 * Tutor Session Usage API Route
 *
 * Upserts session usage data for tracking tutor sessions.
 * Used internally by the tutor client to send periodic and final updates.
 */

import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@core/db";
import { TutorSession, type ITutorSession } from "@/models/TutorSession";
import { extractClientIp } from "@/lib/tutor/recordings/client-ip";
import { lookupGeo } from "@/lib/tutor/recordings/geo";
import { checkEmbedAuthAsync, embedEnforceMode } from "@/lib/tutor/portal/embed-token";
import { CLIENT_SDK_CLAIM, readClientSdk } from "@/lib/tutor/portal/client-sdk";
import { parseEmbedConfig } from "@/lib/tutor/portal/parse-embed-config";
import { linkAllowsLanguageSwitch } from "@/lib/tutor/partner-dashboard/usage-records";
import { noteFirstUse } from "@/lib/tutor/partner-dashboard/first-use";
import { demoGateSecret } from "@/lib/tutor/demo-gate/gate";
import { DEMO_GRANT_COOKIE, verifyDemoGrant } from "@/lib/tutor/demo-gate/grant";
import { isStaleSessionReuse } from "@/lib/tutor/portal/session-id-reuse";
import { chargePartnerFor, poolFlagOn } from "@/lib/tutor/portal/partner-pool";
import { chargeSitting } from "@/lib/tutor/portal/partner-pool-store";
import { parseActivityClaim } from "@/lib/tutor/v2/activity";
import { TUTOR_V2_ACTIVITY } from "@/lib/tutor/orchestrator/flags";

/** The `activity` claim of a token this route has already verified (its partner is known from the same token). */
function tokenSaysActivity(token: string | null | undefined): boolean {
  if (!TUTOR_V2_ACTIVITY || !token) return false;
  try { return parseActivityClaim(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"))).on; } catch { return false; }
}
import { sendPoolAlert } from "@/lib/tutor/portal/partner-pool-alerts";
import { PartnerModel } from "@/models/Partner";
import { mongoDashStore, serviceEnv } from "@/lib/tutor/partner-dashboard/mongo-store";
import { noteFirstSession } from "@/lib/tutor/partner-dashboard/service";
import { notifyPoolLine, notifySessionEnded } from "@/lib/tutor/partner-dashboard/webhooks";
import { mailPartnerOwners, notifyPartnerOfPoolLine } from "@/lib/tutor/partner-dashboard/pool-notice";
import { lapseExpiredMinutes, maybeAutoTopUp } from "@/lib/tutor/partner-dashboard/billing";
import { dashboardOrigin } from "@/lib/tutor/partner-dashboard/core";
import { buildAttemptSpanWrite, durationBehindSpans, planAttemptSave, sessionActiveSeconds, type AttemptSavePlan } from "@/lib/tutor/recordings/active-seconds";
import { clientTotalsMax, usageTotalsBehind } from "@/lib/tutor/ai/usage-totals";import { homeworkSolvedFromDebugEvents } from '@/lib/tutor/lesson-plan/homework-ledger';
import { runSummaryForSession } from '@/lib/tutor/portal/learner-summary-store';
import { TUTOR_LEARNER_SUMMARY } from '@/lib/tutor/orchestrator/flags';
import { isLearnerSummarySubject, sanitizeTutorLanguages } from '@/lib/tutor/portal/learner-summary';

// Logged once per process: the first save whose identity came from the token.
let identityFromTokenLogged = false;


/**
 * GET /api/tutor/session-usage?sessionId= — read prior session state for the
 * embed's resume boot (contract v1.2.0, E3). Returns just what rehydration
 * needs: the lesson-position checkpoint + transcript + whiteboard. Keyed on the
 * opaque sessionId. The embed enforces RESUME_MAX_AGE_MS on the checkpoint's
 * updatedAt itself. `activeSeconds` (additive, 2026-10-03) is the session's
 * active time so far — earlier sittings summed — so a resumed mount can report
 * a cumulative `duration` in evelyn:session_ended from its first second.
 *
 * Auth (learner-model Phase C, Task 3): a valid embed token (any partner) is
 * required in `on` mode — no expectedStudentId, since this read is keyed by
 * opaque sessionId rather than per-student; the token just proves a
 * legitimate embed context. Checked BEFORE the sessionId-missing 400 and
 * before connectDB(), so a denied request never touches Mongo.
 */
export async function GET(req: NextRequest) {
  const auth = await checkEmbedAuthAsync({
    token: req.headers.get("x-embed-token"),
    route: "session-usage:GET",
  });
  if (!auth.allow) {
    return NextResponse.json({ error: "unauthorized", reason: auth.reason }, { status: 401 });
  }

  const sessionId = new URL(req.url).searchParams.get("sessionId");
  if (!sessionId) {
    return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
  }
  try {
    await connectDB();
    const session = await TutorSession.findOne({ sessionId }).lean<ITutorSession | null>();
    if (!session) {
      return NextResponse.json({ exists: false });
    }
    return NextResponse.json({
      exists: true,
      status: session.status,
      // Identity — lets the standalone /tutor page rebuild its session config
      // (subject/level/topic/plan/goal) on reload-resume from the URL alone.
      subject: session.subject,
      topic: session.topic,
      level: session.level,
      sessionGoal: session.sessionGoal,
      studentName: session.studentName,
      inputMode: session.inputMode,
      startedAt: session.startedAt,
      activeSeconds: sessionActiveSeconds(session) ?? 0,
      // 2026-10-23 (GAC Sonnet resume): an embed page saves running totals
      // only, raised with $max — a resumed page continues from these, or its
      // sitting (smaller than the stored total) would never be recorded.
      totalInputTokens: session.totalInputTokens ?? 0,
      totalOutputTokens: session.totalOutputTokens ?? 0,
      estimatedCost: session.estimatedCost ?? 0,
      lessonProgress: session.lessonProgress ?? null,
      transcript: session.transcript ?? [],
      whiteboardCommands: session.whiteboardCommands ?? [],
      // 2026-10-19 homework ledger: the solved problems at the last record,
      // so a resumed page keeps them (lesson-plan/homework-ledger.ts).
      homeworkSolved: homeworkSolvedFromDebugEvents(session.debugEvents),
    });
  } catch (error) {
    console.error("Session usage read error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// Simple in-memory rate limit: max 60 requests per minute per session
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(sessionId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(sessionId);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(sessionId, { count: 1, resetAt: now + 60_000 });
    return true;
  }

  entry.count++;
  return entry.count <= 60;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const { sessionId } = body;
    if (!sessionId || typeof sessionId !== "string") {
      return NextResponse.json(
        { error: "sessionId is required" },
        { status: 400 }
      );
    }

    // Auth (learner-model Phase C, Task 3): token comes via the
    // x-embed-token header or, for the sendBeacon pagehide path (which can't
    // set headers — see embed/page.tsx:583-584), body.embedToken. Header
    // wins when both are present. Strip embedToken from body BEFORE any
    // further use so it can never leak into a stored session document.
    const token =
      req.headers.get("x-embed-token") ??
      (typeof body.embedToken === "string" ? body.embedToken : null);
    delete body.embedToken;

    // Conditional: only when a studentId is present does this POST need to
    // prove it belongs to that student. Anonymous demo surfaces (the
    // engine's own /tutor page, no partner student identity) post with no
    // studentId and stay unauthenticated by design. Checked BEFORE
    // checkRateLimit/connectDB so a forged flood of studentId-bearing
    // requests gets 401s, not DB-adjacent work.
    // Partner minute pool: the verified token's partner_id is the one we
    // charge (the body's sourcePartnerId is a fallback). Captured from the
    // studentId auth below, or verified once more below when that didn't run.
    let tokenPartnerId: string | null = null;
    // Identity written to the row (GDI learner home, task 4): when the request
    // carries a verified embed token, studentId/sourcePartnerId come from the
    // token, not the body — the learner home scopes every lookup on them.
    let identityStudentId: string | undefined =
      body.studentId && typeof body.studentId === "string" ? body.studentId.slice(0, 200) : undefined;
    let identityPartnerId: string | undefined =
      body.sourcePartnerId && typeof body.sourcePartnerId === "string" ? body.sourcePartnerId.slice(0, 200) : undefined;
    // The verified token's owner (only when a token was verified): a session
    // already owned by another student/partner is never written by this caller.
    let tokenOwner: { studentId?: string; partnerId?: string } | null = null;
    // Which developer package made the link (portal/client-sdk.ts): the token's `sdk` claim, kept only in
    // its strict form. A label for the owner's pages: it is read from the token as sent (like the body's
    // sourcePartnerId when nothing was verified), dropped when the token was checked and failed, and no
    // decision in this route or in the lesson depends on it.
    let clientSdk = readClientSdk(parseEmbedConfig<Record<string, unknown>>(token)?.[CLIENT_SDK_CLAIM]);
    // The link's language-switch option, for the owner's view (same rules as the stamp above).
    let linkLanguageSwitch = linkAllowsLanguageSwitch(parseEmbedConfig<Record<string, unknown>>(token));
    if (body.studentId) {
      const auth = await checkEmbedAuthAsync({
        token,
        expectedStudentId: String(body.studentId),
        route: "session-usage:POST",
        sourceHost: body.sourceHost,
      });
      if (!auth.allow) {
        // A whole session went unsaved behind these 401s with nothing in the log to say why (2026-11-11).
        console.warn("[session-usage] save refused", `reason=${auth.reason ?? "?"}`, `token=${token ? "present" : "missing"}`, sessionId);
        return NextResponse.json({ error: "unauthorized", reason: auth.reason }, { status: 401 });
      }
      tokenPartnerId = auth.payload?.partner_id ?? null;
      if (auth.reason !== undefined) clientSdk = undefined;
      if (auth.reason !== undefined) linkLanguageSwitch = undefined;
      if (auth.payload) {
        if (typeof auth.payload.student_id === "string" && auth.payload.student_id) identityStudentId = auth.payload.student_id.slice(0, 200);
        if (typeof auth.payload.partner_id === "string" && auth.payload.partner_id) identityPartnerId = auth.payload.partner_id.slice(0, 200);
        tokenOwner = {
          studentId: typeof auth.payload.student_id === "string" && auth.payload.student_id ? auth.payload.student_id.slice(0, 200) : undefined,
          partnerId: typeof auth.payload.partner_id === "string" && auth.payload.partner_id ? auth.payload.partner_id.slice(0, 200) : undefined,
        };
        if (!identityFromTokenLogged) {
          identityFromTokenLogged = true;
          console.log("[session-usage] identity from token", `partner=${identityPartnerId}`, sessionId);
        }
      }
    }

    if (!checkRateLimit(sessionId)) {
      return NextResponse.json(
        { error: "Too many updates, slow down" },
        { status: 429 }
      );
    }

    await connectDB();

    // Build the update payload — only include fields that are present
    const updateFields: Record<string, unknown> = {};
    const setOnInsertFields: Record<string, unknown> = {};

    // Location capture (admin debugging): resolve the client IP once, on
    // the insert that creates the session document. The same lookup also
    // feeds the cross-sitting reuse check below — one indexed point lookup
    // serving both, rather than two against an identical filter.
    // It also carries what the cumulative-duration arithmetic below needs
    // (startedAt / duration / attemptSpans — small fields).
    type ExistingDoc = {
      createdAt?: Date; startedAt?: Date; duration?: number; attemptSpans?: unknown;
      studentId?: string; sourcePartnerId?: string;
    } | null;
    const readExisting = () =>
      TutorSession.findOne(
        { sessionId },
        { createdAt: 1, startedAt: 1, duration: 1, attemptSpans: 1, studentId: 1, sourcePartnerId: 1 },
      ).lean<ExistingDoc>();
    // Owner check (learner home review C1): with a verified token, a stored
    // studentId/sourcePartnerId that differs from the token's is a takeover
    // of someone else's (guessed) sessionId — refuse it.
    const ownerMismatch = (doc: ExistingDoc) =>
      !!tokenOwner && !!doc && (
        (!!doc.studentId && !!tokenOwner.studentId && doc.studentId !== tokenOwner.studentId) ||
        (!!doc.sourcePartnerId && !!tokenOwner.partnerId && doc.sourcePartnerId !== tokenOwner.partnerId)
      );
    const ownerForbidden = () =>
      NextResponse.json({ error: "forbidden", reason: "session_owner_mismatch" }, { status: 403 });
    const existingDoc: ExistingDoc = await readExisting();
    if (ownerMismatch(existingDoc)) return ownerForbidden();
    const isNewSession = !existingDoc;
    const clientIp = isNewSession ? extractClientIp(req.headers) : undefined;
    if (clientIp) setOnInsertFields.clientIp = clientIp.slice(0, 100);

    // Demo gate (2026-08-29): stamp the gated email onto the session doc on
    // insert — read from the VERIFIED grant cookie, never from the body, so
    // a client can't attribute its session to someone else's address.
    if (isNewSession) {
      const grant = verifyDemoGrant(req.cookies.get(DEMO_GRANT_COOKIE)?.value, demoGateSecret());
      if (grant) setOnInsertFields.studentEmail = grant.email;
    }

    // Fields that should only be set on insert
    if (body.subject) setOnInsertFields.subject = body.subject;
    if (body.topic) setOnInsertFields.topic = body.topic;
    if (body.level) setOnInsertFields.level = body.level;
    if (body.sessionGoal) setOnInsertFields.sessionGoal = body.sessionGoal;
    if (body.inputMode) setOnInsertFields.inputMode = body.inputMode;
    if (body.startedAt) setOnInsertFields.startedAt = body.startedAt;
    if (body.source) setOnInsertFields.source = body.source;
    // Unauthenticated endpoint → clamp these free-text identity strings (they
    // render in the admin UI and feed distinct() filter chips).
    if (identityPartnerId) setOnInsertFields.sourcePartnerId = identityPartnerId;
    if (body.sourceHost && typeof body.sourceHost === 'string')
      setOnInsertFields.sourceHost = body.sourceHost.slice(0, 200);
    if (clientSdk) setOnInsertFields.clientSdk = clientSdk;
    if (linkLanguageSwitch !== undefined) setOnInsertFields.linkLanguageSwitch = linkLanguageSwitch;

    // Fields that can be updated on every upsert
    if (body.studentName !== undefined)
      updateFields.studentName = body.studentName;
    // A2: stable partner student id (unauthenticated endpoint → clamp; the
    // token's student_id when one was verified above).
    if (identityStudentId) updateFields.studentId = identityStudentId;
    if (body.voiceEngine !== undefined)
      updateFields.voiceEngine = body.voiceEngine;
    // Learner summary: the session's tutor languages ([1] = support language).
    // Lesson configuration, not identity.
    const tutorLanguages = sanitizeTutorLanguages(body.tutorLanguages);
    if (tutorLanguages) updateFields.tutorLanguages = tutorLanguages;
    if (body.endedAt !== undefined) updateFields.endedAt = body.endedAt;
    // `duration` = the session's cumulative ACTIVE seconds (2026-10-03).
    // Each page mount ("attempt") measures `body.duration` from its OWN
    // start, so $set-ing it verbatim made a resumed session store its last
    // sitting only (515 s for a 37-minute session) — and partners, the
    // replay tile and the admin list all read that. The client is trusted
    // for its own attempt's length and nothing more: the total is rebuilt
    // here from the recorded attemptSpans of the OTHER attempts plus this
    // one (planAttemptSave, pure, scripts/test-session-active-seconds.ts).
    // A single-attempt session — and the retail /tutor page, whose resume
    // keeps the original startedAt and so stays one span — stores exactly
    // what it stored before. A save with no usable startedAt keeps the old
    // verbatim behaviour. `duration` is NOT put in updateFields here: it is
    // written together with this mount's span, in the one guarded update
    // at the bottom (see "Single atomic write").
    const attemptStart = typeof body.startedAt === "string" ? new Date(body.startedAt) : null;
    const attemptStartValid = !!attemptStart && Number.isFinite(attemptStart.getTime());
    const attemptDuration =
      typeof body.duration === "number" && Number.isFinite(body.duration) && body.duration >= 0 ? body.duration : null;
    if (body.messageCount !== undefined)
      updateFields.messageCount = body.messageCount;
    if (body.whiteboardItemCount !== undefined)
      updateFields.whiteboardItemCount = body.whiteboardItemCount;
    // Token totals + cost (2026-10-04). These three used to be `$set` from
    // the body, and a page only knows its OWN sitting (a reload starts its
    // usage list empty) — so a resumed session stored the last sitting's
    // totals while `tokenUsage` still held every call. Now:
    //   1. the page's figures go into the main write as `$max` (raise-only:
    //      a later sitting's smaller figure can never lower the total), and
    //   2. after the write the totals are re-derived from the stored
    //      `tokenUsage` entries and raised to their sum (see "Reconcile the
    //      token totals" below).
    // A single-sitting session stores what it stored before: the page's
    // figure only grows, and it equals the sum of its entries.
    const totalsMax = clientTotalsMax(body);
    // 2026-10-19 (GAC live test): a periodic save says 'active'; it only ever
    // revives an ABANDONED row (below), never a completed one.
    if (body.status !== undefined && body.status !== 'active') updateFields.status = body.status;
    if (Array.isArray(body.topicsCovered)) updateFields.topicsCovered = body.topicsCovered;
    if (Array.isArray(body.conceptsCovered)) updateFields.conceptsCovered = body.conceptsCovered;
    if (Array.isArray(body.weakTopics)) updateFields.weakTopics = body.weakTopics;

    // Lesson-phase position checkpoint (portal contract v1.2.0 — additive).
    // Persisted on each segment change so the portal's session-progress read
    // and conversation resume have a durable position even on abrupt close.
    if (
      body.lessonProgress &&
      typeof body.lessonProgress === "object" &&
      typeof body.lessonProgress.lessonPlanId === "string"
    ) {
      const lp = body.lessonProgress as {
        lessonPlanId: string;
        currentSegmentId?: string;
        completedSegmentIds?: unknown;
      };
      updateFields.lessonProgress = {
        lessonPlanId: lp.lessonPlanId,
        currentSegmentId: typeof lp.currentSegmentId === "string" ? lp.currentSegmentId : "",
        completedSegmentIds: Array.isArray(lp.completedSegmentIds)
          ? lp.completedSegmentIds.filter((s): s is string => typeof s === "string")
          : [],
        updatedAt: new Date(),
      };
    }

    // Append new token usage entries if provided
    const pushOps: Record<string, unknown> = {};
    if (body.tokenUsage && Array.isArray(body.tokenUsage)) {
      pushOps.tokenUsage = { $each: body.tokenUsage };
    }

    // Append debug events if provided
    if (body.debugEvents && Array.isArray(body.debugEvents)) {
      pushOps.debugEvents = {
        $each: body.debugEvents.map(
          (e: { type: string; message: string; timestamp?: string; data?: Record<string, unknown> }) => ({
            type: e.type,
            // `message` is required by the schema — an empty string fails
            // validation and 400s the WHOLE save (checkpoint + transcript
            // included). Fall back to the event type (or a placeholder) so one
            // empty-message debug event can never sink the save.
            message:
              (typeof e.message === 'string' && e.message.trim() ? e.message.slice(0, 500) : '') ||
              (typeof e.type === 'string' && e.type) ||
              'event',
            timestamp: e.timestamp ? new Date(e.timestamp) : new Date(),
            ...(e.data ? { data: e.data } : {}),
          })
        ),
      };
    }

    // Persist transcript + whiteboard on EVERY save that includes them.
    // Was previously gated on completed/abandoned, but that meant
    // sessions ending abnormally (mobile swipe-away, network drop, OS
    // kill before beforeunload fires) lost everything — observed
    // 2026-04-29 physical-science: 2 student msgs visible to the user
    // but no DB record. Periodic active flushes from the client now
    // include the transcript so the DB stays current within ~30s.
    if (Array.isArray(body.transcript)) {
      updateFields.transcript = body.transcript.map(
        (t: { role: string; text: string; timestamp: string; whiteboardCommands?: unknown[]; pedagogicalIntent?: string }) => ({
          role: t.role,
          text: typeof t.text === "string" ? t.text.slice(0, 5000) : "",
          timestamp: t.timestamp ? new Date(t.timestamp) : new Date(),
          ...(t.whiteboardCommands?.length ? { whiteboardCommands: t.whiteboardCommands } : {}),
          ...(t.pedagogicalIntent ? { pedagogicalIntent: t.pedagogicalIntent } : {}),
        })
      );
    }

    if (Array.isArray(body.whiteboardCommands)) {
      updateFields.whiteboardCommands = body.whiteboardCommands.map(
        (cmd: { action: string; data?: Record<string, unknown>; timestamp?: string; sourceMessageIndex?: number }) => ({
          action: cmd.action,
          data: cmd.data || {},
          timestamp: cmd.timestamp ? new Date(cmd.timestamp) : new Date(),
          sourceMessageIndex: cmd.sourceMessageIndex,
        })
      );
    }

    // Cross-sitting reuse DETECTION (portal-85b2c632). The partner mints embed
    // tokens that reuse a session_id across days, so a new session's transcript
    // gets appended onto a document created days earlier — three days of three
    // sessions in one row. The loud log below is the artifact: it is what gets
    // the partner's token-minting fixed, and it costs the student nothing.
    //
    // LOG ONLY — never refuse. This branch previously returned 409, and every
    // client caller ends `.catch(() => {})`, so the refusal was silent. But
    // conversation resume is a first-class feature with a THIRTY-DAY window
    // (RESUME_MAX_AGE_MS in @evelyn/portal-contract/v1, enforced in
    // lib/tutor/portal/resume.ts) and it writes back to the SAME sessionId. A
    // document spanning several days is therefore exactly what a WORKING
    // resume produces, not proof of corruption — and refusing it silently
    // destroyed the whole sitting: transcript, whiteboard, cost, and the
    // lessonProgress checkpoint, so the student's next resume dropped them
    // back to the previous position and they redid work they had finished.
    // Losing a student's session is far worse than a partner's row being
    // muddled, so the write falls through to the normal upsert below.
    // Reuses existingDoc from the isNewSession lookup above — one indexed
    // point query on { sessionId } serving both checks.
    const existingCreatedAt = existingDoc?.createdAt;
    if (isStaleSessionReuse({ existingCreatedAt, now: new Date() })) {
      console.error(
        `[session-usage] stale session-id reuse (writing anyway): ${sessionId} was created ` +
        `${existingCreatedAt?.toISOString()} — partner may be minting a token reusing it, ` +
        `or this is a legitimate multi-day resume. ` +
        `partner=${body.sourcePartnerId ?? 'unknown'}`,
      );
    }

    // Single atomic write (2026-10-04). The session fields, this mount's
    // attempt span (plus the seed span of a pre-spans session) and the
    // cumulative `duration` go out in ONE findOneAndUpdate. They used to be
    // two writes — `$set duration`, then a best-effort span push — and a
    // pre-spans session whose push failed (or raced a concurrent save) kept a
    // cumulative `duration` with no spans, which the next save took for an
    // earlier sitting and added to again, every 30 s.
    //
    // The span part carries a filter guard (buildAttemptSpanWrite): it only
    // matches while the document still has the spans the plan was computed
    // from. A miss means another save got in between — re-read, re-plan,
    // retry. A miss shows up as `null` for an existing document (no upsert)
    // or as a duplicate-key error on the unique sessionId for a brand-new one
    // (two first saves racing the insert).
    //
    // Per-attempt span (additive, 2026-10-03): one entry per page mount, keyed
    // by the mount's start, holding that mount's own duration. `duration` is
    // the wall time covered by at least one of them; replay and tooling read
    // the spans for the wall span and the attempt boundaries
    // (lib/tutor/recordings/session-span.ts).
    const spanEnd = body.endedAt ? new Date(body.endedAt) : null;
    const spanEndMs = spanEnd && Number.isFinite(spanEnd.getTime()) ? spanEnd.getTime() : null;
    const MAX_GUARDED_TRIES = 3;
    let attemptPlan: AttemptSavePlan | null = null;
    let session: {
      sessionId: string; studentId?: string; sourcePartnerId?: string; subject?: string; transcript?: unknown[]; startedAt?: Date; duration?: number; attemptSpans?: unknown;
      tokenUsage?: unknown; voiceEngine?: unknown; totalInputTokens?: unknown; totalOutputTokens?: unknown; estimatedCost?: unknown;
    } | null = null;
    let spanWritten = false;
    // Same owner, in the write itself, so a race between the read above and
    // this write cannot land on another owner's row (a miss re-reads below).
    const ownerFilter: Record<string, unknown> = tokenOwner
      ? {
          $and: [
            ...(tokenOwner.studentId ? [{ $or: [{ studentId: { $exists: false } }, { studentId: null }, { studentId: tokenOwner.studentId }] }] : []),
            ...(tokenOwner.partnerId ? [{ $or: [{ sourcePartnerId: { $exists: false } }, { sourcePartnerId: null }, { sourcePartnerId: tokenOwner.partnerId }] }] : []),
          ],
        }
      : {};
    if (Array.isArray(ownerFilter.$and) && ownerFilter.$and.length === 0) delete ownerFilter.$and;
    for (let tryNo = 0; !session; tryNo++) {
      // After MAX_GUARDED_TRIES misses, save everything EXCEPT the span and
      // `duration` (unguarded upsert, cannot miss): the transcript and the
      // checkpoint must never be lost to contention, and a `duration` is
      // never written without the span that explains it. The next periodic
      // save (~30 s) records both.
      const lastResort = tryNo >= MAX_GUARDED_TRIES;
      const current: ExistingDoc = tryNo === 0 ? existingDoc : await readExisting();
      if (ownerMismatch(current)) return ownerForbidden();
      attemptPlan = attemptStartValid && attemptStart
        ? planAttemptSave({ existing: current, attemptStartMs: attemptStart.getTime(), attemptDurationSec: attemptDuration })
        : null;
      const spanWrite = attemptPlan && attemptStart && !lastResort
        ? buildAttemptSpanWrite({ plan: attemptPlan, attemptStartMs: attemptStart.getTime(), endedAtMs: spanEndMs, docExists: !!current })
        : null;

      const setFields: Record<string, unknown> = { ...updateFields, ...(spanWrite?.set ?? {}) };
      // No span write (no usable startedAt, or a non-numeric duration): the
      // old verbatim behaviour.
      if (!spanWrite && !lastResort && body.duration !== undefined) setFields.duration = body.duration;
      const pushFields: Record<string, unknown> = { ...pushOps, ...(spanWrite?.push ?? {}) };
      const op: Record<string, unknown> = {};
      if (Object.keys(setFields).length > 0) op.$set = setFields;
      if (Object.keys(setOnInsertFields).length > 0) op.$setOnInsert = setOnInsertFields;
      if (Object.keys(pushFields).length > 0) op.$push = pushFields;
      // `$max` paths never collide: the span write raises `duration` (and
      // its own span), the totals raise the three total fields.
      // `lastStartedAt`: the start of the latest attempt, so a session picked up again is listed by when it was
      // last sat down to (admin list). $max: an older tab's late save cannot move it back.
      const maxFields: Record<string, number | Date> = { ...(spanWrite?.max ?? {}), ...totalsMax, ...(attemptStartValid && attemptStart ? { lastStartedAt: attemptStart } : {}) };
      if (Object.keys(maxFields).length > 0) op.$max = maxFields;

      try {
        session = await TutorSession.findOneAndUpdate(
          { sessionId, ...(spanWrite?.filter ?? {}), ...ownerFilter },
          op,
          { upsert: spanWrite ? spanWrite.upsert : true, new: true, runValidators: true },
        );
        spanWritten = !!session && !!spanWrite;
      } catch (err) {
        const duplicateKey = (err as { code?: unknown } | null)?.code === 11000;
        if (!duplicateKey || lastResort) throw err;
      }
      if (lastResort) {
        console.error(`[session-usage] attempt span write did not land after ${MAX_GUARDED_TRIES} tries (saved without duration/span): ${sessionId}`);
        attemptPlan = null; // nothing cumulative was stored — answer no figures
        break;
      }
    }

    // Reconcile `duration` with the spans as they stand AFTER this write
    // (durationBehindSpans has the why): a save on an already-recorded span
    // is not guarded on the other mounts' spans, so two mounts saving at the
    // same moment each stored a total built on the other's previous figure
    // (180 stored, spans 130 + 70 — measured against a real MongoDB). The
    // spans are in the document already, so this second write cannot create
    // a `duration` its spans do not explain; `$max`, so it never lowers.
    // Best-effort: the save has landed, and the next one repairs it too.
    if (spanWritten && session && attemptPlan && attemptStart) {
      const behind = durationBehindSpans(session);
      if (behind != null) {
        try {
          await TutorSession.updateOne({ sessionId }, { $max: { duration: behind } });
        } catch (err) {
          console.error("[session-usage] duration reconcile failed:", err);
        }
      }
      // Answer from the document as written, not from the pre-write read:
      // the figures then include whatever another mount saved in between.
      attemptPlan = planAttemptSave({ existing: session, attemptStartMs: attemptStart.getTime(), attemptDurationSec: attemptDuration });
    }

    // The partner's first session row and first completed session are dated once on its account row
    // (partner-dashboard/first-use.ts). No write once dated; never awaited. The partner is the verified
    // token's when one was verified, and the row's own otherwise (as the row itself is attributed).
    const firstUsePartner = tokenOwner?.partnerId ?? (embedEnforceMode() === "off" ? session?.sourcePartnerId : undefined);
    if (firstUsePartner && session) {
      if (isNewSession) noteFirstUse(firstUsePartner, "firstSessionStartedAt");
      if (body.status === "completed") noteFirstUse(firstUsePartner, "firstSessionCompletedAt");
    }

    // Learner home (task 4): a completed save starts the learner summary.
    // Fire-and-forget — the claim makes it run once; it never blocks the save.
    // Only for a partner learner's row with a real lesson (>= 4 turns, the
    // learner home's listing rule), only for language lessons, and never when
    // TUTOR_LEARNER_SUMMARY=off (runSummaryForSession re-checks all of these).
    if (body.status === "completed" && session && TUTOR_LEARNER_SUMMARY && session.studentId && session.sourcePartnerId
      && isLearnerSummarySubject(session.subject) && (session.transcript?.length ?? 0) >= 4) {
      void runSummaryForSession(sessionId).catch((e) => console.warn("[learner-summary] completed hook failed", e));
    }

    // 2026-10-19 (GAC live test, portal-413c1189): the row read "abandoned"
    // while the student was in the session — a hidden tab used to save
    // 'abandoned' and the periodic saves never said otherwise. A live save on
    // an abandoned row brings it back.
    if (body.status === 'active') {
      try {
        await TutorSession.updateOne({ sessionId, status: 'abandoned' }, { $set: { status: 'active' }, $unset: { endedAt: 1 } });
      } catch (err) {
        console.error("[session-usage] status revive failed:", err);
      }
    }

    // Reconcile the token totals with the usage entries as they stand AFTER
    // this write (usageTotalsBehind has the why). `session` is the document
    // the write returned (`new: true`), so it already holds the entries this
    // request appended — and any a concurrent save appended before it: the
    // sum and the entries it is a sum OF come from one and the same document
    // state. Summing a pre-write read plus "the entries I am about to append"
    // would instead drift whenever two saves interleave (each would store a
    // total that misses the other's entries, and `$set` would keep the last).
    //
    // Why a second, raise-only write and not an update pipeline: the main
    // write is the guarded span write — a positional `attemptSpans.$` update
    // with `$push` / `$max` / `$setOnInsert` — and none of that can be
    // expressed in a pipeline update without rewriting the guard that was
    // proven against a real MongoDB yesterday. `$max` gives the same end
    // state: entries are only ever appended, so the sum only grows, and
    // whichever save lands last sees every entry and has the last word.
    // Nothing is ever lowered, so this write cannot undo a concurrent one.
    // Runs on the last-resort path too (the entries were appended there as
    // well). Best-effort: the save has landed, and the next one repairs it.
    if (session) {
      const stored = session.tokenUsage;
      const behind = usageTotalsBehind({
        // Plain objects: a hydrated subdocument's own accessors are not its data.
        tokenUsage: Array.isArray(stored)
          ? stored.map((e: unknown) => (e && typeof (e as { toObject?: unknown }).toObject === "function" ? (e as { toObject: () => unknown }).toObject() : e))
          : [],
        voiceEngine: session.voiceEngine,
        totalInputTokens: session.totalInputTokens,
        totalOutputTokens: session.totalOutputTokens,
        estimatedCost: session.estimatedCost,
      }, {
        // The entries THIS request appended (the tail of the returned
        // array): duplicates are judged incoming-vs-stored, never within
        // the batch (countedUsageEntries).
        incoming: Array.isArray(body.tokenUsage) ? body.tokenUsage : [],
      });
      if (behind) {
        try {
          await TutorSession.updateOne({ sessionId }, { $max: behind });
        } catch (err) {
          console.error("[session-usage] token totals reconcile failed:", err);
        }
      }
    }

    // Partner minute pool (spec 2026-10-21 §4.2): charge this sitting's
    // wall clock, from the moment the tutor engaged to this save's own end,
    // on every report. Whole block fails open — a pool problem never sinks
    // the save or blocks the student.
    let pool: { remaining_sec: number; exhausted: boolean } | undefined;
    if (poolFlagOn(process.env.TUTOR_PARTNER_POOL) && typeof body.attemptEngagedAt === "string") {
      try {
        const engagedMs = Date.parse(body.attemptEngagedAt);
        if (Number.isFinite(engagedMs)) {
          if (!tokenPartnerId && token) {
            const poolAuth = await checkEmbedAuthAsync({ token, route: 'session-usage:pool' });
            tokenPartnerId = poolAuth.payload?.partner_id ?? null;
          }
          const bodyPartnerId = typeof body.sourcePartnerId === "string" ? body.sourcePartnerId : null;
          // With token enforcement on, every real frame sends its token, so a
          // body-only partner is an anonymous caller: attribute, never charge.
          const who = chargePartnerFor({ tokenPartnerId, bodyPartnerId, trustBody: embedEnforceMode() !== "on" });
          if (who.mismatch) console.warn("[partner-pool] partner_mismatch", `token=${tokenPartnerId}`, `body=${bodyPartnerId}`, sessionId);
          if (who.untrustedBody) console.warn("[partner-pool] partner_pool_untrusted_body", `body=${bodyPartnerId}`, sessionId);
          if (who.partnerId) {
            const status: "active" | "completed" | "abandoned" =
              body.status === "completed" || body.status === "abandoned" ? body.status : "active";
            const endedAtMs = typeof body.endedAt === "string" ? Date.parse(body.endedAt) : null;
            const result = await chargeSitting({
              partnerId: who.partnerId,
              sessionId,
              reportedEngagedAtMs: engagedMs,
              save: { status, endedAtMs: Number.isFinite(endedAtMs as number) ? endedAtMs : null },
              // Task 8h (ruling 3): the margin this sitting's runtime has (a v2 part-flow lesson's); bounded in the store.
              ...(typeof body.overrunSec === "number" ? { overrunSec: body.overrunSec } : {}),
              // A typed session draws on the pool at the text rate (partner-pool.ts TEXT_MINUTE_RATE).
              ...(body.inputMode === "text" ? { textMode: true } : {}),
              // A session beside an activity (v2/activity.ts) is charged its seconds of conversation, and only where the
              // partner's own signed token says it is one: the body alone never lowers a charge.
              ...(typeof body.activeSec === "number" && tokenPartnerId && who.partnerId === tokenPartnerId && tokenSaysActivity(token) ? { activeSec: body.activeSec } : {}),
            });
            // A self-serve partner's first charged session is told to us, once (partner-dashboard/service.ts
            // noteFirstSession; Praveen 2026-11-24). Never awaited: it must not slow or sink the save.
            // The partner's own server is told of the ending too (partner-dashboard/webhooks.ts), once per session.
            if (status !== "active") notifySessionEnded(who.partnerId, sessionId);
            if (result.charged && status !== "active") {
              void noteFirstSession(mongoDashStore(), serviceEnv(), {
                partnerId: who.partnerId, sessionId, minutes: (typeof body.duration === "number" ? body.duration : 0) / 60,
                languages: Array.isArray(body.tutorLanguages) ? body.tutorLanguages.filter((x: unknown): x is string => typeof x === "string") : null,
                topic: typeof body.topic === "string" ? body.topic : null, inputMode: typeof body.inputMode === "string" ? body.inputMode : null,
              }).catch(() => false);
            }
            if (result.snapshot.pooled) {
              pool = { remaining_sec: result.snapshot.remainingSec, exhausted: result.snapshot.exhausted };
              // Paid minutes: lapse any pack past its twelve months, and buy the next pack when the partner has
              // automatic top-up on and is at its line (partner-dashboard/billing.ts). Neither is awaited.
              if (result.charged) {
                const topUpPartner = who.partnerId;
                const leftSec = result.snapshot.remainingSec;
                void lapseExpiredMinutes(topUpPartner).catch(() => 0);
                void maybeAutoTopUp(topUpPartner, leftSec).then((r) => {
                  if (r === "failed") void mailPartnerOwners(topUpPartner, "Automatic top-up failed: your card was not charged", `We tried to add minutes to your Evelyn Voice Tutor account and the saved card was refused. Automatic top-up is now off. ${Math.round(leftSec / 60)} minutes are left.\n\nBuy minutes or update the card: ${dashboardOrigin()}/dashboard/billing\n\nEvelyn Learning`);
                });
              }
              if (result.crossed.length) {
                const partnerId = who.partnerId;
                const snap = result.snapshot;
                void PartnerModel.findById(partnerId, { name: 1 }).lean<{ name?: string } | null>()
                  .then((p) => p?.name || partnerId)
                  .catch(() => partnerId)
                  .then((partnerName) => {
                    for (const which of result.crossed) {
                      notifyPoolLine(partnerId, which, snap.usedSec, snap.capSec);
                      notifyPartnerOfPoolLine(partnerId, which, snap.usedSec, snap.capSec);
                      void sendPoolAlert({ partnerId, partnerName, usedSec: snap.usedSec, capSec: snap.capSec, which });
                    }
                  });
              }
            }
          }
        }
      } catch (err) {
        console.warn("[partner-pool] partner_pool_unavailable", sessionId, (err as Error)?.message);
      }
    }

    // Fire-and-forget geolocation — a down ip-api can never sink the save.
    if (clientIp) {
      void lookupGeo(clientIp)
        .then((loc) => {
          if (loc) return TutorSession.updateOne({ sessionId }, { $set: { location: loc } });
        })
        .catch((err) => console.error("Geo lookup failed:", err));
    }

    // Additive response fields (2026-10-03), server-computed:
    //   priorActiveSeconds — active seconds the saving mount does not itself
    //     cover (union of all attempts minus this mount's own duration); the
    //     embed adds its own running duration to this for evelyn:session_ended.
    //   activeSeconds — the cumulative `duration` just stored (present only
    //     when this save carried a duration).
    return NextResponse.json({
      success: true,
      sessionId: session?.sessionId ?? sessionId,
      ...(attemptPlan
        ? {
            priorActiveSeconds: attemptPlan.priorActiveSec,
            ...(attemptPlan.activeSec != null ? { activeSeconds: attemptPlan.activeSec } : {}),
          }
        : {}),
      // Partner minute pool state after this charge (only for pooled partners).
      ...(pool ? { pool } : {}),
    });
  } catch (error) {
    console.error("Session usage error:", error);

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    // Mongoose validation error
    if (
      error instanceof Error &&
      error.name === "ValidationError"
    ) {
      return NextResponse.json(
        { error: "Validation failed", details: error.message },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
