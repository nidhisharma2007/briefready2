import test from "node:test";
import assert from "node:assert/strict";
import { buildBrief, checkBrief } from "../lib/proposal.js";
import { createProject } from "../lib/store.js";
import {
  addMessage,
  decide,
  projectAnalysis,
  proposals,
  recompute,
  submitQuestionAnswer,
  updateQuestionStatus,
} from "../lib/workflow.js";

function makeProject(text) {
  const p = createProject("clarify-val-test", false);
  if (text) {
    addMessage(p, text);
    projectAnalysis(p);
  }
  return p;
}

test("[05] Inline answer records original reply, creates pending proposal linked to exact project/question/req without mutating approved facts until accepted", () => {
  const p = makeProject("Build a dental clinic website with service pages and enquiry form.");
  const budgetQ = p.questions.find((q) => {
    const r = p.analysis.requirements.find((x) => x.id === q.related);
    return r && r.area === "budget";
  });
  const timelineQ = p.questions.find((q) => {
    const r = p.analysis.requirements.find((x) => x.id === q.related);
    return r && r.area === "timeline";
  });
  assert.ok(budgetQ, "Expected an open budget question");
  assert.ok(timelineQ, "Expected an open timeline question");

  const budgetReq = p.analysis.requirements.find((x) => x.id === budgetQ.related);
  const timelineReq = p.analysis.requirements.find((x) => x.id === timelineQ.related);
  const prevBudgetStatus = budgetReq.status;
  const prevTimelineStatus = timelineReq.status;

  // Save inline answer on timeline question
  const res = submitQuestionAnswer(p, timelineQ, "20 January 2027");
  assert.equal(res.kind, "clear");
  assert.equal(res.proposal_created, true);
  assert.equal(res.proposals.length, 1);

  const prop = res.proposals[0];
  assert.equal(prop.question_id, timelineQ.id);
  assert.equal(prop.related, timelineReq.id);
  assert.equal(prop.decision, "pending");
  assert.equal(prop.evidence.quote, "20 January 2027");

  // Saving alone must NOT modify approved facts or other questions
  assert.equal(timelineReq.status, prevTimelineStatus);
  assert.equal(budgetReq.status, prevBudgetStatus);
  assert.ok(timelineQ.responses.length === 1);
  assert.equal(timelineQ.responses[0].text, "20 January 2027");

  // Edit and accept updates ONLY the linked timeline requirement
  decide(p, prop, true, { description: "Launch target: 20 January 2027 (soft launch 15 January 2027)." });
  assert.equal(timelineReq.status, "confirmed");
  assert.match(timelineReq.description, /20 January 2027/);
  assert.equal(timelineQ.status, "answered");
  assert.equal(timelineQ.closure_type, "evidence");
  assert.equal(budgetReq.status, prevBudgetStatus, "Unrelated budget requirement must not change");
});

test("[05] Inline answer Reject leaves question open, preserves response history, and allows follow-up acceptance", () => {
  const p = makeProject("Create a logistics fleet dashboard for dispatchers.");
  const q = p.questions.find((item) => {
    const r = p.analysis.requirements.find((x) => x.id === item.related);
    return r && r.area === "budget";
  });
  assert.ok(q);
  const r = p.analysis.requirements.find((x) => x.id === q.related);

  const first = submitQuestionAnswer(p, q, "₹45,000");
  assert.equal(first.proposal_created, true);
  decide(p, first.proposals[0], false);
  assert.equal(q.last_decision, "rejected");
  assert.equal(q.responses[0].decision, "rejected");
  assert.notEqual(r.status, "confirmed");
  assert.equal(q.status, "open");

  const second = submitQuestionAnswer(p, q, "₹60,000 total budget");
  assert.equal(second.proposal_created, true);
  assert.equal(q.responses.length, 2, "Earlier rejected response must remain visible");
  decide(p, second.proposals[0], true);
  assert.equal(r.status, "confirmed");
  assert.equal(q.status, "answered");
  assert.equal(q.closure_type, "evidence");
  assert.equal(q.responses[1].decision, "approved");
});

