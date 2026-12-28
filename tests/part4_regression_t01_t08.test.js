import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import {
  addMessage,
  decide,
  editRequirement,
  helperHybrid,
  planConflictResolution,
  projectAnalysis,
  proposals,
  proposalsHybrid,
  redoHistoryEntry,
  reopenAllQuestions,
  resolveConflict,
  submitQuestionAnswerHybrid,
  undoHistoryEntry,
} from "../lib/workflow.js";
import { buildBrief, buildExportSnapshot, checkBrief } from "../lib/proposal.js";
import { computeReadiness, analyseHybrid } from "../lib/analysis.js";
import { verify } from "../lib/evidence.js";
import { exportDocx, exportPdf } from "../lib/export.js";
import {
  classifyError,
  getModel,
  redactSecrets,
  validateAnalysisShape,
  validateChangesShape,
} from "../lib/gemini.js";
import { extractTxtBuffer } from "../lib/attachments.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

function mkProject() {
  return {
    id: `p_${Math.random().toString(36).slice(2, 10)}`,
    title: "Untitled project",
    user_titled: false,
    rev: 0,
    demo: false,
    sources: [],
    analysis: null,
    history: [],
    questions: [],
    changes: [],
    brief: [],
    deliverables: [],
    assistant: [],
    dismissed: [],
    hidden_outputs: [],
    memory: {},
    hints: [],
    dirty: false,
  };
}

function unzipEntryText(zipBuf, targetName) {
  let eocd = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, "DOCX ZIP EOCD found");
  const count = zipBuf.readUInt16LE(eocd + 10);
  let pos = zipBuf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localOff = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (name !== targetName) continue;
    const lNameLen = zipBuf.readUInt16LE(localOff + 26);
    const lExtraLen = zipBuf.readUInt16LE(localOff + 28);
    const slice = zipBuf.subarray(localOff + 30 + lNameLen + lExtraLen, localOff + 30 + lNameLen + lExtraLen + compSize);
    return (method === 8 ? zlib.inflateRawSync(slice) : slice).toString("utf8");
  }
  return "";
}

async function createHttpSession() {
  let cookie = "";
  let csrf = "";
  async function request(pathname, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    if (csrf && opts.method && !["GET", "HEAD"].includes(opts.method.toUpperCase())) {
      headers["X-CSRF-Token"] = csrf;
    }
    if (opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(`${BASE_URL}${pathname}`, {
      ...opts,
      headers,
      body:
        opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData)
          ? JSON.stringify(opts.body)
          : opts.body,
    });
    const setCookie = res.headers.getSetCookie?.() || [];
    for (const sc of setCookie) {
      const kv = sc.split(";")[0];
      if (kv.startsWith("briefready_sid=")) cookie = kv;
    }
    const tok = res.headers.get("x-csrf-token");
    if (tok) csrf = tok;
    return res;
  }
  await request("/workspace");
  return { request };
}

const T01_MSG_A = `Build a website for a Delhi bakery. Customers must order cakes online.
No online payments at launch. Cash on delivery only.
Budget is ₹40,000. Launch by 10 February 2027.
होम पेज हिंदी में चाहिए। Website modern lagni chahiye.`;

const T01_MSG_B = `The co-founder says online payments at launch are mandatory via Razorpay.
Budget is ₹60,000. Launch by 25 February 2027.
Login nahi chahiye. Every customer must sign in before placing an order.`;

