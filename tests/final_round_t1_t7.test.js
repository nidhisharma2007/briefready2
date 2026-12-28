import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import {
  addMessage,
  decide,
  helper,
  projectAnalysis,
  proposals,
  resolveConflict,
  submitQuestionAnswerHybrid,
  undoHistoryEntry,
} from "../lib/workflow.js";
import { checkBrief } from "../lib/proposal.js";
import { analyseHybrid, computeReadiness } from "../lib/analysis.js";
import { verify } from "../lib/evidence.js";
import { exportDocx, exportPdf } from "../lib/export.js";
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
  if (eocd < 0) throw new Error("ZIP EOCD not found");
  const total = zipBuf.readUInt16LE(eocd + 10);
  let ptr = zipBuf.readUInt32LE(eocd + 16);
  for (let i = 0; i < total; i++) {
    const method = zipBuf.readUInt16LE(ptr + 10);
    const compSize = zipBuf.readUInt32LE(ptr + 20);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localOff = zipBuf.readUInt32LE(ptr + 42);
    const name = zipBuf.slice(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    if (name === targetName) {
      const lName = zipBuf.readUInt16LE(localOff + 26);
      const lExtra = zipBuf.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lName + lExtra;
      const raw = zipBuf.slice(dataStart, dataStart + compSize);
      return (method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8");
    }
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return "";
}

async function guestClient() {
  const pageRes = await fetch(`${BASE_URL}/workspace`);
  assert.equal(pageRes.status, 200);
  const html = await pageRes.text();
  const csrf = html.match(/name="csrf-token" content="([^"]+)"/)?.[1] || "";
  const cookie = (pageRes.headers.getSetCookie?.() || [])
    .map((c) => c.split(";")[0])
    .join("; ");
  return async function api(path, opts = {}) {
    const headers = {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      ...(opts.headers || {}),
    };
    const res = await fetch(`${BASE_URL}/api${path}`, { ...opts, headers });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* binary or text */
    }
    return { status: res.status, ok: res.ok, json, text, headers: res.headers };
  };
}

const T2_M1 = `Build a website for a Delhi bakery. Customers must order cakes online.\nNo online payments at launch. Cash on delivery only.\nBudget is ₹40,000. Launch by 10 February 2027.\nहोम पेज हिंदी में चाहिए। Website modern lagni chahiye.`;
const T2_M2 = `The co-founder says online payments at launch are mandatory via Razorpay.\nBudget is ₹60,000. Launch by 25 February 2027.\nLogin nahi chahiye. Every customer must sign in before placing an order.`;
const T2_REPLY = `Go with the smaller amount, ₹40,000 total. Our team will supply all cake photos and copy. The site is for families in Delhi. Launch date abhi final nahi hai.`;

test("[T1] WhatsApp deferral keeps question open, confirmed count and readiness unchanged; synthetic number closes only that detail", async () => {
  const p = mkProject();
  addMessage(
    p,
    "Build a five-page website for a Delhi travel agency to generate enquiries from families. Pages: Home, About, Tours, FAQ and Contact. Add a WhatsApp button and a contact form. No online payments. The client will provide all photos and text. Budget ₹35,000. Launch on 15 March 2027. Acceptance criteria: each form submission must reach the agency inbox.",
  );
  projectAnalysis(p);
  const baseConfirmed = p.analysis.requirements.filter((r) => r.status === "confirmed").length;
  const baseReadiness = computeReadiness(p).score;
  const waQ = p.questions.find((q) => /whatsapp/i.test(q.text || ""));
  const cfQ = p.questions.find((q) => /contact form/i.test(q.text || ""));
  assert.ok(waQ, "WhatsApp destination question must exist");
  assert.ok(cfQ && !/where should submissions be sent/i.test(cfQ.text), "Must not re-ask where form submissions go when agency inbox is provided");
  assert.ok(!p.questions.some((q) => /who is this for|target audience/i.test(q.text)), "Must not re-ask audience");

  for (const ans of ["We will confirm the number later.", "अभी तय नहीं है", "baad mein batayenge"]) {
    const px = structuredClone(p);
    const qx = px.questions.find((q) => q.id === waQ.id);
    const res = await submitQuestionAnswerHybrid(px, qx, ans);
    assert.ok(qx.status === "partial" || qx.status === "open");
    assert.equal(res.proposal_created, false);
    assert.equal(px.analysis.requirements.filter((r) => r.status === "confirmed").length, baseConfirmed);
    assert.equal(computeReadiness(px).score, baseReadiness);
  }

  // Separate run with synthetic number
  const pReal = structuredClone(p);
  const qReal = pReal.questions.find((q) => q.id === waQ.id);
  const realRes = await submitQuestionAnswerHybrid(pReal, qReal, "Use synthetic WhatsApp number +91 90000 00001.");
  assert.equal(realRes.proposal_created, true);
  decide(pReal, realRes.proposals[0], true);
  assert.equal(pReal.analysis.requirements.find((r) => r.id === qReal.related)?.status, "confirmed");
});

