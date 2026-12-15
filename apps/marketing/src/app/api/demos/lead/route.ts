import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@core/db";
import { checkDailyLimit } from "@core/utils/rate-limit";
import { isBotUserAgent } from "@core/demo/bot-filter";
import { DEMO_GATE_ROLES, DEMO_GATE_ROLE_LABELS, roleIsLead } from "@core/demo/demo-gate";
import { ContactSubmission } from "@/models";
import { productFromParam } from "@/lib/crm/classify-contact";
import { upsertLeadWithTouches } from "@/lib/crm/upsert-lead";

// The form a visitor fills in after the free demo tries (see
// packages/core/src/demo/demo-gate.ts). Teachers, librarians, administrators,
// businesses and developers become CRM leads; students and parents are not
// asked for an email and only their role + school is kept, on the demo
// session, by the client's own tracking call.
const schema = z.object({
  productId: z.string().trim().min(1).max(60),
  productTitle: z.string().trim().max(120).optional(),
  role: z.enum(DEMO_GATE_ROLES),
  institution: z.string().trim().min(2).max(200),
  name: z.string().trim().min(2).max(200).optional(),
  email: z.string().trim().email().max(200).optional(),
});

export async function POST(request: NextRequest) {
  try {
    if (isBotUserAgent(request.headers.get("user-agent"))) {
      return NextResponse.json({ success: true, skipped: "bot" });
    }
    const forwarded = request.headers.get("x-forwarded-for");
    const ip = forwarded ? forwarded.split(",")[0].trim() : "unknown";
    const data = schema.parse(await request.json());
    if (!roleIsLead(data.role)) {
      return NextResponse.json({ success: true, lead: false });
    }
    if (!data.email || !data.name) {
      return NextResponse.json({ message: "Please add your name and work email." }, { status: 400 });
    }
    // Only the path that writes rows is capped. A whole school shares one IP
    // address, so the student path above must never count against it.
    if (!checkDailyLimit(ip, "demo-gate-lead", 20).allowed) {
      return NextResponse.json({ message: "Too many requests. Please try again tomorrow." }, { status: 429 });
    }

    await connectDB();
    const product = productFromParam(data.productId);
    const title = data.productTitle || data.productId;
    const roleLabel = DEMO_GATE_ROLE_LABELS[data.role];
    const subject = `Demo: ${title} (${roleLabel})`;
    const message = `${data.name}, ${roleLabel} at ${data.institution}, used the free tries of the ${title} demo and filled in the form to keep going.`;

    const submission = await ContactSubmission.create({
      name: data.name,
      email: data.email,
      company: data.institution,
      subject,
      message,
      source: "demo-gate",
      status: "new",
      reason: "demo_request",
      product,
    });

    try {
      await upsertLeadWithTouches({
        identity: { email: data.email, name: data.name, company: data.institution },
        source: "demo-gate",
        product,
        touches: [{
          at: new Date(),
          channel: "form",
          direction: "inbound",
          summary: subject.slice(0, 200),
          subject,
          body: message,
          from: data.email,
          to: "info@evelynlearning.com",
          externalId: `form:${submission._id}`,
          origin: "contact_form",
        }],
      });
    } catch (leadErr) {
      console.error("[CRM] demo-gate lead upsert failed:", leadErr);
    }

    return NextResponse.json({ success: true, lead: true }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ message: "Please check the form and try again." }, { status: 400 });
    }
    console.error("[demo-gate] lead error:", error);
    return NextResponse.json({ message: "Something went wrong. Please try again." }, { status: 500 });
  }
}