test("[T01] contradictory client messages keep conflicts separate, block Razorpay, preserve Hindi & uncertainty, and mark exports as DRAFT", async () => {
  const p = mkProject();
  const sA = addMessage(p, T01_MSG_A);
  const sB = addMessage(p, T01_MSG_B);
  assert.equal(p.sources.length, 2);
  assert.equal(p.sources[0].text, T01_MSG_A);
  assert.equal(p.sources[1].text, T01_MSG_B);

  projectAnalysis(p);
  const conflicts = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(conflicts.length, 4, `Expected 4 separate conflicts, got ${conflicts.map((c) => c.title).join(", ")}`);
  assert.ok(conflicts.some((c) => /online payment/i.test(c.title)));
  assert.ok(conflicts.some((c) => /user login/i.test(c.title)));
  assert.ok(conflicts.some((c) => c.area === "budget"));
  assert.ok(conflicts.some((c) => c.area === "timeline"));

  // Hindi homepage and ₹60,000 evidence highlight cleanly
  const hindiReq = p.analysis.requirements.find((r) => /होम पेज हिंदी में चाहिए/.test(r.description));
  assert.ok(hindiReq && hindiReq.evidence[0]?.source === sA.id);
  const b60 = p.analysis.requirements.find((r) => r.area === "budget" && /60,000/.test(r.description));
  assert.ok(b60 && b60.evidence[0]?.source === sB.id);

  // Cake ordering preserved & "modern" flagged unclear
  assert.ok(p.analysis.requirements.some((r) => /order cakes online/i.test(r.description) && r.status === "confirmed"));
  assert.ok(p.analysis.requirements.some((r) => r.vague_phrase?.toLowerCase() === "modern" && r.status === "unclear"));

  // Brief must NOT emit Razorpay, mandatory login, ₹40,000, ₹60,000, or launch dates as agreed facts
  const instr = p.brief.find((s) => s.id === "instruction")?.text || "";
  const tech = p.brief.find((s) => s.id === "technical")?.text || "";
  const feat = p.brief.find((s) => s.id === "features")?.text || "";
  const bud = p.brief.find((s) => s.id === "budget")?.text || "";
  const tl = p.brief.find((s) => s.id === "timeline")?.text || "";
  assert.doesNotMatch(tech, /razorpay/i, "Razorpay must stay blocked while payment is disputed");
  assert.doesNotMatch(instr, /use razorpay|₹40,000|₹60,000|10 february 2027|25 february 2027/i);
  assert.doesNotMatch(instr, /request delivery/i, "Cash on delivery must not be reframed as delivery logistics");
  assert.match(feat, /cash on delivery/i);
  assert.match(bud, /yet to agree/i);
  assert.match(tl, /yet to agree/i);
  assert.match(instr, /conflicting instructions remain unresolved/i);
  assert.match(instr, /होम पेज हिंदी में चाहिए/);
  assert.doesNotMatch(instr, /\.[^\s]/, "No missing space after sentence period");

  // No misleading "User login is confirmed" implementation-detail requirement
  assert.ok(!p.analysis.requirements.some((r) => r.origin === "implementation_detail" && /login/i.test(r.title)));

  // Conflict questions distinguish competing options instead of repeating identical titles
  const budgetQ = p.questions.find((q) => q.related === conflicts.find((c) => c.area === "budget").id);
  assert.ok(budgetQ && /40,000/.test(budgetQ.text) && /60,000/.test(budgetQ.text));

  // Copy/Snapshot, PDF, and DOCX exports mark draft with pending decisions
  const snap = buildExportSnapshot(p, { includeNotes: true });
  assert.equal(snap.draft, true);
  assert.ok(snap.pending_decisions.some((d) => d.kind === "conflict"));
  const pdfBuf = await exportPdf(p, true);
  assert.ok(pdfBuf.subarray(0, 5).toString("latin1") === "%PDF-");
  const docxBuf = await exportDocx(p, true);
  const docxXml = unzipEntryText(docxBuf, "word/document.xml");
  assert.match(docxXml, /DRAFT/);
  assert.match(docxXml, /Pending decisions/);
});

