import mongoose, { Schema, Document, Types } from 'mongoose';
import {
  DEFAULT_PILOT_CHECK_CEILING, DEFAULT_PILOT_DAYS, DEFAULT_RETENTION_DAYS, MEMBER_STATUSES, SCHOOL_PLANS,
  SCHOOL_ROLES, SCHOOL_TOOLS, type MemberStatus, type SchoolPlan, type SchoolRole, type SchoolTool,
} from '@/lib/schools/core';

// School workspace (docs/superpowers/specs/2026-12-09-school-workspace-design.md).
// Three collections in the `evelyn` database: schools, schoolmembers,
// schoolusages. No student text is stored in any of them.

export interface ISchool extends Document {
  name: string;
  slug: string;
  domains: string[];
  plan: SchoolPlan;
  pilotDays: number;
  pilotStartedAt?: Date | null;
  pilotCheckCeiling: number;
  licensedUntil?: Date | null;
  licensedStudents?: number | null;
  /** Personal accounts: checks bought so far (the balance is this minus the usage rows). */
  credits: number;
  tools: SchoolTool[];
  /** Students checking their own drafts. Not built yet; always false. */
  studentSelfCheck: boolean;
  retentionDays: number;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const SchoolSchema = new Schema<ISchool>(
  {
    name: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    domains: { type: [String], default: [], index: true },
    plan: { type: String, enum: SCHOOL_PLANS, default: 'pilot' },
    pilotDays: { type: Number, default: DEFAULT_PILOT_DAYS },
    pilotStartedAt: { type: Date, default: null },
    pilotCheckCeiling: { type: Number, default: DEFAULT_PILOT_CHECK_CEILING },
    licensedUntil: { type: Date, default: null },
    licensedStudents: { type: Number, default: null },
    credits: { type: Number, default: 0 },
    tools: { type: [String], enum: SCHOOL_TOOLS, default: [...SCHOOL_TOOLS] },
    studentSelfCheck: { type: Boolean, default: false },
    retentionDays: { type: Number, default: DEFAULT_RETENTION_DAYS },
    notes: String,
  },
  { timestamps: true }
);

export interface ISchoolMember extends Document {
  schoolId: Types.ObjectId;
  email: string;
  name?: string;
  role: SchoolRole;
  status: MemberStatus;
  /** The Teacher row that holds this person's Google connection. */
  teacherId?: Types.ObjectId | null;
  firstLoginAt?: Date | null;
  lastLoginAt?: Date | null;
  addedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const SchoolMemberSchema = new Schema<ISchoolMember>(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    email: { type: String, required: true, lowercase: true },
    name: String,
    role: { type: String, enum: SCHOOL_ROLES, default: 'teacher' },
    status: { type: String, enum: MEMBER_STATUSES, default: 'active' },
    teacherId: { type: Schema.Types.ObjectId, ref: 'Teacher', default: null },
    firstLoginAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    addedBy: String,
  },
  { timestamps: true }
);
// One row per person: an email belongs to one school.
SchoolMemberSchema.index({ email: 1 }, { unique: true });

export interface ISchoolUsage extends Document {
  schoolId: Types.ObjectId;
  memberId: Types.ObjectId;
  tool: SchoolTool;
  /** single | batch | classroom | compare | essay */
  source: string;
  at: Date;
}

const SchoolUsageSchema = new Schema<ISchoolUsage>({
  schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true },
  memberId: { type: Schema.Types.ObjectId, ref: 'SchoolMember', required: true },
  tool: { type: String, enum: SCHOOL_TOOLS, required: true },
  source: { type: String, default: 'single' },
  at: { type: Date, default: Date.now },
});
SchoolUsageSchema.index({ schoolId: 1, at: -1 });

export const School = (mongoose.models.School as mongoose.Model<ISchool>) || mongoose.model<ISchool>('School', SchoolSchema);
export const SchoolMember =
  (mongoose.models.SchoolMember as mongoose.Model<ISchoolMember>) || mongoose.model<ISchoolMember>('SchoolMember', SchoolMemberSchema);
export const SchoolUsage =
  (mongoose.models.SchoolUsage as mongoose.Model<ISchoolUsage>) || mongoose.model<ISchoolUsage>('SchoolUsage', SchoolUsageSchema);

// One live code per email address; the row deletes itself when the code expires.
export interface ISignInCode extends Document {
  email: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
const SignInCodeSchema = new Schema<ISignInCode>(
  {
    email: { type: String, required: true, lowercase: true, unique: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);
SignInCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// A pack bought by a personal account. `pending` from the moment the buyer
// is sent to the payment page; `credited` once the payment is confirmed and
// the checks are added (the status flip is what makes crediting happen once).
export interface IPersonalPurchase extends Document {
  schoolId: Types.ObjectId;
  stripeSessionId: string;
  packId: string;
  checks: number;
  amountCents: number;
  live: boolean;
  status: 'pending' | 'credited' | 'abandoned';
  creditedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
const PersonalPurchaseSchema = new Schema<IPersonalPurchase>(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    stripeSessionId: { type: String, required: true, unique: true },
    packId: { type: String, required: true },
    checks: { type: Number, required: true },
    amountCents: { type: Number, required: true },
    live: { type: Boolean, default: false },
    status: { type: String, enum: ['pending', 'credited', 'abandoned'], default: 'pending' },
    creditedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const SignInCode =
  (mongoose.models.SignInCode as mongoose.Model<ISignInCode>) || mongoose.model<ISignInCode>('SignInCode', SignInCodeSchema);
export const PersonalPurchase =
  (mongoose.models.PersonalPurchase as mongoose.Model<IPersonalPurchase>) ||
  mongoose.model<IPersonalPurchase>('PersonalPurchase', PersonalPurchaseSchema);
