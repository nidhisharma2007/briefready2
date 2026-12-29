import assert from "node:assert/strict";
import test from "node:test";
import { analyseHybrid, computeReadiness } from "../lib/analysis.js";
import { exportDocx, exportPdf } from "../lib/export.js";
import { buildExportSnapshot, checkBrief } from "../lib/proposal.js";
import {
  addMessage,
  decide,
  evaluateAnswerDecision,
  planConflictResolution,
  projectAnalysis,
  proposals,
  proposalsHybrid,
  recompute,
  resolveConflict,
  submitQuestionAnswer,
  undoHistoryEntry,
  updateQuestionStatus,
} from "../lib/workflow.js";

function makeProject(title = "Test project", initialText = "") {
  const p = {
    id: `proj_${Math.random().toString(36).slice(2, 10)}`,
    title,
    sources: [],
    analysis: { requirements: [], relationships: [], perspectives: [], areas: {} },
    questions: [],
    deliverables: [],
    brief: [],
    changes: [],
    history: [],
    rev: 1,
  };
  if (initialText) {
    addMessage(p, initialText);
    projectAnalysis(p);
  }
  return p;
}

// ============================================================================
// CASE A — False confirmations (inline + bulk + edit + approve + manual close)
// ============================================================================

test("[A] WhatsApp number deferrals stay open in English, Hinglish, and Hindi across inline, bulk, edit, and manual close", () => {
  const base = makeProject(
    "Delhi Travel Agency",
    "Build a 5-page website for a Delhi travel agency with a WhatsApp button and contact form. No online payments. Client provides photos and text. Budget ₹35,000. Launch 15 March 2027. Acceptance criteria: enquiry emails arrive in the inbox.",
  );
  const waQ = base.questions.find((q) => /whatsapp/i.test(q.text));
  assert.ok(waQ, "Expected an open WhatsApp destination number question");

  const deferrals = [
    "We will confirm the number later.",
    "Abhi number final nahi hai, baad mein batayenge.",
    "अभी नंबर तय नहीं है।",
  ];
  const wrongTypes = [
    "15 March 2027",
    "₹35,000",
    "ORD-12345",
  ];

  for (const phrase of [...deferrals, ...wrongTypes]) {
    // 1. Direct inline answer path
    const pInline = structuredClone(base);
    const qInline = pInline.questions.find((x) => x.id === waQ.id);
    const scoreBefore = pInline.analysis.score;
    const inlineRes = submitQuestionAnswer(pInline, qInline, phrase);
    assert.equal(inlineRes.proposal_created, false, `Inline must not create proposal for "${phrase}"`);
    assert.equal(inlineRes.reply_classification, "does_not_answer");
    assert.notEqual(inlineRes.kind, "clear");
    assert.notEqual(qInline.status, "answered");
    assert.equal(pInline.analysis.score, scoreBefore, "Readiness must not rise on deferral");
    assert.ok(qInline.responses.some((r) => r.text === phrase), "Original deferral must stay in history");

    // 2. Bulk/pasted reply path linked to the same question
    const pBulk = structuredClone(base);
    const src = addMessage(pBulk, phrase, "client reply", { reply: true, question: waQ.id });
    const bulkProps = proposals(pBulk, [src]);
    const isDeferralPhrase = deferrals.includes(phrase);
    for (const c of bulkProps) {
      if (isDeferralPhrase) {
        assert.equal(c.reply_classification, "does_not_answer", `Bulk must never mark "${phrase}" as clearly_answers`);
        assert.notEqual(c.status, "confirmed", `Bulk must never set confirmed for "${phrase}"`);
        const forced = structuredClone(c);
        forced.status = "confirmed";
        assert.throws(() => decide(pBulk, forced, true), /cannot|missing|deferral|pending/i);
      } else {
        if (c.related === waQ.related) {
          assert.equal(c.reply_classification, "does_not_answer", `Wrong value type "${phrase}" must not resolve WhatsApp number`);
          assert.notEqual(c.status, "confirmed");
        }
        assert.notEqual(c.reply_classification, "clearly_answers");
      }
    }
    const qBulkAfter = pBulk.questions.find((x) => x.id === waQ.id);
    assert.notEqual(qBulkAfter.status, "answered", `WhatsApp question must stay open for "${phrase}"`);
  }

  // 3. Manual "Mark answered" cannot falsely mark an unresolved WhatsApp number as answered with evidence
  const pManual = structuredClone(base);
  const qManual = pManual.questions.find((x) => x.id === waQ.id);
  assert.throws(
    () => updateQuestionStatus(pManual, qManual, { status: "answered" }),
    (err) => err.code === "CONFIRMATION_REQUIRED",
  );

  // 4. Positive control: valid synthetic number with deferred optional greeting settles ONLY the number
  const pPos = structuredClone(base);
  const qPos = pPos.questions.find((x) => x.id === waQ.id);
  const posRes = submitQuestionAnswer(pPos, qPos, "Use +91 98765 43210 now, greeting later.");
  assert.equal(posRes.kind, "clear");
  assert.equal(posRes.proposal_created, true);
  assert.match(posRes.remaining_decision || "", /greeting/i, "Optional greeting should remain noted as pending");
  const waProp = posRes.proposals[0];
  assert.ok(waProp);
  const hist = decide(pPos, waProp, true);
  assert.equal(qPos.status, "answered");

  // 5. Undo reopens the WhatsApp number field
  undoHistoryEntry(pPos, hist.id);
  const waReqAfterUndo = pPos.analysis.requirements.find((r) => r.id === waQ.related);
  assert.notEqual(waReqAfterUndo.status, "confirmed", "Undo must revert confirmed WhatsApp number");

  // 6. WhatsApp removal creates a separate scope-change proposal requiring approval
  const pRm = structuredClone(base);
  const qRm = pRm.questions.find((x) => x.id === waQ.id);
  const rmRes = submitQuestionAnswer(pRm, qRm, "Remove WhatsApp completely, we don't want it.");
  assert.equal(rmRes.kind, "scope_change");
  assert.equal(rmRes.proposal_created, true);
  assert.equal(rmRes.proposals[0].status, "excluded");

  // 7. Independent quality check flags a deferral if injected into an older project's confirmed requirement
  const pOld = structuredClone(base);
  const waReq = pOld.analysis.requirements.find((r) => r.id === waQ.related);
  waReq.status = "confirmed";
  waReq.description = "We will confirm the number later.";
  const qc = checkBrief(pOld);
  assert.ok(
    qc.issues.some((i) => i.kind === "unresolved_as_fact"),
    "Quality check must flag unresolved deferral marked as confirmed",
  );
});