test("[T02] budget conflict resolution isolates budget, preserves ₹60,000 history, supports undo/redo/reanalyse/fresh ₹55,000, keep_a/keep_b/custom/ask_client", () => {
  const p = mkProject();
  addMessage(p, T01_MSG_A);
  addMessage(p, T01_MSG_B);
  projectAnalysis(p);

  // Test ask_client keeps conflict open
  const bConf = p.analysis.requirements.find((r) => r.status === "conflicting" && r.area === "budget");
  resolveConflict(p, bConf, { action: "ask_client", question: "Please confirm ₹40,000 or ₹60,000." });
  assert.equal(bConf.status, "conflicting");
  assert.equal(bConf.conflict_status, "awaiting_clarification");

  // Resolve budget Keep A (₹40,000)
  resolveConflict(p, bConf, { action: "keep_a", reason: "Approved ₹40,000 budget" });
  const afterResolve = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(afterResolve.length, 3, "Only budget conflict should be resolved");
  assert.ok(!afterResolve.some((c) => c.area === "budget"));
  assert.match(p.brief.find((s) => s.id === "budget")?.text || "", /40,000/);

  const b60 = p.analysis.requirements.find((r) => r.area === "budget" && /60,000/.test(r.description));
  assert.equal(b60?.status, "superseded", "Losing budget value must be superseded history, not excluded");

  // Undo & Redo
  const resHist = p.history.find((h) => h.type === "conflict_resolution" && h.decision_status === "resolved");
  const undoEntry = undoHistoryEntry(p, resHist.id);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 4);
  redoHistoryEntry(p, undoEntry.id);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 3);
  assert.match(p.brief.find((s) => s.id === "budget")?.text || "", /40,000/);

  // Reanalyse preserves active ₹40,000 budget and does not reopen conflict or duplicate excluded budget
  projectAnalysis(p);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 3);
  assert.match(p.brief.find((s) => s.id === "budget")?.text || "", /40,000/);
  assert.ok(!p.analysis.requirements.some((r) => r.area === "budget" && r.status === "excluded"));

  // Add new message ₹55,000 -> flagged for fresh review (conflict + pending proposal) rather than silently overwritten
  addMessage(p, "Update: the budget is ₹55,000.");
  projectAnalysis(p);
  const budgetAfter55k = p.brief.find((s) => s.id === "budget")?.text || "";
  assert.doesNotMatch(budgetAfter55k, /55,000/, "₹55,000 must not silently overwrite the active brief");
  assert.match(budgetAfter55k, /yet to agree|confirm|unresolved/i, "Brief must flag budget as needing fresh confirmation");
  assert.ok(
    p.analysis.requirements.some((r) => r.status === "conflicting" && r.area === "budget" && /40,000/.test(r.description) && /55,000/.test(r.description)),
    "₹55,000 must open a fresh budget conflict against ₹40,000",
  );
  assert.ok(p.changes.some((c) => c.decision === "pending" && c.area === "budget" && /55,000/.test(c.description)));

  // Test keep_b on timeline conflict and custom on login conflict independently
  const tlConf = p.analysis.requirements.find((r) => r.status === "conflicting" && r.area === "timeline");
  resolveConflict(p, tlConf, { action: "keep_b", reason: "Launch 25 Feb 2027" });
  assert.match(p.brief.find((s) => s.id === "timeline")?.text || "", /25 february 2027/i);

  const loginConf = p.analysis.requirements.find((r) => r.status === "conflicting" && /user login/i.test(r.title));
  resolveConflict(p, loginConf, { action: "custom", resolution_text: "Allow guest checkout for orders; optional login for saved addresses." });
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 2, "Payment and fresh ₹40,000 vs ₹55,000 budget conflicts should remain");
});