test("[T2] Same budget decision through Review (A) and Clarify (B) produces identical agreed ₹40,000 state and 3 remaining conflicts", () => {
  const pA = mkProject();
  addMessage(pA, T2_M1);
  addMessage(pA, T2_M2);
  projectAnalysis(pA);

  // Hindi highlight in msg 1 and ₹60,000 highlight in msg 2
  const hindiReq = pA.analysis.requirements.find((r) => /होम पेज हिंदी में/.test(r.description));
  assert.ok(hindiReq?.evidence?.[0]?.source === pA.sources[0].id);
  const b60Req = pA.analysis.requirements.find((r) => r.area === "budget" && /60,000/.test(r.description));
  assert.ok(b60Req?.evidence?.[0]?.source === pA.sources[1].id);
  assert.equal(pA.analysis.requirements.filter((r) => r.status === "conflicting").length, 4);
  assert.doesNotMatch(pA.brief.find((s) => s.id === "instruction")?.text || "", /\bRazorpay\b/i);

  const pB = structuredClone(pA);
  // Route A: Review -> Keep A (₹40,000)
  const bConfA = pA.analysis.requirements.find((r) => r.status === "conflicting" && r.area === "budget");
  resolveConflict(pA, bConfA, { action: "keep_a", reason: "Approved ₹40,000" });

  // Route B: Clarify -> multi-answer reply -> approve ONLY budget
  const replyB = addMessage(pB, T2_REPLY, "client reply", { reply: true });
  proposals(pB, [replyB]);
  const bPropB = pB.changes.find((c) => c.area === "budget");
  assert.ok(bPropB?.conflict_id && bPropB?.conflict_action === "keep_a");
  decide(pB, bPropB, true);

  // Both routes agree 100%
  assert.equal(pA.analysis.requirements.filter((r) => r.status === "conflicting").length, 3);
  assert.equal(pB.analysis.requirements.filter((r) => r.status === "conflicting").length, 3);
  assert.equal(pA.brief.find((s) => s.id === "budget")?.text, "Our budget is ₹40,000.");
  assert.equal(pB.brief.find((s) => s.id === "budget")?.text, "Our budget is ₹40,000.");
  assert.equal((pA.brief.find((s) => s.id === "instruction")?.text.match(/40,000/g) || []).length, 1);
  assert.equal((pB.brief.find((s) => s.id === "instruction")?.text.match(/40,000/g) || []).length, 1);

  // Audience & content proposals remain unapplied; date is undecided (never excluded)
  assert.ok(pB.changes.some((c) => c.area === "audience" && c.decision === "pending"));
  assert.ok(pB.changes.some((c) => c.area === "responsibilities" && c.decision === "pending"));
  const tlProp = pB.changes.find((c) => c.area === "timeline");
  assert.ok(tlProp && tlProp.status !== "excluded" && tlProp.status !== "confirmed");
});

test("[T3] Undone budget reply never resurrects on reanalysis or DOCX export; fresh ₹55,000 triggers one new budget discrepancy", async () => {
  const p = mkProject();
  addMessage(p, T2_M1);
  addMessage(p, T2_M2);
  projectAnalysis(p);
  const reply = addMessage(p, T2_REPLY, "client reply", { reply: true });
  proposals(p, [reply]);
  const bProp = p.changes.find((c) => c.area === "budget");
  decide(p, bProp, true);
  undoHistoryEntry(p, p.history[p.history.length - 1].id);
  const bConf = p.analysis.requirements.find((r) => r.status === "conflicting" && r.area === "budget");
  assert.ok(bConf, "Budget conflict must be restored after undo");
  resolveConflict(p, bConf, { action: "keep_a", reason: "Manual ₹40,000" });

  // Double re-analysis with unchanged sources
  projectAnalysis(p);
  projectAnalysis(p);

  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 3);
  assert.equal(computeReadiness(p).active_conflicts, 3);
  assert.equal(p.brief.find((s) => s.id === "budget")?.text, "Our budget is ₹40,000.");
  assert.equal(p.analysis.requirements.filter((r) => /smaller amount/i.test(r.description)).length, 0);
  const instr = p.brief.find((s) => s.id === "instruction")?.text || "";
  assert.equal((instr.match(/40,000/g) || []).length, 1);

  const docxBuf = await exportDocx(p, true);
  const docxXml = unzipEntryText(docxBuf, "word/document.xml");
  assert.doesNotMatch(docxXml, /Go with the smaller amount/i);
  assert.match(docxXml, /40,000/);

  // Fresh ₹55,000 source creates one new budget discrepancy without overwriting ₹40,000 silently
  addMessage(p, "Revised total project budget is ₹55,000.");
  projectAnalysis(p);
  assert.ok(p.analysis.requirements.some((r) => r.status === "conflicting" && r.area === "budget" && /55,000/.test(r.description)));
  assert.doesNotMatch(p.brief.find((s) => s.id === "budget")?.text || "", /55,000/);
});