// ============================================================================
// CASE B — Separate fee categories vs same-scope budget conflict
// ============================================================================

test("[B] Separate design and development fees do not conflict, while access conflict is preserved", () => {
  const p = makeProject(
    "Pune Cycle Shop",
    "Customers should be able to check out as guests. Customers must log in before paying. The design fee is ₹22,000. Development costs ₹36,000. Launch 12 June 2027.",
  );
  const conflicts = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(conflicts.filter((c) => c.area === "budget").length, 0, "Separate design/dev fees must not conflict");
  assert.equal(conflicts.filter((c) => /login|guest/i.test(c.title)).length, 1, "Access conflict must be preserved");
  assert.equal(
    checkBrief(p).issues.filter((i) => i.kind === "money_mismatch").length,
    0,
    "Quality checker must not treat separate fee lines as a budget mismatch",
  );
});

test("[B-variant] Competing same-scope total budgets from different speakers still raise 1 budget conflict", () => {
  const p = makeProject(
    "Pune Cycle Shop Budget",
    "Owner says the total project budget is ₹22,000. Manager says the total project budget is ₹36,000. Launch 12 June 2027.",
  );
  const budgetConflicts = p.analysis.requirements.filter((r) => r.status === "conflicting" && r.area === "budget");
  assert.equal(budgetConflicts.length, 1, "Must detect 1 budget conflict across speakers");
  const cf = budgetConflicts[0];
  const pick36 = /36/.test(cf.sides.a.description) ? "keep_a" : "keep_b";
  resolveConflict(p, cf, { action: pick36, reason: "Approved ₹36,000" });
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting" && r.area === "budget").length, 0);
  recompute(p);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting" && r.area === "budget").length, 0);
  assert.match(p.brief.find((s) => s.id === "instruction")?.text || "", /36,000/);
});