test("[T03] multi-answer client reply separates budget, photo ownership, copy ownership, audience, and keeps launch date unresolved", async () => {
  const p = mkProject();
  addMessage(p, `Build a website for a Delhi bakery. Customers must order cakes online.\nNo online payments at launch. Cash on delivery only.\nBudget is ₹40,000. Launch by 10 February 2027.`);
  projectAnalysis(p);
  const reply = addMessage(
    p,
    "Go with the smaller amount, ₹40,000 total. Our team will supply all cake photos and copy. The site is for families in Delhi. Launch date abhi final nahi hai.",
    "client reply",
    { reply: true },
  );
  await proposalsHybrid(p, [reply]);
  assert.ok(p.changes.some((c) => c.area === "budget" && /40,000/.test(c.description)));
  assert.ok(p.changes.some((c) => c.area === "responsibilities" && /photos/i.test(c.title)));
  assert.ok(p.changes.some((c) => c.area === "responsibilities" && /copy/i.test(c.title)));
  assert.ok(p.changes.some((c) => c.area === "audience" && /families in delhi/i.test(c.description)));
  const tlProp = p.changes.find((c) => c.area === "timeline");
  assert.ok(tlProp && tlProp.status !== "excluded" && tlProp.status !== "confirmed", "Unfinalized launch date must remain unclear/unresolved");

  // Approve audience only
  const audProp = p.changes.find((c) => c.area === "audience");
  const audHist = decide(p, audProp, true);
  assert.equal(p.changes.filter((c) => c.decision === "pending").length, p.changes.length - 1);
  assert.match(p.brief.find((s) => s.id === "audience")?.text || "", /families in delhi/i);
  assert.equal(audHist.before?.status, "missing");

  // Edit one pending proposal (budget)
  const photoProp = p.changes.find((c) => /photos/i.test(c.title));
  decide(p, photoProp, true, { description: "Client team will supply high-resolution cake photos." });
  assert.match(p.analysis.requirements.find((r) => r.id === photoProp.related)?.description || "", /high-resolution cake photos/i);

  // Reject copy proposal
  const copyProp = p.changes.find((c) => /copy/i.test(c.title));
  decide(p, copyProp, false);
  assert.equal(copyProp.decision, "rejected");

  // Undo audience approval -> reverts back to missing
  undoHistoryEntry(p, audHist.id);
  const gapAud = p.analysis.requirements.find((r) => r.id === "gap_audience");
  assert.equal(gapAud?.status, "missing");
});

test("[T04] complete travel agency request avoids false conflicts, avoids duplicate audience questions, and matches PDF/DOCX exports", async () => {
  const p = mkProject();
  addMessage(
    p,
    "Build a five-page website for a Delhi travel agency to generate enquiries from families. Pages: Home, About, Tours, FAQ and Contact. Add a WhatsApp button and a contact form. No online payments. The client will provide all photos and text. Budget ₹35,000. Launch on 15 March 2027. Acceptance criteria: each form submission must reach the agency inbox.",
  );
  projectAnalysis(p);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);
  assert.ok(!p.analysis.requirements.some((r) => r.id === "gap_audience"), "Audience 'from families' must be detected");
  assert.ok(!p.questions.some((q) => /who is this for/i.test(q.text)), "Must not ask duplicate audience question");
  assert.ok(!p.analysis.requirements.some((r) => r.title === "User login" && r.status === "confirmed"));
  assert.match(p.brief.find((s) => s.id === "scope")?.text || "", /Home, About, Tours, FAQ and Contact/);
  assert.match(p.brief.find((s) => s.id === "budget")?.text || "", /35,000/);
  assert.match(p.brief.find((s) => s.id === "timeline")?.text || "", /15 March 2027/);
  assert.match(p.brief.find((s) => s.id === "acceptance")?.text || "", /agency inbox/i);
  assert.match(p.brief.find((s) => s.id === "excluded")?.text || "", /online payment/i);

  const snap = buildExportSnapshot(p, { includeNotes: true });
  const pdfBuf = await exportPdf(p, true);
  const docxBuf = await exportDocx(p, true);
  assert.ok(pdfBuf.length > 1000 && docxBuf.length > 1000);
  const docxXml = unzipEntryText(docxBuf, "word/document.xml");
  assert.match(docxXml, /35,000/);
  assert.match(docxXml, /15 March 2027/);
  assert.match(snap.instruction, /35,000/);
});

