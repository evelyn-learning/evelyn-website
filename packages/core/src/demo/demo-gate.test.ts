import assert from "node:assert/strict";
import {
  DEMO_GATE_FREE_USES, DEMO_GATE_UNLOCKED_USES, addUse, gateStatus, interactionWeight, localDay,
  parseGateState, roleIsLead, usesFor, isPaidTool,
} from "./demo-gate";
import { isAutomatedDemoTraffic, isBotUserAgent, isDatacenterOrg } from "./bot-filter";

const today = "2026-12-08";
let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("ok", name); };

t("one run is one use: the request event is free, the result counts", () => {
  assert.equal(interactionWeight("tool_use", "analyze_text"), 0);
  assert.equal(interactionWeight("tool_use", "scan_complete"), 1);
  assert.equal(interactionWeight("tool_use", "solve_problem"), 0);
  assert.equal(interactionWeight("tool_use", "solution_generated"), 1);
  assert.equal(interactionWeight("tool_use", "essay_scored"), 1);
  assert.equal(interactionWeight("click", "load_sample"), 0);
});
t("four tutor replies make one use; student messages are free", () => {
  assert.equal(interactionWeight("message", "hi", "student"), 0);
  assert.equal(interactionWeight("message", "hello", "tutor") * 4, 1);
});
t("gate opens the form after the free uses, per tool", () => {
  let s = parseGateState(null, today);
  for (let i = 0; i < DEMO_GATE_FREE_USES - 1; i++) s = addUse(s, "math-solver", 1);
  assert.equal(gateStatus(s, "math-solver"), "open");
  s = addUse(s, "math-solver", 1);
  assert.equal(gateStatus(s, "math-solver"), "needs_form");
  assert.equal(gateStatus(s, "virtual-labs"), "open");
});
t("after the form: more uses, then the daily limit", () => {
  let s = { ...parseGateState(null, today), unlocked: true };
  for (let i = 0; i < DEMO_GATE_UNLOCKED_USES - 1; i++) s = addUse(s, "x", 1);
  assert.equal(gateStatus(s, "x"), "open");
  s = addUse(s, "x", 1);
  assert.equal(gateStatus(s, "x"), "daily_limit");
});
t("a new day clears the counts and keeps the unlock", () => {
  const raw = JSON.stringify({ day: "2026-12-07", uses: { x: 9 }, unlocked: true });
  const s = parseGateState(raw, today);
  assert.equal(usesFor(s, "x"), 0);
  assert.equal(s.unlocked, true);
});
t("bad storage content is a fresh state", () => {
  assert.deepEqual(parseGateState("{nope", today), { day: today, uses: {}, unlocked: false });
  assert.equal(usesFor(parseGateState(JSON.stringify({ day: today, uses: { x: "7" } }), today), "x"), 0);
});
t("localDay is the local calendar day", () => {
  assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});
t("students and parents are not leads", () => {
  assert.equal(roleIsLead("student"), false);
  assert.equal(roleIsLead("parent"), false);
  assert.equal(roleIsLead("librarian"), true);
});
t("crawlers are filtered, school Chromebooks are not", () => {
  const meta = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))";
  const cros = "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";
  assert.equal(isBotUserAgent(meta), true);
  assert.equal(isBotUserAgent("Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)"), true);
  assert.equal(isBotUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), true);
  assert.equal(isBotUserAgent(""), true);
  assert.equal(isBotUserAgent(cros), false);
  assert.equal(isBotUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7.5 Mobile/15E148 Safari/604.1"), false);
  assert.equal(isDatacenterOrg("Facebook, Inc."), true);
  assert.equal(isDatacenterOrg("AWS EC2 (ap-northeast-1)"), true);
  assert.equal(isDatacenterOrg("Los Angeles County Office of Education"), false);
  assert.equal(isDatacenterOrg("Spectrum"), false);
  assert.equal(isDatacenterOrg("Reliance Jio Infocomm Limited"), false);
  assert.equal(isAutomatedDemoTraffic(cros, "Google LLC"), true);
});
t("paid tools: one free use ever, then the sign-up panel; the form does not unlock them", () => {
  assert.equal(isPaidTool("plagiarism-detection"), true);
  assert.equal(isPaidTool("essay-ai"), true);
  assert.equal(isPaidTool("math-solver"), false);
  let s = parseGateState(null, today);
  assert.equal(gateStatus(s, "plagiarism-detection"), "open");
  s = addUse(s, "plagiarism-detection", 1);
  assert.equal(gateStatus(s, "plagiarism-detection"), "needs_account");
  assert.equal(gateStatus(s, "essay-ai"), "open", "each paid tool has its own free use");
  assert.equal(gateStatus({ ...s, unlocked: true }, "plagiarism-detection"), "needs_account");
  // The next day the daily counts reset; the paid tool's free use does not come back.
  const next = parseGateState(JSON.stringify(s), "2026-12-09");
  assert.equal(usesFor(next, "plagiarism-detection"), 0);
  assert.equal(gateStatus(next, "plagiarism-detection"), "needs_account");
});
t("paid tools: a use made today before this rule counts as the free use", () => {
  const old = JSON.stringify({ day: today, uses: { "plagiarism-detection": 2, "math-solver": 1 }, unlocked: false });
  const s = parseGateState(old, today);
  assert.equal(gateStatus(s, "plagiarism-detection"), "needs_account");
  assert.equal(gateStatus(s, "math-solver"), "open");
});
console.log(`${n} passed`);