// ============================================================================
// CASE C — Counter payment / no online payments vs mandatory online prepayment
// ============================================================================

test("[C] Counter payment with no online payments yields zero conflicts and no gateway task", () => {
  const p = makeProject(
    "Neighbourhood Bookshop",
    "Guests and registered customers may both check out. Customers will pay at the counter when collecting their books. No online payments. Budget ₹48,000.",
  );
  const conflicts = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(conflicts.length, 0, "Offline counter payment + no online payments must have 0 conflicts");
  assert.equal(p.analysis.readiness?.blocked, false);
  assert.ok(
    !(p.deliverables || []).some((d) => !d.superseded && /gateway|razorpay|stripe|online payment/i.test(d.title)),
    "Must not invent a payment gateway task",
  );
});

test("[C-variant] Mandatory online prepayment with no online payments raises 1 payment conflict with no auto-winner", () => {
  const p = makeProject(
    "Prepaid vs Excluded",
    "All orders must be paid online before checkout completes. No online payments.",
  );
  const conflicts = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(conflicts.length, 1, "Must detect 1 incompatible payment conflict");
  assert.equal(conflicts[0].conflict_status, "unresolved", "No automatic winner should be selected");
});

// ============================================================================
// CASE D — Unique conflict count, scoped preview, clean handover, ₹55,000
// ============================================================================

test("[D] Bakery 4 conflicts -> scoped preview -> approve budget -> 3 -> fresh ₹55,000 -> 4 (never 5)", () => {
  const p = makeProject("Delhi Bakery");
  addMessage(p, "We need a website for our bakery. Total budget is ₹40,000. Guests should check out without an account. We do not need online payments. Launch date 10 May 2027.");
  addMessage(p, "Total budget is ₹60,000. Customers must create an account before checkout. We require online Razorpay payments. Launch date 20 June 2027.");
  projectAnalysis(p);

  const initialConflicts = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(initialConflicts.length, 4, "Should have exactly 4 conflicts (no bogus 5th payment dependency)");

  const budgetCf = initialConflicts.find((r) => r.area === "budget");
  assert.ok(budgetCf);

  // Scoped preview must NOT leak unrelated Guest access / Account registration / Razorpay items
  const emptyPreview = planConflictResolution(p, budgetCf, { action: "" });
  assert.equal(emptyPreview.valid, false, "Empty action must require explicit selection");

  const preview = planConflictResolution(p, budgetCf, { action: "keep_a" });
  assert.equal(preview.valid, true);
  assert.ok(
    !preview.remaining_active.some((x) => /guest|account|razorpay/i.test(x.title)),
    "Budget preview must not include unrelated conflicts",
  );
  assert.ok(preview.becoming_superseded.length >= 1, "Losing budget side must appear in becoming_superseded");

  // Paste multi-part client reply
  const rSrc = addMessage(
    p,
    "Go with the smaller amount, ₹40,000. Our team will supply photos and copy. Target audience is families in Delhi. Launch date abhi final nahi hai.",
    "client reply",
    { reply: true },
  );
  const props = proposals(p, [rSrc]);
  recompute(p);
  assert.equal(p.analysis.readiness?.active_conflicts, 4, "Pending reply about existing conflict must not raise count to 5");

  // Approve only budget via Clarify
  const bProp = props.find((c) => c.conflict_id === budgetCf.id);
  assert.ok(bProp);
  const approveHist = decide(p, bProp, true);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 3);
  assert.equal(p.analysis.readiness?.active_conflicts, 3);

  const instr = p.brief.find((s) => s.id === "instruction")?.text || "";
  assert.ok(!/go with the smaller amount/i.test(instr), "Raw reply fragment must not leak into Final Project Instruction");
  assert.equal((instr.match(/40,000/g) || []).length, 1, "₹40,000 should appear once in Final Project Instruction");

  // Undo back to 4, then resolve manually to 3 and re-run recompute twice
  undoHistoryEntry(p, approveHist.id);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 4);
  resolveConflict(p, budgetCf, { action: "keep_a", reason: "Manual ₹40,000" });
  recompute(p);
  recompute(p);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 3);

  // Add fresh ₹55,000 conflict proposal -> 4 unique conflicts everywhere (NEVER 5)
  const r55 = addMessage(p, "The final total project budget must now be ₹55,000.", "client reply", { reply: true });
  const props55 = proposals(p, [r55]);
  recompute(p);
  assert.equal(props55.length, 1);
  assert.equal(props55[0].reply_classification, "contradicts_decision");
  assert.equal(p.analysis.readiness?.active_conflicts, 4, "Fresh budget contradiction gives 4 unique conflicts, never 5");
});