test("[T05] deferred/unknown WhatsApp destination answers keep detail unresolved and readiness unchanged", async () => {
  const p = mkProject();
  addMessage(
    p,
    "Build a five-page website for a Delhi travel agency to generate enquiries from families. Pages: Home, About, Tours, FAQ and Contact. Add a WhatsApp button and a contact form. No online payments. The client will provide all photos and text. Budget ₹35,000. Launch on 15 March 2027. Acceptance criteria: each form submission must reach the agency inbox.",
  );
  projectAnalysis(p);
  const baseReadiness = computeReadiness(p).score;
  const waQ = p.questions.find((q) => /whatsapp/i.test(q.text));
  assert.ok(waQ);
  const waCore = p.analysis.requirements.find((r) => r.title === "WhatsApp integration");
  assert.equal(waCore?.status, "confirmed");

  for (const ans of ["We will confirm the number later.", "पता नहीं", "baad mein batayenge"]) {
    const px = structuredClone(p);
    const qx = px.questions.find((q) => q.id === waQ.id);
    await submitQuestionAnswerHybrid(px, qx, ans);
    assert.notEqual(qx.status, "answered", `Deferred answer "${ans}" must not mark question answered`);
    assert.equal(computeReadiness(px).score, baseReadiness, `Readiness must not increase for "${ans}"`);
    assert.equal(px.analysis.requirements.find((r) => r.title === "WhatsApp integration")?.status, "confirmed");
  }

  // Supply synthetic number and approve -> then undo only destination approval
  const res = await submitQuestionAnswerHybrid(p, waQ, "Use synthetic WhatsApp number +91 90000 00001.");
  assert.ok(res.proposal?.id || p.changes.length > 0);
  const prop = p.changes.find((c) => c.decision === "pending");
  const hist = decide(p, prop, true);
  assert.equal(p.analysis.requirements.find((r) => r.title === "WhatsApp integration")?.status, "confirmed");
  undoHistoryEntry(p, hist.id);
  const waDetail = p.analysis.requirements.find((r) => r.id === waQ.related);
  assert.equal(waDetail?.status, "unclear");
});

test("[T06] phase-specific launch-notes.txt preserves six statements, avoids summing ₹40,000, verifies source matching variations, and blocks stale quote reuse on edit", () => {
  const txt = `1 Build a website for a bookstore.\r\n2 Phase 1: No online payments.\r\n3 Phase 2: Online payments via UPI.\r\n4 Phase 1 budget: ₹20,000.\r\n5 Phase 2 budget: ₹20,000.\r\n6 होम पेज हिंदी में चाहिए।`;
  const extracted = extractTxtBuffer(Buffer.from(txt, "utf8"));
  const p = mkProject();
  const s = { id: "src_ln", filename: "launch-notes.txt", original_name: "launch-notes.txt", kind: "document", text: extracted.text, at: new Date().toISOString(), rev: 1, versions: [] };
  p.sources.push(s);
  projectAnalysis(p);

  const budReqs = p.analysis.requirements.filter((r) => r.area === "budget" && r.status === "confirmed");
  assert.equal(budReqs.length, 2);
  assert.ok(budReqs.some((r) => r.phase === "phase 1" && /20,000/.test(r.description)));
  assert.ok(budReqs.some((r) => r.phase === "phase 2" && /20,000/.test(r.description)));
  const budSec = p.brief.find((b) => b.id === "budget")?.text || "";
  assert.doesNotMatch(budSec, /40,000/, "Phase 1 and Phase 2 budgets must not be summed into ₹40,000");
  assert.match(budSec, /Phase 1 budget is ₹20,000/);
  assert.match(budSec, /Phase 2 budget is ₹20,000/);

  // Pay exclusions/inclusions linked to exact phases
  assert.ok(p.analysis.requirements.some((r) => r.title === "Online payment" && r.status === "excluded" && r.phase === "phase 1"));
  assert.ok(p.analysis.requirements.some((r) => r.title === "Online payment" && r.phase === "phase 2"));
  assert.ok(p.analysis.requirements.some((r) => /होम पेज हिंदी में चाहिए/.test(r.description) && r.evidence[0]?.line === 6));

  // Source matching resilience: duplicates, headings, whitespace, emoji, punctuation, Hindi danda, Devanagari, CRLF/LF
  const tricky = {
    id: "tricky",
    kind: "document",
    text: "# Heading\r\nBudget is ₹20,000. 🚀\r\n## Phase 2\r\nBudget   is   ₹20,000।\r\nहोम पेज हिंदी में चाहिए।\r\n",
  };
  const v1 = verify({ source: "tricky", quote: "Budget is ₹20,000." }, [tricky], { phase: "Phase 2" });
  assert.ok(v1);
  const vDeva = verify({ source: "tricky", quote: "होम पेज हिंदी में चाहिए।" }, [tricky]);
  assert.ok(vDeva && vDeva.verification === "exact");

  // Editing budget from ₹20,000 to ₹90,000 marks original quote contextual/unsupported for new number
  const p1Bud = budReqs.find((r) => r.phase === "phase 1");
  editRequirement(p, p1Bud, { description: "Phase 1 budget: ₹90,000", reason: "Revised phase 1" });
  assert.ok(p1Bud.edit_support && p1Bud.edit_support.status !== "supported");
  assert.match(p1Bud.edit_support.reason, /90000/);
});

