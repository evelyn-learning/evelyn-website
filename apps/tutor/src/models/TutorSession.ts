import mongoose, { Schema, Document } from "mongoose";
import type { LearnerSummaryV1 } from "@/lib/tutor/portal/learner-summary";

export interface ITokenUsage {
  operation: string;
  inputTokens: number;
  outputTokens: number;
  timestamp: Date;
  // Realtime API audio/text token breakdown
  inputAudioTokens?: number;
  outputAudioTokens?: number;
  inputTextTokens?: number;
  outputTextTokens?: number;
  // Claude-brain prompt-cache buckets + GPT-Realtime-2 cached input. The
  // client has sent these since 2026-07-08 (A1) but the schema lacked them,
  // so Mongoose silently DROPPED them on every save — added 2026-08-30.
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  inputCachedTokens?: number;
  // Serving model id (model-registry era) — lets admin views price per model.
  model?: string;
}

export interface ITranscriptEntry {
  role: "student" | "tutor" | "system";
  text: string;
  timestamp: Date;
  whiteboardCommands?: Record<string, unknown>[];
  pedagogicalIntent?: string;
}

export interface IWhiteboardEntry {
  action: string;
  data: Record<string, unknown>;
  timestamp: Date;
  sourceMessageIndex?: number;
}

export interface IDebugEvent {
  type: 'noise_filtered' | 'duplicate_response' | 'whiteboard_false_claim' | 'whiteboard_validation_pass' | 'context_loss' | 'mic_mute' | 'mic_unmute' | 'image_upload' | 'tool_call' | 'tool_call_error' | 'vad_speech_started' | 'vad_speech_stopped' | 'error' | 'info';
  message: string;
  timestamp: Date;
  data?: Record<string, unknown>;
}

export interface ITutorSession extends Document {
  sessionId: string;
  studentName?: string;
  /** Demo gate (2026-08-29): server-stamped from the verified grant cookie. */
  studentEmail?: string;
  /** A2: partner's stable student id from the embed token (name fallback). */
  studentId?: string;
  /** Embed lesson's tutor languages (e.g. ['en','ja']); [1] = the summary's support language. */
  tutorLanguages?: string[];
  subject: string;
  topic: string;
  level: string;
  sessionGoal: "practice" | "homework-help" | "concept-review" | "test-prep" | "catch-up" | "challenge" | "mock-review";
  inputMode: "text" | "voice";
  voiceEngine?: "classic" | "realtime" | "realtime-2" | "realtime-validated" | "claude-brain" | "gemini-live";
  startedAt: Date;
  /** When the session was last sat down to: the start of its latest attempt. Equal to `startedAt` until it is
   *  resumed. The admin list orders and dates sessions by it. Absent on documents saved before 2026-11-17. */
  lastStartedAt?: Date;
  endedAt?: Date;
  duration?: number;
  /** Additive (2026-10-03): one entry per page-mount ATTEMPT of this session,
   *  keyed by that mount's start, holding that mount's own duration.
   *  `duration` above is the session's total ACTIVE seconds — these
   *  durations summed, so it includes earlier sittings of a resumed session
   *  and excludes the pauses between them (lib/tutor/recordings/
   *  active-seconds.ts). A resumed session saved before 2026-10-03 has no
   *  spans and its `duration` still covers only its latest attempt. The
   *  spans also give the wall span (last start + its duration − startedAt)
   *  and the attempt boundaries. See lib/tutor/recordings/session-span.ts. */
  attemptSpans?: Array<{ startedAt: Date; duration: number; endedAt?: Date }>;
  /** Partner minute pool (lib/tutor/portal/partner-pool-store.ts): one entry per
   *  sitting (page mount), keyed by the moment the tutor engaged; `chargedSec`
   *  is the wall-clock seconds already debited from the partner's pool for it.
   *  Absent for every non-pooled partner. */
  poolCharges?: Array<{ engagedAt: Date; chargedSec: number }>;
  messageCount: number;
  whiteboardItemCount: number;
  transcript: ITranscriptEntry[];
  whiteboardCommands: IWhiteboardEntry[];
  tokenUsage: ITokenUsage[];
  debugEvents: IDebugEvent[];
  totalInputTokens: number;
  totalOutputTokens: number;
  estimatedCost: number;
  status: "active" | "completed" | "abandoned";
  hasAudio?: boolean;
  source?: "tutor" | "embed" | "showcase" | "test";
  /** Embed token partner_id — which partner platform hosted the session. */
  sourcePartnerId?: string;
  /** Origin of the page embedding the tutor iframe (ancestorOrigins/referrer). */
  sourceHost?: string;
  /** Which developer package made the session's link: the token's `sdk` claim, e.g. `js/0.1.2`
   *  (lib/tutor/portal/client-sdk.ts). Set on insert; absent for a hand-built link and for every session
   *  from before 2026-12-14. For the owner's pages only: nothing in a lesson reads it. */
  clientSdk?: string;
  /** Whether the session's link let the student change the lesson's language (the token's
   *  `switch_languages` claim). Set on insert when the save carried a token; absent before 2026-12-14.
   *  For the owner's view only: the lesson reads the claim itself, never this field. */
  linkLanguageSwitch?: boolean;
  /** First-hop client IP captured on session insert (admin debugging). */
  clientIp?: string;
  /** Geolocated from clientIp at capture time (ip-api.com); city='Local' for private IPs. */
  location?: { city?: string; region?: string; country?: string };
  // Topics the student struggled with this session, ordered by frequency.
  // Populated on session end from the weakness tracker. Future sessions
  // can use this to surface targeted review at the start.
  weakTopics?: Array<{ topic: string; count: number }>;
  // Topics covered in this session, in order of first appearance.
  topicsCovered?: string[];
  // Step 4 (2026-08-25) — AUTHORED concept ids taught this session, resolved
  // from `topicsCovered` against the topic's 4th-level concepts. Additive and
  // parallel: `topicsCovered` stays the source of truth, so if tagging proves
  // noisy the portal's per-node rows can be rebuilt rather than being wrong
  // permanently. Empty for the 256 leaves that predate Step 4.
  conceptsCovered?: string[];
  // Lesson-phase position checkpoint (portal contract v1.2.0 — additive).
  // Written on each segment advance / mark_segment_complete so an abrupt
  // close (reload, tab-kill) still leaves a durable position the portal can
  // read (GET /api/portal/v1/session-progress) and resume from.
  lessonProgress?: {
    lessonPlanId: string;
    currentSegmentId: string;
    completedSegmentIds: string[];
    updatedAt: Date;
  };
  // GDI learner home: stored EN/JA summary, written once via an atomic claim.
  learnerSummary?: {
    status: 'pending' | 'ready' | 'failed';
    summary?: LearnerSummaryV1;
    turnCount: number;
    version: number;
    updatedAt: Date;
    error?: string;
  };
}

