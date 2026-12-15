/**
 * One row per rejected session link (2026-12-14), kept two weeks: a link whose token the engine refused
 * (expired, signature did not match, partner not known, used for another student) or whose partner had no
 * minutes left. What the owner's view and the partner's dashboard count by reason, so a partner whose links
 * fail can be told why. Collection `partnerlinkrejects`.
 *
 * `partnerId` is the id the token CLAIMED. `verified` says whether the signature had checked: when false the
 * id is only a claim (anyone can write a token naming any partner), which is why the writer
 * (lib/tutor/portal/link-reject.ts) caps the rows per claimed partner per hour and checks the id's shape.
 * The token is never stored, and nothing about the student.
 */
import mongoose, { Schema, type Model } from 'mongoose';

export interface IPartnerLinkReject {
  partnerId: string;
  verified: boolean;
  /** `expired`, `bad_signature`, `unknown_partner`, `student_mismatch`, `pool_exhausted`, `malformed`. */
  reason: string;
  at: Date;
  /** Origin of the page that embedded the session, when the refusing route knew it. */
  host?: string;
}

const PartnerLinkRejectSchema = new Schema<IPartnerLinkReject>({
  partnerId: { type: String, required: true },
  verified: { type: Boolean, required: true },
  reason: { type: String, required: true },
  at: { type: Date, required: true, index: { expireAfterSeconds: 14 * 86400 } },
  host: { type: String },
}, { versionKey: false });
PartnerLinkRejectSchema.index({ partnerId: 1, at: -1 });

export const PartnerLinkReject: Model<IPartnerLinkReject> =
  (mongoose.models.PartnerLinkReject as Model<IPartnerLinkReject>) ||
  mongoose.model<IPartnerLinkReject>('PartnerLinkReject', PartnerLinkRejectSchema);