test("[T4] Dependency conflict detection, zero false cost/milestone mismatches, website-only scope, and negative control", () => {
  const p = mkProject();
  addMessage(
    p,
    "Build a website for a Jaipur fitness studio. Only guests may check out. Checkout requires a registered customer account.\nDesign approval is due on 5 April 2027. Production launch is due on 24 April 2027.\nThe one-time development budget is ₹75,000. Monthly support costs ₹3,000 per month. No mobile app is required.",
  );
  projectAnalysis(p);

  const conflicts = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(conflicts.length, 1);
  assert.match(conflicts[0].title, /registered account versus guest checkout/i);
  assert.equal(p.analysis.domain, "Website");
  assert.match(p.brief.find((s) => s.id === "instruction")?.text || "", /A mobile app is out of scope/i);
  assert.equal(checkBrief(p).issues.filter((i) => /money_mismatch|timeline_mismatch/.test(i.kind)).length, 0);
  assert.match(helper(p, "Are there any conflicts or checkout issues?"), /1 active conflict/i);

  const pNeg = mkProject();
  addMessage(
    pNeg,
    "Build a website for a Jaipur fitness studio. Guests and registered customers may both check out.\nDesign approval is due on 5 April 2027. Production launch is due on 24 April 2027.\nThe one-time development budget is ₹75,000. Monthly support costs ₹3,000 per month. No mobile app is required.",
  );
  projectAnalysis(pNeg);
  assert.equal(pNeg.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);
});

test("[T5] Speaker attribution never defeats budget conflict detection, while separate work packages do not conflict", () => {
  const pA = mkProject();
  addMessage(pA, "Build a website for a florist. Budget is ₹22,000. Budget is ₹36,000.");
  projectAnalysis(pA);
  assert.equal(pA.analysis.requirements.filter((r) => r.status === "conflicting" && r.area === "budget").length, 1);

  const pB = mkProject();
  addMessage(
    pB,
    "Build a website for a florist. The owner says the total project budget is ₹22,000. The manager says the total project budget is ₹36,000.",
  );
  projectAnalysis(pB);
  const bConf = pB.analysis.requirements.find((r) => r.status === "conflicting" && r.area === "budget");
  assert.ok(bConf, "Owner vs manager total budget must conflict");
  resolveConflict(pB, bConf, { action: "keep_b", reason: "₹36,000 approved" });
  projectAnalysis(pB);
  assert.equal(pB.analysis.requirements.filter((r) => r.status === "conflicting" && r.area === "budget").length, 0);
  assert.match(pB.brief.find((s) => s.id === "budget")?.text || "", /36,000/);

  const pCtrl = mkProject();
  addMessage(pCtrl, "Build a website for a florist. Budget is ₹22,000 for design. Budget is ₹36,000 for development.");
  projectAnalysis(pCtrl);
  assert.equal(pCtrl.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);
});

test("[T6] Phase-aware UTF-8 launch-notes.txt confirms Phase 2 UPI, keeps Phase 1 excluded, handles CRLF/spaces and 'maybe' tentative", async () => {
  const content = "Build a website for a bookstore.\r\nPhase 1: No online payments.\r\nPhase 2: Online payments via UPI.\r\nPhase 1 budget:   ₹20,000.\r\nPhase 2 budget: ₹20,000.\r\nहोम पेज हिंदी में चाहिए।";
  const parsed = await extractTxtBuffer(Buffer.from(content, "utf8"));
  const p = mkProject();
  p.sources.push({
    id: "s_launch",
    kind: "file",
    filename: "launch-notes.txt",
    original_name: "launch-notes.txt",
    text: parsed.text,
  });
  projectAnalysis(p);

  const p1Pay = p.analysis.requirements.find((r) => r.title === "Online payment" && r.phase === "phase 1");
  const p2Pay = p.analysis.requirements.find((r) => r.title === "Online payment" && r.phase === "phase 2");
  assert.equal(p1Pay?.status, "excluded");
  assert.equal(p2Pay?.status, "confirmed");
  const bud1 = p.analysis.requirements.find((r) => r.area === "budget" && r.phase === "phase 1");
  const bud2 = p.analysis.requirements.find((r) => r.area === "budget" && r.phase === "phase 2");
  assert.equal(bud1?.evidence?.[0]?.line, 4);
  assert.equal(bud2?.evidence?.[0]?.line, 5);
  const hindi = p.analysis.requirements.find((r) => /होम पेज हिंदी में/.test(r.description));
  assert.equal(hindi?.evidence?.[0]?.line, 6);
  const vCheck = verify({ source: "s_launch", quote: "होम पेज हिंदी में चाहिए।" }, p.sources);
  assert.equal(vCheck?.line, 6);

  const pMaybe = mkProject();
  addMessage(pMaybe, content.replace("Phase 2: Online payments via UPI.", "Phase 2: Maybe allow UPI."));
  projectAnalysis(pMaybe);
  const upiMaybe = pMaybe.analysis.requirements.find((r) => /UPI/i.test(r.description));
  assert.equal(upiMaybe?.status, "inferred");
});