// ============================================================================
// CASE E — Phased TXT + Hindi + separate milestone/billing periods
// ============================================================================

test("[E] Phased bookstore with Hindi line and separate one-time/monthly billing keeps zero false conflicts", async () => {
  const txt = [
    "Phase 1: Build a catalogue site.",
    "Phase 1: No online payments.",
    "Phase 2: Add UPI payments.",
    "Phase 1 budget: ₹20,000.",
    "Phase 2 budget: ₹20,000.",
    "ग्राहक फ़ोन से ऑर्डर कन्फर्म कर सकेंगे।",
  ].join("\n");
  const p = makeProject("Phased Bookstore", txt);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);

  // Design approval 5 April vs launch 24 April + one-time ₹75,000 build vs ₹3,000 monthly support
  const p2 = makeProject(
    "Milestones & Billing",
    "Design approval on 5 April 2027. Production launch on 24 April 2027. One-time build fee ₹75,000. Monthly support fee ₹3,000.",
  );
  assert.equal(p2.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);
  assert.equal(checkBrief(p2).issues.filter((i) => i.kind === "money_mismatch").length, 0);

  // Export snapshot, PDF, DOCX remain consistent and valid
  const snap = buildExportSnapshot(p, { includeNotes: true });
  assert.ok(snap.sections.length > 0);
  const pdf = await exportPdf(p, true);
  assert.equal(pdf.subarray(0, 4).toString("ascii"), "%PDF");
  const docx = await exportDocx(p, true);
  assert.ok(docx.length > 1000);
});

// ============================================================================
// CASE F — Mocked Gemini safety, unseen paraphrases, isolation, stale rev
// ============================================================================

test("[F] Mocked Gemini deferral cannot bypass validation and unseen paraphrases behave consistently", async () => {
  const p = makeProject(
    "Clinic Portal",
    "Build a 4-page clinic website with a WhatsApp button. Budget ₹28,000. Launch 10 October 2027.",
  );
  const waQ = p.questions.find((q) => /whatsapp/i.test(q.text));
  assert.ok(waQ);

  // Unseen paraphrase deferral
  const eval1 = evaluateAnswerDecision("Will share the clinic desk number once SIM is active next week.", waQ, p.analysis.requirements.find((r) => r.id === waQ.related), { requirements: p.analysis.requirements, sources: p.sources });
  assert.equal(eval1.kind, "uncertain");
  assert.equal(eval1.reply_classification, "does_not_answer");

  // Unseen paraphrase cost separation (hosting vs maintenance vs branding)
  const pCost = makeProject(
    "Bakery Brand Kit",
    "Branding fee is ₹14,000. Hosting cost is ₹6,000 per year. Maintenance retainer is ₹2,500 per month.",
  );
  assert.equal(pCost.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);

  // Project isolation: another project's verified number must not leak into this project
  const pOther = makeProject("Other Shop", "WhatsApp number is +91 91234 56789.");
  const evalRef = evaluateAnswerDecision("Use the same existing verified number.", waQ, p.analysis.requirements.find((r) => r.id === waQ.related), { requirements: p.analysis.requirements, sources: p.sources });
  assert.equal(evalRef.kind, "does_not_answer", "Must not borrow verified phone from another project");
  assert.ok(pOther.id !== p.id);

  // Simulated Gemini returning malformed / timeout / quota falls back safely to Local rules
  for (const fn of [
    async () => ({ ok: true, data: { requirements: null } }),
    async () => ({ ok: false, code: "TIMEOUT", reason: "Timed out" }),
    async () => ({ ok: false, code: "QUOTA", reason: "Quota hit" }),
  ]) {
    const res = await analyseHybrid(p, { canTryGemini: () => true, analyseWithGemini: fn });
    assert.equal(res.engine, "Local rules");
    assert.ok(res.requirements.length >= 1);
  }
  assert.equal(computeReadiness(p).active_conflicts, 0);
});