const TokenUsageSchema = new Schema<ITokenUsage>(
  {
    operation: {
      type: String,
      required: true,
    },
    inputTokens: {
      type: Number,
      required: true,
    },
    outputTokens: {
      type: Number,
      required: true,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
    inputAudioTokens: { type: Number },
    outputAudioTokens: { type: Number },
    inputTextTokens: { type: Number },
    outputTextTokens: { type: Number },
    cacheReadTokens: { type: Number },
    cacheCreationTokens: { type: Number },
    inputCachedTokens: { type: Number },
    model: { type: String },
  },
  { _id: false }
);

const TranscriptEntrySchema = new Schema<ITranscriptEntry>(
  {
    role: {
      type: String,
      enum: ["student", "tutor", "system"],
      required: true,
    },
    text: {
      type: String,
      required: true,
    },
    timestamp: {
      type: Date,
      required: true,
    },
    whiteboardCommands: {
      type: [Schema.Types.Mixed],
      default: undefined,
    },
    pedagogicalIntent: {
      type: String,
    },
  },
  { _id: false }
);

const WhiteboardEntrySchema = new Schema<IWhiteboardEntry>(
  {
    action: {
      type: String,
      required: true,
    },
    data: {
      type: Schema.Types.Mixed,
      default: {},
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
    sourceMessageIndex: {
      type: Number,
    },
  },
  { _id: false }
);

const DebugEventSchema = new Schema<IDebugEvent>(
  {
    type: {
      type: String,
      required: true,
    },
    message: {
      type: String,
      required: true,
      maxlength: 500,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
    data: {
      type: Schema.Types.Mixed,
    },
  },
  { _id: false }
);

const TutorSessionSchema = new Schema<ITutorSession>(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
    },
    studentName: {
      type: String,
    },
    // Demo gate (2026-08-29): the mandatory demo email, stamped server-side
    // on insert from the verified demo-grant cookie — never client-supplied.
    studentEmail: {
      type: String,
      maxlength: 254,
    },
    // A2 (2026-07-08): the partner's stable student id from the embed token.
    // Lets the admin list resolve a display name when a session's own
    // studentName never arrived (double-start minted a token without
    // student_name → the record that actually ran showed "Anonymous").
    studentId: {
      type: String,
      index: true,
    },
    subject: {
      type: String,
      required: true,
    },
    topic: {
      type: String,
      required: true,
    },
    level: {
      type: String,
      required: true,
    },
    sessionGoal: {
      type: String,
      enum: ["practice", "homework-help", "concept-review", "test-prep", "catch-up", "challenge", "mock-review"],
      required: true,
    },
    inputMode: {
      type: String,
      enum: ["text", "voice"],
      required: true,
    },
    voiceEngine: {
      type: String,
      enum: ["classic", "realtime", "realtime-2", "realtime-validated", "claude-brain", "gemini-live"],
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    lastStartedAt: {
      type: Date,
    },
    endedAt: {
      type: Date,
    },
    duration: {
      type: Number,
    },
    attemptSpans: {
      type: [
        new Schema(
          { startedAt: { type: Date, required: true }, duration: { type: Number, required: true }, endedAt: { type: Date } },
          { _id: false },
        ),
      ],
      default: undefined,
    },
    poolCharges: {
      type: [
        new Schema(
          { engagedAt: { type: Date, required: true }, chargedSec: { type: Number, required: true } },
          { _id: false },
        ),
      ],
      default: undefined,
    },
    messageCount: {
      type: Number,
      default: 0,
    },
    whiteboardItemCount: {
      type: Number,
      default: 0,
    },
    transcript: {
      type: [TranscriptEntrySchema],
      default: [],
    },
    whiteboardCommands: {
      type: [WhiteboardEntrySchema],
      default: [],
    },
    tokenUsage: {
      type: [TokenUsageSchema],
      default: [],
    },
    debugEvents: {
      type: [DebugEventSchema],
      default: [],
    },
    totalInputTokens: {
      type: Number,
      default: 0,
    },
    totalOutputTokens: {
      type: Number,
      default: 0,
    },
    estimatedCost: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ["active", "completed", "abandoned"],
      default: "active",
    },
    hasAudio: {
      type: Boolean,
      default: false,
    },
    source: {
      type: String,
      enum: ["tutor", "embed", "showcase", "test"],
      default: "tutor",
    },
    sourcePartnerId: {
      type: String,
    },
    sourceHost: {
      type: String,
    },
    clientSdk: {
      type: String,
    },
    linkLanguageSwitch: {
      type: Boolean,
    },
    clientIp: { type: String },
    location: {
      type: new Schema(
        {
          city: { type: String },
          region: { type: String },
          country: { type: String },
        },
        { _id: false },
      ),
      default: undefined,
    },
    weakTopics: {
      type: [{ topic: String, count: Number }],
      default: [],
    },
    topicsCovered: {
      type: [String],
      default: [],
    },
    conceptsCovered: {
      type: [String],
      default: [],
    },
    lessonProgress: {
      type: new Schema(
        {
          lessonPlanId: { type: String, required: true },
          currentSegmentId: { type: String, default: "" },
          completedSegmentIds: { type: [String], default: [] },
          updatedAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: undefined,
    },
    tutorLanguages: { type: [String], default: undefined },
    learnerSummary: {
      type: new Schema(
        {
          status: { type: String, enum: ['pending', 'ready', 'failed'], required: true },
          summary: { type: Schema.Types.Mixed },
          turnCount: { type: Number, required: true },
          version: { type: Number, required: true },
          updatedAt: { type: Date, default: Date.now },
          error: { type: String },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  {
    timestamps: true,
  }
);

// Query indexes
TutorSessionSchema.index({ status: 1, startedAt: -1 });
TutorSessionSchema.index({ lastStartedAt: -1, startedAt: -1 });
TutorSessionSchema.index({ subject: 1, topic: 1 });
// Learner home: one learner's sessions, newest first.
TutorSessionSchema.index({ sourcePartnerId: 1, studentId: 1, startedAt: -1 });
// Demo gate (2026-08-29): makes "N demos from this IP, when" queryable —
// clientIp was captured from day one but never indexed, so the abuse
// baseline had to be computed by collection scan.
TutorSessionSchema.index({ clientIp: 1, startedAt: -1 });

// Sessions are kept: nothing expires them (Praveen, 2026-11-17). Until then this index deleted a session 180 days
// after its FIRST start, so one opened in July and taken again in November would have gone in January.
// The index on the database must be dropped once for this to take effect (an index with the same key and other
// options is not replaced): db.tutorsessions.dropIndex('startedAt_1'), after which this plain one is built.
TutorSessionSchema.index({ startedAt: 1 });

export const TutorSession =
  mongoose.models.TutorSession ||
  mongoose.model<ITutorSession>("TutorSession", TutorSessionSchema);