test("[06] Rejects empty/whitespace answers and keeps uncertain English, Hindi, Hinglish, and typo replies unresolved", () => {
  const p = makeProject("Build a tutoring academy portal for students and parents.");
  const q = p.questions.find((item) => item.status === "open");
  assert.ok(q);

  assert.throws(() => submitQuestionAnswer(p, q, ""), /Enter an answer/i);
  assert.throws(() => submitQuestionAnswer(p, q, "   \n\t  "), /Enter an answer/i);

  const uncertainSamples = [
    "Maybe",
    "not sure",
    "decide later",
    "deside later",
    "mayb",
    "TBD",
    "let me check",
    "shayad",
    "pata nahi",
    "baad mein",
    "शायद",
    "पता नहीं",
    "बाद में",
  ];
  for (const reply of uncertainSamples) {
    const out = submitQuestionAnswer(p, q, reply);
    assert.equal(out.kind, "uncertain", `Expected "${reply}" to stay uncertain`);
    assert.equal(out.proposal_created, false, `No proposal should be created for "${reply}"`);
    assert.notEqual(q.status, "answered");
    assert.ok(q.follow_up, `Expected follow-up prompt for "${reply}"`);
  }
});

test("[06] Partial responses preserve useful detail, set focused follow-up, and keep question partially answered", () => {
  const p = makeProject("Build an event venue showcase website.");
  const budgetQ = p.questions.find((item) => {
    const r = p.analysis.requirements.find((x) => x.id === item.related);
    return r && r.area === "budget";
  });
  assert.ok(budgetQ);

  // Tentative budget (Hinglish + number)
  const r1 = submitQuestionAnswer(p, budgetQ, "shayad ₹40,000 ke aas paas");
  assert.equal(r1.kind, "partial");
  assert.equal(r1.proposal_created, false);
  assert.equal(budgetQ.status, "partial");
  assert.match(budgetQ.follow_up, /exact|confirm|amount|currency/i);

  // Rough timeline reply
  const timeQ = p.questions.find((item) => {
    const r = p.analysis.requirements.find((x) => x.id === item.related);
    return r && r.area === "timeline";
  });
  assert.ok(timeQ);
  const r2 = submitQuestionAnswer(p, timeQ, "around next month maybe");
  assert.equal(r2.kind, "partial");
  assert.equal(timeQ.status, "partial");
  assert.match(timeQ.follow_up, /date|window|timing/i);

  // Multi-part question answered only partially
  const multiQ = {
    id: "q_multi",
    related: budgetQ.related,
    text: "What is the budget and target launch date?",
    status: "open",
  };
  p.questions.push(multiQ);
  const r3 = submitQuestionAnswer(p, multiQ, "₹50,000");
  assert.equal(r3.kind, "partial");
  assert.match(r3.follow_up, /date|timeline/i);

  // Conditional yes
  const r4 = submitQuestionAnswer(p, timeQ, "Yes but need to confirm date with our manager");
  assert.equal(r4.kind, "partial");
  assert.equal(r4.proposal_created, false);
});

test("[06] Unlinked 'yes' across multiple open questions throws AMBIGUOUS_REPLY with candidate questions", () => {
  const p = makeProject("Build a neighbourhood pharmacy catalogue site.");
  const openQs = p.questions.filter((q) => q.status === "open");
  assert.ok(openQs.length >= 2, "Need at least two open questions");

  const src = addMessage(p, "yes", "client reply", { reply: true });
  let caught = null;
  try {
    proposals(p, [src]);
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, "Expected ambiguous affirmation to throw");
  assert.equal(caught.code, "AMBIGUOUS_REPLY");
  assert.equal(caught.status, 422);
  assert.ok(Array.isArray(caught.details?.candidates) && caught.details.candidates.length >= 2);
});

test("[06] Manual Mark answered requires confirmation, keeps requirement unconfirmed, does not inflate readiness, and can be reopened", () => {
  const p = makeProject("Build a catering enquiry site with menu highlights.");
  const q = p.questions.find((item) => {
    const r = p.analysis.requirements.find((x) => x.id === item.related);
    return r && r.status === "missing";
  });
  assert.ok(q);
  const req = p.analysis.requirements.find((x) => x.id === q.related);
  const scoreBefore = p.analysis.score;

  // Without confirmation -> rejected
  assert.throws(
    () => updateQuestionStatus(p, q, { status: "answered" }),
    (err) => err.code === "CONFIRMATION_REQUIRED" && err.status === 422,
  );
  assert.equal(q.status, "open");

  // With explicit confirmation -> manually_closed, requirement untouched, readiness unchanged
  updateQuestionStatus(p, q, {
    status: "answered",
    confirm_manual: true,
    reason: "Discussed offline; awaiting written confirmation",
  });
  recompute(p);
  assert.equal(q.status, "manually_closed");
  assert.equal(q.closure_type, "manual_closed");
  assert.equal(req.status, "missing", "Manual close must NOT confirm requirement");
  assert.equal(p.analysis.score, scoreBefore, "Manual close must NOT inflate readiness");

  // Check brief transparently surfaces manually closed unresolved requirement
  const report = checkBrief(p);
  assert.ok(report.issues.some((i) => i.kind === "manual_closure_unresolved" && i.target_question_id === q.id));

  // Reopen works cleanly
  updateQuestionStatus(p, q, { status: "open" });
  assert.equal(q.status, "open");
  assert.equal(q.closure_type, undefined);
});

