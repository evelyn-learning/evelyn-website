# School workspace (institution dashboard) — design, v0

Status: nothing built. Written 2026-12-09; Praveen's answers of 12-09 are in (licence unlimited, no Voice Tutor in v1, student self-check as a per-school switch).

## Why

- Direction (Praveen 12-08): two kinds of customer. Developers have the
  sandbox dashboard on tutor.evelynlearning.com. Institutions (a school, a
  library, a district) have nothing: a school today gets an access-code page
  (`/showcase/plagiarism-detection`, one shared code) or the public demo.
  Individuals are demo-only.
- Evidence: in 30 days the public Plagiarism & AI Detection demo ran 397
  checks, nearly all students of one high school checking their own essays.
  That school trialled the tool in May with three teachers, was quoted
  $4 per student per year (about 500 students), asked privacy questions
  through its IT director, and said it would come back with a budget in the
  autumn. Nobody there has an account, so we cannot see who uses it, cap it,
  or bill it.
- Since 12-08 the public demos stop after 3 uses a day and ask who the
  visitor is. That closes the free route; the workspace is what a school
  moves to.

## What a school gets (v1)

1. **A school account**: name, the email domains that belong to it, one or
   more admins, a plan (pilot until a date, or licensed until a date for N
   students), the tools switched on. A licence is unlimited within fair use (Praveen 12-09); a pilot has a ceiling.
2. **Sign in with Google.** Anyone whose Google account is on one of the
   school's domains is in. No invitations, no passwords, no access codes.
   Role comes from a list the admin keeps: admin, teacher, everyone else on
   the domain is a student (if student access is on).
3. **Tools, v1: Plagiarism & AI Detection and AI Essay Scoring**, the full
   versions the access-code page has today: batch upload, Google Classroom
   import, history, report export. Voice Tutor is not part of the school workspace in v1
   (Praveen 12-09).
4. **Student self-check (optional per school)**: a student may check their
   own draft a few times a day. This is what the students are doing now on
   the public page; in the workspace the school decides whether it is
   allowed, and the teacher can see that a check was run (not the text).
5. **Admin page for the school**: members, checks run this month by
   teacher and by tool; plan and renewal date; data
   controls (retention period, delete everything).
6. **Owner view for us**: every school, plan, usage, last activity; create a
   school, extend a pilot, set a fair-use ceiling.

## What it is not (v1)

- No self-serve payment. A school licence is a quote, a DPA and an invoice;
  Stripe checkout can come when there are enough schools to need it.
- No LTI / Canvas. Google Classroom only, which is what the first school has.
- No student accounts beyond "signed in with the school's Google domain".

## Decisions taken as defaults (say if any is wrong)

| Question | Default | Reason |
|---|---|---|
| Where it lives | Marketing app, `www.evelynlearning.com/schools` | The two tools, the Teacher model, Google sign-in and the Classroom import are already there |
| Who creates a school | We do, from the owner view, after a "Request a pilot" form | A district needs a DPA before real student work goes in; three clicks for us |
| Pilot | 30 days, free, full tools, ceiling 2,000 checks | Long enough for one assignment cycle |
| Price | Per student per year, as already quoted: Plagiarism $4, Essay Scoring $3, both $6 | Keeps the March quote to the first school valid |
| Allowance | Unlimited for a licensed school (Praveen 12-09). Every check is still counted, and a quiet fair-use ceiling of 100 checks per licensed student per year alerts us, it does not block the school | A check costs about 4 to 5 cents in model spend, so $4 covers about 80; the ceiling is where a school starts to cost more than it pays |
| Student self-check | Off by default, school turns it on; 3 a day per student | The school decides its own policy |
| Retention | Results kept 30 days by default, school can choose 0 (nothing kept) to 365 | Matches what the first school was told ("30-day auto-expiry") |

## Data and privacy (binding: already promised in writing, May 2026)

- Student work is visible only to the teacher who submitted it (and to the
  student, for a self-check). School admins see counts, not text.
- We do not read submissions; support access is on request and logged.
- No student text in analytics or logs. (Fixed 12-09: the public demo's
  usage tracking had been keeping the first 2,000 characters of each
  submission.)
- Nothing is used to train models. Sub-processors as listed to the school.

## Build order

1. School, membership and usage models; Google sign-in gate by domain;
   owner view to create a school. (New collections in the `evelyn` database:
   `schools`, `schoolmembers`, `schoolusages`.)
2. `/schools` workspace shell with the two tools behind sign-in, each check
   counted; history per teacher with the retention
   rule.
3. School admin page (members, usage, plan, data controls).
4. Student self-check mode.
5. "Request a pilot" form on the product pages and in the demo gate's
   "Talk to us" link; pilot-ending email to the school, fair-use alert to us.
6. Retire the shared access code once the first school has moved over.

## Open questions for Praveen

1. Student self-check: built as a per-school switch, off by default, 3 a day
   per student. Confirm that students should have it at all.