test("[T07] semantic conflict and uncertainty cases (A-F + paraphrases)", () => {
  // Case A: different milestones
  const pA = mkProject();
  addMessage(pA, "Design approval is due on 10 February 2027.\nProduction launch is due on 25 February 2027.");
  projectAnalysis(pA);
  assert.equal(pA.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);

  // Case B: different cost periods (one-time vs monthly)
  const pB = mkProject();
  addMessage(pB, "Development costs ₹60,000 as a one-time payment.\nSupport costs ₹4,000 per month.");
  projectAnalysis(pB);
  assert.equal(pB.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);
  assert.ok(!pB.analysis.requirements.some((r) => r.title === "Online payment" && r.status === "confirmed"));

  // Case C: incompatible customer access on checkout
  const pC = mkProject();
  addMessage(pC, "Only guests should be able to check out.\nCheckout requires every customer to have a registered account.");
  projectAnalysis(pC);
  assert.ok(pC.analysis.requirements.some((r) => r.status === "conflicting"));

  // Case D: Hindi phase-specific payment
  const pD = mkProject();
  addMessage(pD, "अभी ऑनलाइन पेमेंट नहीं चाहिए। दूसरे चरण में UPI चाहिए।");
  projectAnalysis(pD);
  assert.equal(pD.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);
  assert.ok(pD.analysis.requirements.some((r) => r.title === "Online payment" && r.status === "excluded" && r.phase === "phase 1"));
  assert.ok(pD.analysis.requirements.some((r) => r.area === "technical" && /UPI/i.test(r.description) && r.phase === "phase 2"));

  // Case E: Hinglish uncertainty
  const pE = mkProject();
  addMessage(pE, "Payment ka decision abhi final nahi hai.");
  projectAnalysis(pE);
  assert.ok(!pE.analysis.requirements.some((r) => r.title === "Online payment" && r.status === "confirmed"));
  assert.ok(!pE.analysis.requirements.some((r) => r.origin === "implementation_detail" && /payment/i.test(r.title)));

  // Case F: insufficient project detail
  const pF = mkProject();
  addMessage(pF, "Build a modern website quickly.");
  projectAnalysis(pF);
  assert.equal(pF.analysis.requirements.filter((r) => r.area === "budget" && r.status === "confirmed").length, 0);
  assert.equal(pF.analysis.requirements.filter((r) => r.area === "timeline" && r.status === "confirmed").length, 0);
  assert.ok(pF.questions.length >= 4);
});