test("[07] Check brief detects Phase 1 ₹31,000 vs ₹25,000 mismatch (high), allows legitimate Phase 1 vs Phase 2 difference, and clears after fix", () => {
  const p = makeProject("Build a coaching portal. Phase 1 budget is ₹25,000. Phase 2 budget is ₹25,000.");
  // First verify equal baseline has no money mismatch
  let report = checkBrief(p);
  assert.equal(report.issues.some((i) => i.kind === "money_mismatch"), false);

  // Legitimate difference: Phase 1 = ₹31,000, Phase 2 = ₹25,000 across ALL surfaces -> NO mismatch!
  const p1 = p.analysis.requirements.find((r) => r.area === "budget" && /phase 1/i.test(r.description));
  assert.ok(p1);
  p1.description = "Phase 1 budget is ₹31,000.";
  buildBrief(p);
  report = checkBrief(p);
  assert.equal(report.issues.some((i) => i.kind === "money_mismatch"), false, "Different phases may legitimately have different prices");

  // Now simulate Phase 1 mismatch: Budget draft says ₹31,000 while Instruction still says ₹25,000
  const instr = p.brief.find((s) => s.id === "instruction");
  instr.text = "Build a coaching portal. Phase 1 budget is ₹25,000. Phase 2 budget is ₹25,000.";
  instr.manual = true;
  report = checkBrief(p);
  const mismatch = report.issues.find((i) => i.kind === "money_mismatch");
  assert.ok(mismatch, "Expected Phase 1 ₹31,000 vs ₹25,000 mismatch to be detected");
  assert.equal(mismatch.severity, "high");
  assert.ok(mismatch.affected_values.some((v) => v.includes("31,000") || v.includes("31000")));
  assert.ok(mismatch.affected_values.some((v) => v.includes("25,000") || v.includes("25000")));
  assert.ok(mismatch.proposed_correction);
  assert.equal(mismatch.target_section, "budget");

  // Fix instruction and rerun -> stale mismatch disappears!
  instr.text = "Build a coaching portal. Phase 1 budget is ₹31,000. Phase 2 budget is ₹25,000.";
  instr.manual = false;
  buildBrief(p);
  report = checkBrief(p);
  assert.equal(report.issues.some((i) => i.kind === "money_mismatch"), false, "Rerun after fix must clear stale result");
});

test("[07] Check brief detects currency mismatch, date mismatch, page count mismatch, excluded scope leakage, dependency contradiction, and stale output revision", () => {
  const p = makeProject("Build a 5-page bakery website with delivery by 10 January 2027. Budget is ₹40,000.");
  // Add an excluded requirement + leaking instruction + dependent active requirement + currency/date/page mismatches
  p.analysis.requirements.push(
    {
      id: "r_excl_pay",
      area: "scope",
      title: "Exclude online payments",
      description: "No online payments or prepaid checkout in phase 1.",
      status: "excluded",
      evidence: [{ source: p.sources[0].id, quote: "bakery website", verification: "exact" }],
    },
    {
      id: "r_dep_receipt",
      area: "features",
      title: "Payment receipt email",
      description: "Send automated receipt after checkout.",
      status: "confirmed",
      evidence: [{ source: p.sources[0].id, quote: "bakery website", verification: "exact" }],
    },
  );
  p.analysis.relationships.push({
    source: "r_excl_pay",
    target: "r_dep_receipt",
    type: "dependency",
    status: "confirmed",
  });
  buildBrief(p);

  const instr = p.brief.find((s) => s.id === "instruction");
  instr.manual = true;
  instr.text = "Build an 8-page bakery website with delivery by 25 February 2027. Budget is $600. All bookings must be prepaid online at checkout.";
  p.brief_rev = p.rev + 2; // simulate stale output revision

  const report = checkBrief(p);
  const kinds = new Set(report.issues.map((i) => i.kind));

  assert.ok(kinds.has("currency_mismatch"), "Expected currency mismatch (INR vs USD)");
  assert.ok(kinds.has("timeline_mismatch"), "Expected timeline mismatch (10 Jan vs 25 Feb)");
  assert.ok(kinds.has("page_count_mismatch"), "Expected page count mismatch (5 vs 8 pages)");
  assert.ok(kinds.has("excluded_scope_leak"), "Expected excluded scope leak for prepaid online checkout");
  assert.ok(kinds.has("dependency_contradiction"), "Expected dependency contradiction on excluded item");
  assert.ok(kinds.has("stale_revision"), "Expected stale output revision warning");

  for (const k of ["currency_mismatch", "timeline_mismatch", "excluded_scope_leak", "dependency_contradiction"]) {
    const iss = report.issues.find((i) => i.kind === k);
    assert.equal(iss.severity, "high", `Expected ${k} to be high priority`);
    assert.ok(iss.proposed_correction);
    assert.ok(iss.action_label);
  }
});

