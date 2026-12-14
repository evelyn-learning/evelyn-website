/**
 * One line per call to the partner API (/api/portal/v1/*), kept two weeks: what a developer needs when a call
 * fails ("bad signature", "timestamp too old") and what the dashboard's API log shows. No request or response
 * body is kept, and no query string (it can carry a student id). Collection `partnerapilogs`.
 *
 * 2026-12-14 (additive): `client` and `userAgent` say what made the call, so the owner's view can tell a
 * developer-package integration from direct calls (lib/tutor/portal/client-sdk.ts).
 */
import mongoose, { Schema, type Model } from 'mongoose';

export interface IPartnerApiLog {
  partnerId: string;
  at: Date;
  method: string;
  path: string;
  status: number;
  /** The `error` code of a refused call (the contract's vocabulary), when there is one. */
  error?: string;
  ms: number;
  /** The call's `x-evelyn-client` header in its strict form, e.g. `js/0.1.2`. Absent on a direct call. */
  client?: string;
  /** The call's User-Agent, at most 200 characters. */
  userAgent?: string;
  /** The calling server's address (first hop of x-forwarded-for, as nginx sets it). Owner's view only. */
  ip?: string;
}

const PartnerApiLogSchema = new Schema<IPartnerApiLog>({
  partnerId: { type: String, required: true },
  at: { type: Date, required: true, index: { expireAfterSeconds: 14 * 86400 } },
  method: { type: String, required: true },
  path: { type: String, required: true },
  status: { type: Number, required: true },
  error: { type: String },
  ms: { type: Number, required: true },
  client: { type: String },
  userAgent: { type: String },
  ip: { type: String },
}, { versionKey: false });
PartnerApiLogSchema.index({ partnerId: 1, at: -1 });

export const PartnerApiLog: Model<IPartnerApiLog> =
  (mongoose.models.PartnerApiLog as Model<IPartnerApiLog>) ||
  mongoose.model<IPartnerApiLog>('PartnerApiLog', PartnerApiLogSchema);