test("[T08] reliability, malformed/unsupported AI, fault classification, project isolation, stale revisions, and input edge cases", async () => {
  // Malformed AI JSON & invalid shape
  assert.equal(validateAnalysisShape(null), null);
  assert.equal(validateAnalysisShape({ requirements: [] }), null);
  assert.equal(validateChangesShape({ changes: "oops" }), null);

  // Unsupported model falls back to default valid model
  const prevModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_MODEL = "gemini-1.5-flash";
  assert.equal(getModel(), "gemini-helium");
  if (prevModel === undefined) delete process.env.GEMINI_MODEL;
  else process.env.GEMINI_MODEL = prevModel;

  // Error classification for timeout / quota / network
  assert.equal(classifyError(Object.assign(new Error("timed out"), { status: 408 })).code, "TEMPORARY");
  assert.equal(classifyError(Object.assign(new Error("RESOURCE_EXHAUSTED quota"), { status: 429 })).code, "QUOTA");
  assert.equal(classifyError(new Error("fetch failed ECONNRESET")).code, "TEMPORARY");

  // Secret redaction check
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "AIzaSyFakeSecretValueForTesting1234";
  assert.equal(redactSecrets("leak AIzaSyFakeSecretValueForTesting1234 here"), true);
  assert.equal(redactSecrets("clean text"), false);
  if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = prevKey;

  // Mocked AI malformed output falls back cleanly without breaking project
  const pMock = mkProject();
  addMessage(pMock, "Build a clinic website. Budget ₹50,000.");
  const resHybrid = await analyseHybrid(pMock, {
    canTryGemini: () => true,
    analyseWithGemini: async () => ({ ok: false, reason: "timeout" }),
  });
  assert.equal(resHybrid.engine, "Local rules");

  // Cross-project Assistant isolation
  const pOne = mkProject();
  addMessage(pOne, "Build a clinic website. Budget ₹50,000.");
  projectAnalysis(pOne);
  const pTwo = mkProject();
  addMessage(pTwo, "Build a salon website. Budget ₹1,20,000.");
  projectAnalysis(pTwo);
  const astOne = await helperHybrid(pOne, "What is the budget?", "review");
  assert.match(astOne.answer, /50,000/);
  assert.doesNotMatch(astOne.answer, /1,20,000/);

  // Live HTTP: stale If-Match 409, empty message 400, long message, valid+invalid upload, isolation
  const http = await createHttpSession();
  const c1 = await (await http.request("/api/projects", { method: "POST", body: { title: "P1" } })).json();
  const emptyRes = await http.request(`/api/projects/${c1.id}/messages`, { method: "POST", body: { text: "   " } });
  assert.equal(emptyRes.status, 400);

  const okMsg = await http.request(`/api/projects/${c1.id}/messages`, {
    method: "POST",
    body: { text: "Build a cafe site. Budget ₹25,000." },
  });
  assert.equal(okMsg.status, 201);
  const afterMsg = await okMsg.json();

  // Stale revision write rejected with 409
  const staleRes = await http.request(`/api/projects/${c1.id}/messages`, {
    method: "POST",
    headers: { "If-Match": String(c1.rev) },
    body: { text: "Stale edit" },
  });
  assert.equal(staleRes.status, 409);

  // Valid upload followed by invalid upload preserves valid attachment
  const fdOk = new FormData();
  fdOk.append("file", new Blob(["Phase 1: Contact form only.\n"], { type: "text/plain" }), "valid.txt");
  const upOk = await http.request(`/api/projects/${c1.id}/attachments`, { method: "POST", body: fdOk });
  assert.equal(upOk.status, 201);
  const fdBad = new FormData();
  fdBad.append("file", new Blob(["MZbinary"], { type: "application/octet-stream" }), "bad.exe");
  const upBad = await http.request(`/api/projects/${c1.id}/attachments`, { method: "POST", body: fdBad });
  assert.equal(upBad.status, 422);
  const checkAfter = await (await http.request(`/api/projects/${c1.id}`)).json();
  assert.ok(checkAfter.sources.some((s) => s.filename === "valid.txt"));
  assert.ok(!checkAfter.sources.some((s) => s.filename === "bad.exe"));
  assert.ok(afterMsg.rev > c1.rev);

  // Cleanup test project
  await http.request(`/api/projects/${c1.id}`, { method: "DELETE" });
});