test("[T7] Reliability: mocked AI timeout/malformed fallback, unseen paraphrases, stale approval 409, PDF/DOCX export, and live Settings test-connection", async () => {
  // Mocked AI timeout -> falls back cleanly to Local rules
  const pTimeout = mkProject();
  addMessage(pTimeout, "Build a clinic portal for patients. Budget ₹45,000. Launch on 20 May 2027.");
  const resTimeout = await analyseHybrid(pTimeout, {
    canTryGemini: () => true,
    analyseWithGemini: async () => ({ ok: false, reason: "timeout" }),
  });
  assert.equal(resTimeout.engine, "Local rules");

  // Mocked malformed AI response -> falls back cleanly to Local rules
  const pMalformed = mkProject();
  addMessage(pMalformed, "Build a school website for parents. Budget ₹50,000.");
  const resMalformed = await analyseHybrid(pMalformed, {
    canTryGemini: () => true,
    analyseWithGemini: async () => ({ ok: true, data: { broken: true } }),
  });
  assert.equal(resMalformed.engine, "Local rules");

  // Two isolated projects with different budgets + unseen paraphrase speaker conflict
  const p1 = mkProject();
  addMessage(p1, "Create a web app for a dental clinic. Budget ₹28,000.");
  projectAnalysis(p1);
  const p2 = mkProject();
  addMessage(p2, "Build a portfolio website for a photographer. The director stated the total budget is ₹18,000. The CEO stated the total budget is ₹32,000.");
  projectAnalysis(p2);
  assert.match(p1.brief.find((s) => s.id === "budget")?.text || "", /28,000/);
  assert.equal(p2.analysis.requirements.filter((r) => r.status === "conflicting" && r.area === "budget").length, 1);

  // Stale conflict approval rejection when conflict was already resolved
  const pStale = mkProject();
  addMessage(pStale, "Build a website for a cafe. Budget is ₹10,000. Budget is ₹20,000.");
  projectAnalysis(pStale);
  const rSel = addMessage(pStale, "Go with the smaller amount, ₹10,000.", "client reply", { reply: true });
  proposals(pStale, [rSel]);
  const staleProp = pStale.changes.find((c) => c.area === "budget");
  resolveConflict(pStale, pStale.analysis.requirements.find((r) => r.id === staleProp.conflict_id), { action: "keep_b", reason: "Manual override" });
  assert.throws(() => decide(pStale, staleProp, true), /changed|already resolved/i);

  // PDF & DOCX binary generation with Hindi + ₹
  const pExp = mkProject();
  addMessage(pExp, "Build a website for a Jaipur bookstore. Budget ₹20,000. होम पेज हिंदी में चाहिए।");
  projectAnalysis(pExp);
  const pdfBuf = await exportPdf(pExp, true);
  assert.ok(pdfBuf.length > 500 && pdfBuf.subarray(0, 4).toString("utf8") === "%PDF");
  const docxBuf = await exportDocx(pExp, true);
  const xml = unzipEntryText(docxBuf, "word/document.xml");
  assert.match(xml, /20,000/);
  assert.match(xml, /होम पेज हिंदी में/);

  // Fresh guest session HTTP check: create project, test-connection returns honest unavailable status (no fake success)
  const api = await guestClient();
  const tc = await api("/settings/test-connection", { method: "POST" });
  assert.equal(tc.status, 200);
  assert.equal(tc.json.mode, "local");
  assert.equal(tc.json.test_ok, false);
  const created = await api("/projects", { method: "POST", body: JSON.stringify({ title: "Guest smoke" }) });
  assert.equal(created.status, 201);
  await api(`/projects/${created.json.id}`, { method: "DELETE" });
});