test("[05]/[06]/[07] Live HTTP smoke: inline answer endpoint, manual closure 422 guard, and Check brief endpoint", async () => {
  const base = "http://127.0.0.1:3000";
  const pageRes = await fetch(`${base}/workspace`);
  assert.equal(pageRes.status, 200);
  const html = await pageRes.text();
  const csrfMatch = html.match(/name="csrf-token"\s+content="([^"]+)"/);
  assert.ok(csrfMatch, "Expected CSRF token");
  const csrf = csrfMatch[1];
  const cookie = (pageRes.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  const headers = { "Content-Type": "application/json", "X-CSRF-Token": csrf, Cookie: cookie };

  const created = await (await fetch(`${base}/api/projects`, { method: "POST", headers, body: JSON.stringify({ title: "Clinic QA" }) })).json();
  const pid = created.id;

  await fetch(`${base}/api/projects/${pid}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text: "Build a dental clinic booking website for patients in Pune. Include services and contact details." }),
  });
  const analysed = await (await fetch(`${base}/api/projects/${pid}/analyse`, { method: "POST", headers, body: JSON.stringify({}) })).json();
  const budgetQ = (analysed.questions || []).find((q) => q.status === "open" && q.related === "gap_budget");
  const timelineQ = (analysed.questions || []).find((q) => q.status === "open" && q.related === "gap_timeline");
  const openQ = budgetQ || (analysed.questions || []).find((q) => q.status === "open");
  assert.ok(openQ, "Expected an open question");
  assert.ok(timelineQ, "Expected an open timeline question");

  // 1. Empty inline answer -> 422
  const emptyRes = await fetch(`${base}/api/projects/${pid}/questions/${openQ.id}/answer`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text: "   " }),
  });
  assert.equal(emptyRes.status, 422);

  // 2. Manual close without confirmation -> 422
  const unconfirmedClose = await fetch(`${base}/api/projects/${pid}/questions/${openQ.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "answered" }),
  });
  assert.equal(unconfirmedClose.status, 422);

  // 3. Uncertain Hindi reply -> 200, stays open, no proposal
  const hindiRes = await fetch(`${base}/api/projects/${pid}/questions/${openQ.id}/answer`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text: "अभी पता नहीं" }),
  });
  assert.equal(hindiRes.status, 200);
  const hindiData = await hindiRes.json();
  assert.equal(hindiData.answer_result.kind, "uncertain");
  assert.equal(hindiData.answer_result.proposal_created, false);

  // 3b. Off-topic date pasted into budget question -> 200, does_not_answer, no bogus proposal
  if (budgetQ) {
    const offRes = await fetch(`${base}/api/projects/${pid}/questions/${budgetQ.id}/answer`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: "20 January 2027" }),
    });
    assert.equal(offRes.status, 200);
    const offData = await offRes.json();
    assert.equal(offData.answer_result.kind, "does_not_answer");
    assert.equal(offData.answer_result.proposal_created, false);
  }

  // 4. Clear inline answer to timeline question -> 200, creates pending proposal linked to exact question
  const clearRes = await fetch(`${base}/api/projects/${pid}/questions/${timelineQ.id}/answer`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text: "20 January 2027" }),
  });
  assert.equal(clearRes.status, 200);
  const clearData = await clearRes.json();
  assert.equal(clearData.answer_result.proposal_created, true);
  assert.equal(clearData.answer_result.proposals[0].question_id, timelineQ.id);

  // 5. Check brief endpoint returns rich validator fields
  const checkData = await (await fetch(`${base}/api/projects/${pid}/brief/check`, { headers: { Cookie: cookie } })).json();
  assert.ok(Array.isArray(checkData.issues));
  assert.ok(typeof checkData.checked_rev === "number");
  assert.ok(checkData.issues.some((i) => i.kind === "pending_decision"));
});
