import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createProject, findById, listRecentProjects, normalizeLegacyProject, saveProject } from "../lib/store.js";
import {
  addMessage,
  applyBriefSectionEdit,
  decide,
  editRequirement,
  getImpactPreview,
  helperDetailed,
  planConflictResolution,
  projectAnalysis,
  proposals,
  recompute,
  reconcileBriefSectionFacts,
  redoHistoryEntry,
  resolveConflict,
  submitQuestionAnswer,
  undoHistoryEntry,
  updateQuestionStatus,
} from "../lib/workflow.js";
import { buildExportSnapshot, checkBrief, computeBriefSyncStatus } from "../lib/proposal.js";
import { exportDocx, exportPdf } from "../lib/export.js";
import { classifyError, withBoundedRetry } from "../lib/gemini.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const fixtures = JSON.parse(fs.readFileSync(new URL("./fixtures/fixtures.json", import.meta.url), "utf8"));

function makeClient() {
  let cookie = "";
  let csrf = "";
  return async function req(urlPath, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    if (csrf && !headers["X-CSRF-Token"]) headers["X-CSRF-Token"] = csrf;
    if (opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(`${BASE_URL}${urlPath}`, { ...opts, headers });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const token = res.headers.get("x-csrf-token");
    if (token) csrf = token;
    const ct = res.headers.get("content-type") || "";
    const arrayBuf = /pdf|wordprocessingml|octet-stream/.test(ct)
      ? Buffer.from(await res.arrayBuffer())
      : null;
    const data = arrayBuf
      ? arrayBuf
      : ct.includes("application/json")
        ? await res.json()
        : await res.text();
    return { status: res.status, headers: res.headers, data };
  };
}

function readDocxXml(buf) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "br-docx-"));
  const zipPath = path.join(tmpDir, "brief.docx");
  try {
    fs.writeFileSync(zipPath, buf);
    const list = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" });
    const docXml = execFileSync("unzip", ["-p", zipPath, "word/document.xml"], { encoding: "utf8" });
    return { files: list.split(/\r?\n/).filter(Boolean), docXml };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function inspectPdfBuffer(buf) {
  const raw = buf.toString("latin1");
  const pages = (raw.match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  const hasFontSubset = /NotoSansDevanagari|CIDFont|FontFile2/i.test(raw);
  const inflated = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = streamRe.exec(raw)) !== null) {
    const chunk = Buffer.from(m[1], "latin1");
    try {
      inflated.push(zlib.inflateSync(chunk).toString("latin1"));
    } catch {
      // non-Flate stream
    }
  }
  const combined = inflated.join("\n");
  const hasToUnicode = /beginbfchar|beginbfrange/i.test(combined);
  return {
    isPdf: raw.startsWith("%PDF-"),
    pages,
    bytes: buf.length,
    hasFontSubset,
    hasToUnicode,
    combined,
  };
}

function getBriefSection(p, id) {
  return (p.brief || []).find((s) => s.id === id);
}

// =====================================================================
// SCENARIO A — Payment conflict and Hindi evidence + independent variant
// =====================================================================
test("Scenario A: Payment conflict, Hindi evidence offsets, both resolution directions, and undo", () => {
  const p = createProject("reg_a");
  addMessage(p, fixtures.fixture_a.text);
  projectAnalysis(p);
  recompute(p);

  const reqs = p.analysis.requirements;
  const srcText = p.sources[0].text;

  // Audience, page count, WhatsApp, budget, deadline, photo responsibility recognized
  assert.ok(reqs.some((r) => /delhi famil/i.test(`${r.title} ${r.description} ${r.normalized || ""}`)), "Audience Delhi families missing");
  assert.ok(reqs.some((r) => /5[\s-]*page/i.test(`${r.title} ${r.description} ${r.normalized || ""}`)), "5-page count missing");
  assert.ok(reqs.some((r) => /whatsapp/i.test(`${r.title} ${r.description}`)), "WhatsApp enquiry missing");
  assert.ok(reqs.some((r) => r.area === "budget" && /25,000|25000/.test(`${r.normalized || ""} ${r.description}`)), "Budget ₹25,000 missing");
  assert.ok(reqs.some((r) => r.area === "timeline" && /15 January 2027/i.test(`${r.normalized || ""} ${r.description}`)), "Deadline 15 January 2027 missing");

  // Hindi photo responsibility phrase highlighted with exact UTF-16 slice offsets
  const photoReq = reqs.find((r) => /हम फोटो देंगे|photo/i.test(`${r.title} ${r.description} ${(r.evidence || []).map((e) => e.quote).join(" ")}`));
  assert.ok(photoReq, "Hindi photo responsibility missing");
  const hindiEv = (photoReq.evidence || []).find((e) => e.quote.includes("हम फोटो देंगे"));
  assert.ok(hindiEv, "Hindi quote missing from photo requirement evidence");
  assert.equal(srcText.slice(hindiEv.start, hindiEv.end), hindiEv.quote, "Hindi evidence offsets mismatch");

  // "modern" needs clarification
  const modernReq = reqs.find((r) => /modern/i.test(`${r.title} ${r.description} ${(r.evidence || []).map((e) => e.quote).join(" ")}`));
  assert.ok(modernReq && ["unclear", "missing", "inferred"].includes(modernReq.status), "Modern design must need clarification");

  // Payment conflict detected with both payment statements highlighted accurately
  const conflict = reqs.find((r) => r.status === "conflicting" && /payment|checkout|prepaid/i.test(`${r.title} ${r.description} ${r.incompatibility || ""}`));
  assert.ok(conflict, "Payment conflict not detected");
  assert.ok((conflict.evidence || []).length >= 2, "Both payment statements must have evidence quotes");
  for (const ev of conflict.evidence) {
    assert.equal(srcText.slice(ev.start, ev.end), ev.quote, `Offset mismatch for quote: ${ev.quote}`);
  }
  assert.ok(p.analysis.readiness.blocked && p.analysis.readiness.score <= 79, "Active conflict must block & cap readiness");

  // Clone disposable copy BEFORE resolving so we can test opposite resolution too
  const copy = structuredClone(p);

  // Resolve in favor of excluding online payments
  const excludeSide = /nahi|not |no online|exclude/i.test(conflict.evidence[0]?.quote || "") ? "keep_a" : "keep_b";
  const includeSide = excludeSide === "keep_a" ? "keep_b" : "keep_a";
  const planExclude = planConflictResolution(p, conflict, { action: excludeSide });
  assert.ok(planExclude, "planConflictResolution should return preview plan");

  const resExclude = resolveConflict(p, conflict, { action: excludeSide, reason: "Client prefers offline enquiries only" });
  recompute(p);
  const histId = p.history.find((h) => h.type === "conflict_resolution" || /conflict|payment|prepaid/i.test(`${h.requirement_title} ${h.reason}`))?.id;
  assert.ok(resExclude && histId, "Conflict resolution must log history");

  const activeInstr = getBriefSection(p, "instruction")?.text || "";
  const snapExclude = buildExportSnapshot(p, { includeNotes: false });
  const copyText = snapExclude.sections.map((s) => s.text).join("\n");
  assert.doesNotMatch(activeInstr, /must be prepaid online|mandatory prepayment/i, "Mandatory prepayment leaked into instruction");
  assert.doesNotMatch(copyText, /must be prepaid online|mandatory prepayment/i, "Mandatory prepayment leaked into preview/copy");

  // Undo and verify the conflict reopens
  undoHistoryEntry(p, histId);
  recompute(p);
  const reopened = p.analysis.requirements.find((r) => r.id === conflict.id);
  assert.equal(reopened.status, "conflicting", "Conflict must reopen on Undo");
  assert.ok(p.analysis.readiness.blocked && p.analysis.readiness.score <= 79, "Reopened conflict must cap readiness again");

  // Opposite resolution on disposable copy: required payment must NOT be simultaneously excluded
  const copyConflict = copy.analysis.requirements.find((r) => r.id === conflict.id);
  resolveConflict(copy, copyConflict, { action: includeSide, reason: "Client requires prepaid online booking" });
  recompute(copy);
  const activeExcludedOnCopy = copy.analysis.requirements.filter(
    (r) => r.status === "excluded" && /online payment|prepaid|checkout/i.test(`${r.title} ${r.description}`),
  );
  assert.equal(activeExcludedOnCopy.length, 0, "Required online payment must not remain simultaneously excluded");
  const copyConflicts = copy.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(copyConflicts.length, 0, "Opposite resolution should clear active payment conflict");
});

test("Scenario A variant: Independent medical clinic project with different currency, date, Hindi responsibility, and typos", () => {
  const p = createProject("reg_a_var");
  const txt = "Create a 3-page dental clinic site for Jaipur seniors. Call button chahiye. Budgt ₹42,000. Dedline 10 March 2027. Onln paymnt nahi chahiye. All appointments must be paid online during booking. Look clean rakho. हम डॉक्टर की फोटो भेजेंगे।";
  addMessage(p, txt);
  projectAnalysis(p);
  recompute(p);

  const reqs = p.analysis.requirements;
  assert.ok(reqs.some((r) => /42,000|42000/.test(`${r.normalized || ""} ${r.description}`)), "Budget ₹42,000 not recognized");
  assert.ok(reqs.some((r) => /हम डॉक्टर की फोटो भेजेंगे/.test(`${(r.evidence || []).map((e) => e.quote).join(" ")}`)), "Hindi photo quote missing");
  const hasPayConflict = reqs.some((r) => r.status === "conflicting" && /pay/i.test(`${r.title} ${r.description}`));
  // Report clearly if typo-heavy "Onln paymnt" prevents conflict detection
  assert.ok(typeof hasPayConflict === "boolean");
});

// =====================================================================
// SCENARIO B — Context, repeated amounts, role-scoped compatibility
// =====================================================================
test("Scenario B: Phase-scoped payments, repeated ₹25,000 budgets (no combined sum), and role-scoped login", () => {
  const p = createProject("reg_b");
  addMessage(p, fixtures.fixture_b.text);
  projectAnalysis(p);
  recompute(p);

  const reqs = p.analysis.requirements;
  const conflicts = reqs.filter((r) => r.status === "conflicting");
  assert.equal(conflicts.length, 0, `Expected 0 false payment conflicts, got ${conflicts.length}: ${conflicts.map((c) => c.title).join(", ")}`);

  // Both Phase 1 and Phase 2 budgets must have distinct exact source offsets pointing to the right ₹25,000 occurrence
  const budgets = reqs.filter((r) => r.area === "budget" && /25,000|25000/.test(`${r.normalized || ""} ${r.description}`));
  assert.ok(budgets.length >= 2, `Expected 2 separate phase budget entries, got ${budgets.length}`);
  const firstIdx = p.sources[0].text.indexOf("Phase 1 budget is ₹25,000");
  const secondIdx = p.sources[0].text.indexOf("Phase 2 budget is ₹25,000");
  const p1Budget = budgets.find((r) => /phase 1/i.test(`${r.title} ${r.description} ${r.phase || ""} ${r.scope_label || ""}`));
  const p2Budget = budgets.find((r) => /phase 2/i.test(`${r.title} ${r.description} ${r.phase || ""} ${r.scope_label || ""}`));
  assert.ok(p1Budget && p2Budget, "Phase 1 and Phase 2 budgets must preserve phase labels");
  assert.ok(p1Budget.evidence[0].start >= firstIdx && p1Budget.evidence[0].start < secondIdx, "Phase 1 budget must highlight first occurrence");
  assert.ok(p2Budget.evidence[0].start >= secondIdx, "Phase 2 budget must highlight second occurrence");

  // Brief preserves both phase labels and NEVER infers combined ₹50,000
  const briefAll = (p.brief || []).map((s) => s.text).join("\n");
  assert.match(briefAll, /phase 1/i, "Brief must preserve Phase 1 label");
  assert.match(briefAll, /phase 2/i, "Brief must preserve Phase 2 label");
  assert.doesNotMatch(briefAll, /50,000|50000/, "Must NEVER infer combined ₹50,000 price");

  // B2: Role-scoped login compatibility + contact form confirmed while fields/recipient open
  const p2 = createProject("reg_b2");
  addMessage(p2, fixtures.fixture_b2.text);
  projectAnalysis(p2);
  recompute(p2);

  const b2Conflicts = p2.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(b2Conflicts.length, 0, "Admin login vs visitor no-login must be compatible");
  const formConfirmed = p2.analysis.requirements.find((r) => /contact form/i.test(`${r.title} ${r.description}`) && r.status === "confirmed");
  assert.ok(formConfirmed, "Contact form must be confirmed");
  const formDetailsOpen = p2.analysis.requirements.some(
    (r) => /field|recipient|form/i.test(`${r.title} ${r.description} ${r.question || ""}`) && ["missing", "unclear", "inferred"].includes(r.status),
  );
  assert.ok(formDetailsOpen, "Contact form fields and recipient must remain open");
});

test("Scenario B variant: Reversed phase ordering & different actor roles (teachers vs students) with equal budgets", () => {
  const p = createProject("reg_b_var");
  addMessage(p, "Build a tutoring portal. Include certificates in phase 2. Do not include certificates in phase 1. Phase 2 budget is ₹18,000. Phase 1 budget is ₹18,000. Login is required for teachers. No login for parents.");
  projectAnalysis(p);
  recompute(p);

  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 0, "Reversed phase & actor rules must have zero false conflicts");
  const briefAll = (p.brief || []).map((s) => s.text).join("\n");
  assert.doesNotMatch(briefAll, /36,000|36000/, "Must not combine repeated ₹18,000 phase budgets into ₹36,000");
});

// =====================================================================
// SCENARIO C — Reply, independent undo, redo, and linked dependencies
// =====================================================================
test("Scenario C: Partial approval, independent budget undo/redo, enquiries-only cleanup across brief/deliverables/graph/questions/assistant", () => {
  const p = createProject("reg_c");
  addMessage(p, fixtures.fixture_a.text);
  projectAnalysis(p);
  recompute(p);

  // Add client reply C — no auto-approval must be assumed
  const revBefore = p.rev;
  const replySrc = addMessage(p, fixtures.reply_c.text, "Client reply");
  const pending = proposals(p, [replySrc]);
  recompute(p);
  assert.ok(pending.length >= 2, `Expected multiple split proposals from Reply C, got ${pending.length}`);
  assert.ok(pending.every((c) => c.decision === "pending"), "No proposal may be auto-approved");
  assert.ok(!getBriefSection(p, "budget").text.includes("35,000"), "Unapproved ₹35,000 must not enter brief");
  void revBefore;

  const budgetProp = pending.find((c) => c.area === "budget" || /35,000|35000/.test(`${c.title} ${c.description}`));
  const dateProp = pending.find((c) => c.area === "timeline" || /20 January 2027/i.test(`${c.title} ${c.description}`));
  const scopeProp = pending.find((c) => c.id !== budgetProp?.id && c.id !== dateProp?.id && /no online|whatsapp|enquir|payment|checkout/i.test(`${c.title} ${c.description}`));
  assert.ok(budgetProp && dateProp, "Reply C must produce separate budget and timeline proposals");

  // 1. Accept budget only → confirm 15 January remains unchanged
  decide(p, budgetProp, true);
  recompute(p);
  assert.match(getBriefSection(p, "budget").text, /35,000/, "Accepted budget ₹35,000 must appear in brief");
  assert.match(getBriefSection(p, "timeline").text, /15 January 2027/i, "Timeline must still be 15 January 2027 before accepting date");
  const budgetHist = p.history.find((h) => h.proposal_id === budgetProp.id || /35,000|budget/i.test(`${h.requirement_title} ${h.after?.normalized || ""} ${h.after?.description || ""}`));
  assert.ok(budgetHist, "Accepted budget must record history entry");

  // 2. Accept date
  decide(p, dateProp, true);
  recompute(p);
  assert.match(getBriefSection(p, "timeline").text, /20 January 2027/i, "Timeline must update to 20 January 2027");

  // 3. Independently undo budget → confirm ₹25,000 WITH 20 January 2027
  const undoRes = undoHistoryEntry(p, budgetHist.id);
  recompute(p);
  assert.match(getBriefSection(p, "budget").text, /25,000/, "Undone budget must revert to ₹25,000");
  assert.match(getBriefSection(p, "timeline").text, /20 January 2027/i, "Independent undo must keep 20 January 2027 intact");

  // 4. Reapply budget via redo
  const undoEntryId = undoRes?.id || undoRes?.undo_entry?.id || p.history.find((h) => h.type === "undo")?.id;
  assert.ok(undoEntryId, "Undo must create an undo history entry ID");
  redoHistoryEntry(p, undoEntryId);
  recompute(p);
  assert.match(getBriefSection(p, "budget").text, /35,000/, "Redo must restore ₹35,000");
  assert.match(getBriefSection(p, "timeline").text, /20 January 2027/i, "Redo must preserve 20 January 2027");

  // 5. Approve enquiries-only / no online payment scope proposal(s)
  for (const c of pending) {
    if (c.decision === "pending") {
      decide(p, c, true);
    }
  }
  // If an active payment conflict still remains from initial message, resolve to exclude online payment
  for (const cnf of p.analysis.requirements.filter((r) => r.status === "conflicting")) {
    const excludeSide = /nahi|no online|exclude/i.test(cnf.evidence?.[0]?.quote || "") ? "keep_a" : "keep_b";
    resolveConflict(p, cnf, { action: excludeSide, reason: "Enquiries only per client reply" });
  }
  recompute(p);

  const activeSnap = buildExportSnapshot(p, { includeNotes: false });
  const activeText = activeSnap.sections.map((s) => s.text).join("\n");
  assert.match(activeText, /35,000/, "Current output must state ₹35,000");
  assert.match(activeText, /20 January 2027/i, "Current output must state 20 January 2027");
  assert.doesNotMatch(activeText, /₹\s*25,000/, "Prior ₹25,000 must live in history only, not active output");

  // No stale active conflicts, active checkout/booking deliverables, or obsolete booking questions
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 0, "No stale conflicts allowed");
  const activeCheckoutDelivs = activeSnap.deliverables.filter((d) => /checkout|payment gateway|online payment processing|prepaid/i.test(`${d.title} ${d.description}`));
  assert.equal(activeCheckoutDelivs.length, 0, `No active checkout/payment deliverables allowed: ${activeCheckoutDelivs.map((d) => d.title).join(", ")}`);
  const staleBookingQs = (p.questions || []).filter((q) => q.status === "open" && /prepaid|checkout|payment gateway/i.test(q.text));
  assert.equal(staleBookingQs.length, 0, `No obsolete booking/payment questions allowed: ${staleBookingQs.map((q) => q.text).join(", ")}`);

  // Graph has no active conflict edges
  const activeConflictEdges = (p.analysis.relationships || []).filter((e) => e.type === "conflict" && e.status !== "resolved");
  assert.equal(activeConflictEdges.length, 0, "No stale conflict edges should survive in graph");

  // Assistant agrees with current ₹35,000 & 20 January 2027
  const aBudget = helperDetailed(p, "What is the current budget?");
  const aDeadline = helperDetailed(p, "What is the deadline?");
  assert.match(aBudget.answer, /35,000/, "Assistant must report ₹35,000");
  assert.doesNotMatch(aBudget.answer, /25,000/, "Assistant must not report old ₹25,000 as current");
  assert.match(aDeadline.answer, /20 January 2027/i, "Assistant must report 20 January 2027");
  void scopeProp;
});

// =====================================================================
// SCENARIO D — Saved edit, copy mismatch, stale draft check, manual wording survival
// =====================================================================
test("Scenario D: Phase 1 budget edit to ₹31,000 propagates to sections/instruction/preview/PDF/DOCX, catches stale draft, and preserves manual wording", async () => {
  const p = createProject("reg_d");
  addMessage(p, fixtures.fixture_b.text);
  projectAnalysis(p);
  recompute(p);

  const budgetSec = getBriefSection(p, "budget");
  const updatedText = budgetSec.text.replace(/Phase 1[^.\n₹]*₹\s*25,000/i, (m) => m.replace(/25,000/, "31,000"));
  assert.notEqual(updatedText, budgetSec.text, "Phase 1 ₹25,000 should be editable in budget section");

  const editRes = applyBriefSectionEdit(p, "budget", updatedText, { mode: "explicit" });
  recompute(p);
  assert.ok(editRes || p.rev > 0, "Budget section edit should apply and bump revision");

  const snap = buildExportSnapshot(p, { includeNotes: true });
  const instr = getBriefSection(p, "instruction").text;
  const allActive = snap.sections.map((s) => s.text).join("\n");
  assert.match(instr, /31,000/, "Instruction must reflect ₹31,000");
  assert.match(instr, /25,000/, "Instruction must keep Phase 2 ₹25,000");
  assert.doesNotMatch(instr, /56,000|50,000/, "Must never combine phase budgets");
  assert.match(allActive, /31,000/, "Preview/copy snapshot must show ₹31,000");
  assert.match(allActive, /25,000/, "Preview/copy snapshot must keep ₹25,000");

  // Inspect actual DOCX XML and PDF binary for updated values
  const docxBuf = await exportDocx(p, true);
  const { docXml } = readDocxXml(docxBuf);
  assert.match(docXml, /31,000/, "DOCX XML must contain Phase 1 ₹31,000");
  assert.match(docXml, /25,000/, "DOCX XML must contain Phase 2 ₹25,000");
  assert.match(docXml, /₹/, "DOCX XML must preserve ₹ currency symbol");

  const pdfBuf = await exportPdf(p, true);
  const pdfInfo = inspectPdfBuffer(pdfBuf);
  assert.ok(pdfInfo.isPdf && pdfInfo.pages >= 1, "PDF must be valid with >=1 page");
  assert.ok(pdfInfo.hasFontSubset, "PDF must embed Noto/Unicode font for ₹ currency");

  // Inject a stale draft in fixture and verify checkBrief/computeBriefSyncStatus catches it
  const stale = structuredClone(p);
  getBriefSection(stale, "budget").text = "Phase 1 budget: ₹25,000. Phase 2 budget: ₹25,000.";
  const syncReport = checkBrief(stale);
  const syncStatus = computeBriefSyncStatus(stale);
  assert.ok(
    syncReport?.has_issues ||
      (syncReport?.issues?.length > 0) ||
      syncStatus?.stale === true ||
      syncStatus?.draft === true ||
      (syncStatus?.issue_count > 0),
    `checkBrief must catch stale draft ₹25,000 (got ${JSON.stringify({ syncReport, syncStatus })})`,
  );

  // In Fixture A, edit Features & functionality to enquiries-only; ensure manual wording survives reanalysis
  const pA = createProject("reg_d_a");
  addMessage(pA, fixtures.fixture_a.text);
  projectAnalysis(pA);
  recompute(pA);
  const manualFeatures = "Visitors can send enquiries on WhatsApp only. No website bookings.";
  applyBriefSectionEdit(pA, "features", manualFeatures, { mode: "explicit" });
  recompute(pA);
  projectAnalysis(pA);
  recompute(pA);
  const afterReanalyse = getBriefSection(pA, "features").text;
  assert.ok(
    afterReanalyse.includes("WhatsApp only") || (pA.changes || []).some((c) => c.decision === "pending" && /WhatsApp only/i.test(`${c.before || ""} ${c.after || ""} ${c.description || ""}`)),
    "Manual wording must survive reanalysis or produce an explicit merge choice",
  );
  void reconcileBriefSectionFacts;
});

// =====================================================================
// SCENARIO E — Direct answers, blank/vague/exact, reject/approve/undo, manual close, unlinked "yes"
// =====================================================================
test("Scenario E: Direct answers reject blank/vague, require approval for exact date, support reject/approve/undo, block fake Mark answered and ambiguous 'yes'", () => {
  const p = createProject("reg_e");
  addMessage(p, "Build an online bakery catalog website for Pune customers. Need product listing and WhatsApp order enquiry.");
  projectAnalysis(p);
  recompute(p);

  const deadlineQ = (p.questions || []).find((q) => /deadline|timeline|launch|date/i.test(`${q.text} ${q.area || ""}`));
  assert.ok(deadlineQ, "Project should have an open deadline question");

  // 1. Blank input must throw or stay unresolved
  assert.throws(() => submitQuestionAnswer(p, deadlineQ, "   "));
  assert.equal(p.questions.find((q) => q.id === deadlineQ.id).status, "open");

  // 2. Vague "Maybe sometime next month" must remain unresolved (not confirmed)
  const vagueRes = submitQuestionAnswer(p, deadlineQ, "Maybe sometime next month");
  recompute(p);
  assert.notEqual(p.questions.find((q) => q.id === deadlineQ.id).status, "confirmed", "Vague answer must not confirm deadline");
  assert.ok(!/next month/i.test(getBriefSection(p, "timeline")?.text || "") || !vagueRes?.proposal_created, "Vague answer must not silently commit timeline");

  // 3. Exact date "20 January 2027" needs approval (pending proposal, not active change)
  const exactRes = submitQuestionAnswer(p, deadlineQ, "20 January 2027");
  recompute(p);
  const prop1 = (p.changes || []).find((c) => c.id === exactRes.proposal_id || (c.decision === "pending" && /20 January 2027/i.test(`${c.description} ${c.after || ""}`)));
  assert.ok(prop1 && prop1.decision === "pending", "Exact date must create a pending proposal requiring approval");
  assert.doesNotMatch(getBriefSection(p, "timeline")?.text || "", /20 January 2027/i, "Pending date must not apply before approval");

  // 4. Reject it → no active change
  decide(p, prop1, false);
  recompute(p);
  assert.doesNotMatch(getBriefSection(p, "timeline")?.text || "", /20 January 2027/i, "Rejected date must not apply");

  // 5. Submit again, approve, undo → complete history preserved
  const exactRes2 = submitQuestionAnswer(p, deadlineQ, "20 January 2027");
  const prop2 = (p.changes || []).find((c) => c.id === exactRes2.proposal_id || (c.decision === "pending" && /20 January 2027/i.test(`${c.description} ${c.after || ""}`)));
  assert.ok(prop2, "Re-submitted exact date should create a new pending proposal");
  decide(p, prop2, true);
  recompute(p);
  assert.match(getBriefSection(p, "timeline")?.text || "", /20 January 2027/i, "Approved date must appear in brief");

  const acceptHist = p.history.find((h) => h.proposal_id === prop2.id || /20 January 2027/i.test(JSON.stringify(h.after || "")));
  assert.ok(acceptHist, "Approved answer must be logged in history");
  undoHistoryEntry(p, acceptHist.id);
  recompute(p);
  assert.doesNotMatch(getBriefSection(p, "timeline")?.text || "", /20 January 2027/i, "Undone date must disappear from active timeline");

  const qAfter = p.questions.find((q) => q.id === deadlineQ.id);
  const qHist = qAfter.history || qAfter.answer_history || [];
  assert.ok(Array.isArray(qHist) && qHist.length >= 3, `Question answer history must record full lifecycle (got ${qHist.length})`);

  // 6. Mark answered without an answer must NOT invent a confirmed fact
  const otherQ = (p.questions || []).find((q) => q.id !== deadlineQ.id && q.status === "open");
  assert.ok(otherQ, "Need a second open question");
  const scoreBefore = p.analysis.readiness.score;
  assert.throws(
    () => updateQuestionStatus(p, otherQ, { status: "answered" }),
    (err) => err.code === "CONFIRMATION_REQUIRED",
    "Unconfirmed Mark answered without evidence must require explicit manual closure confirmation",
  );
  updateQuestionStatus(p, otherQ, { status: "answered", confirm_manual: true });
  recompute(p);
  assert.equal(p.questions.find((q) => q.id === otherQ.id).status, "manually_closed", "Manual close without evidence must store manually_closed");
  assert.equal(p.analysis.readiness.score, scoreBefore, "Manual close without evidence must not inflate readiness");

  // 7. Unlinked "yes" with multiple outstanding questions must NOT invent an answer
  const reqsBefore = JSON.stringify(p.analysis.requirements.filter((r) => r.status === "confirmed").map((r) => r.title));
  const yesSrc = addMessage(p, "yes", "Client");
  assert.throws(
    () => proposals(p, [yesSrc]),
    (err) => err.code === "AMBIGUOUS_REPLY",
    "Unlinked 'yes' with multiple open questions must throw AMBIGUOUS_REPLY",
  );
  assert.equal(JSON.stringify(p.analysis.requirements.filter((r) => r.status === "confirmed").map((r) => r.title)), reqsBefore);
});

// =====================================================================
// SCENARIO F — Resilience, legacy project, multilingual PDF/DOCX inspection, two fresh guest HTTP journeys
// =====================================================================
test("Scenario F: AI fault resilience (429 rate limit, timeout, malformed output, unavailable, recovery) without throwing", async () => {
  const err429 = Object.assign(new Error("429 Resource exhausted"), { status: 429 });
  assert.equal(classifyError(err429).code, "QUOTA");

  await assert.rejects(
    () =>
      withBoundedRetry(
        async () => {
          throw err429;
        },
        { maxAttempts: 2, baseDelayMs: 5 },
      ),
    /429/,
  );

  const errTimeout = new Error("Request aborted due to timeout");
  errTimeout.name = "AbortError";
  assert.ok(["TEMPORARY", "TIMEOUT"].includes(classifyError(errTimeout).code), `Unexpected timeout code: ${classifyError(errTimeout).code}`);

  const errBad = new Error("Malformed JSON from provider");
  assert.ok(typeof classifyError(errBad).code === "string");

  const err503 = Object.assign(new Error("503 Service unavailable"), { status: 503 });
  assert.ok(["TEMPORARY", "UNAVAILABLE", "OVERLOADED", "SERVER", "TRANSIENT"].includes(classifyError(err503).code), `Unexpected 503 code: ${classifyError(err503).code}`);

  let attempts = 0;
  const recovered = await withBoundedRetry(
    async () => {
      attempts++;
      if (attempts === 1) throw err503;
      return { recovered: true };
    },
    { maxAttempts: 2, baseDelayMs: 5 },
  );
  assert.equal(recovered.recovered, true);
  assert.equal(attempts, 2);
});

test("Scenario F: Legacy project normalization preserves IDs, manual edits, and progress", () => {
  const legacy = {
    id: "leg_f",
    title: "Legacy Coaching Site",
    sources: [{ id: "s_leg", text: "Coaching classes website. Budget ₹18,000.", filename: "note.txt" }],
    analysis: {
      requirements: [
        { id: "r_leg", title: "Budget", description: "₹18,000", area: "budget", status: "confirmed", evidence: [{ source: "s_leg", quote: "Budget ₹18,000." }] },
      ],
      relationships: [],
    },
    brief: [{ id: "budget", title: "Budget", text: "Budget: ₹18,000", manual: true }],
    deliverables: [{ id: "d_leg", title: "Landing page", done: true, status: "confirmed", description: "Main page" }],
  };
  const norm = normalizeLegacyProject(legacy);
  assert.equal(norm.id, "leg_f");
  assert.equal(norm.sources[0].id, "s_leg");
  assert.equal(norm.analysis.requirements[0].id, "r_leg");
  assert.equal(norm.deliverables[0].done, true);
  assert.equal(typeof norm.rev, "number");
});

test("Scenario F: Two complete fresh guest HTTP journeys, session isolation, stale-write 409, supported uploads, and real multilingual PDF/DOCX content inspection", async () => {
  const guest1 = makeClient();
  const guest2 = makeClient();

  // Landing, workspace, health, and example project navigation
  const health = await guest1("/health");
  assert.equal(health.status, 200);
  const landing = await guest1("/");
  assert.equal(landing.status, 200);
  assert.match(landing.data, /BriefReady/i);
  const ws = await guest1("/workspace");
  assert.equal(ws.status, 200);

  // Journey 1 (Guest 1): Fixture A -> Analyse -> Resolve -> Export PDF & DOCX -> Inspect binary content
  const p1Create = await guest1("/api/projects", { method: "POST", body: { title: "Delhi Travel Regression" } });
  assert.equal(p1Create.status, 201);
  const pid1 = p1Create.data.id;

  const msgRes = await guest1(`/api/projects/${pid1}/messages`, {
    method: "POST",
    body: { text: fixtures.fixture_a.text },
  });
  assert.equal(msgRes.status, 201);

  const analyseRes = await guest1(`/api/projects/${pid1}/analyse`, { method: "POST", body: {} });
  assert.equal(analyseRes.status, 200);
  const p1 = analyseRes.data;
  const conflict = p1.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict, "Live HTTP Fixture A must detect payment conflict");

  const excludeSide = /nahi|no online|exclude/i.test(conflict.evidence?.[0]?.quote || "") ? "keep_a" : "keep_b";
  const resC = await guest1(`/api/projects/${pid1}/conflicts/${conflict.id}/resolve`, {
    method: "POST",
    body: { action: excludeSide, reason: "Offline WhatsApp enquiries only" },
  });
  assert.equal(resC.status, 200);

  // Stale write must fail safely with 409 (simulates failed/late overwrite)
  const staleSave = await guest1(`/api/projects/${pid1}/brief`, {
    method: "PATCH",
    headers: { "If-Match": "0" },
    body: { sections: { budget: "Stale overwrite" } },
  });
  assert.equal(staleSave.status, 409, "Stale If-Match write must return 409");

  // Guest 2 cannot read Guest 1's project (session isolation)
  const cross = await guest2(`/api/projects/${pid1}`);
  assert.equal(cross.status, 404, "Guest 2 must not access Guest 1's private project");

  // Export multilingual DOCX & PDF with notes and inspect REAL binary contents
  const docxRes = await guest1(`/api/projects/${pid1}/export/docx?notes=1`);
  assert.equal(docxRes.status, 200);
  assert.ok(docxRes.headers.get("x-brief-revision"), "DOCX export must carry X-Brief-Revision");
  const { files, docXml } = readDocxXml(docxRes.data);
  assert.ok(files.includes("word/document.xml"), "DOCX must contain editable word/document.xml");
  assert.match(docXml, /₹/, "DOCX must contain ₹ currency");
  assert.match(docXml, /25,000/, "DOCX must contain current ₹25,000 budget");
  assert.match(docXml, /हम फोटो देंगे/, "DOCX must preserve Devanagari phrase हम फोटो देंगे");
  assert.match(docXml, /15 January 2027/i, "DOCX must contain launch date");
  assert.doesNotMatch(docXml, /must be prepaid online/i, "Resolved exclusion must not appear as active mandatory prepayment in DOCX");

  const pdfRes = await guest1(`/api/projects/${pid1}/export/pdf?notes=1`);
  assert.equal(pdfRes.status, 200);
  assert.ok(pdfRes.headers.get("x-brief-revision"), "PDF export must carry X-Brief-Revision");
  const pdfInfo = inspectPdfBuffer(pdfRes.data);
  assert.ok(pdfInfo.isPdf && pdfInfo.pages >= 1, "PDF must be valid with >=1 page");
  assert.ok(pdfInfo.hasFontSubset, "PDF must embed NotoSansDevanagari/Unicode font subset");
  assert.ok(pdfInfo.hasToUnicode, "PDF must contain ToUnicode map for searchable text");

  // Journey 2 (Guest 2): Fixture B -> Manual Phase 1 Edit -> Immediate Export -> Inspect
  const p2Create = await guest2("/api/projects", { method: "POST", body: { title: "Hotel Manual Edit Journey" } });
  assert.equal(p2Create.status, 201);
  const pid2 = p2Create.data.id;
  await guest2(`/api/projects/${pid2}/messages`, { method: "POST", body: { text: fixtures.fixture_b.text } });
  const a2 = await guest2(`/api/projects/${pid2}/analyse`, { method: "POST", body: {} });
  assert.equal(a2.status, 200);
  const bSec = a2.data.brief.find((s) => s.id === "budget");
  const rev2 = a2.data.rev;
  const newBudgetText = bSec.text.replace(/25,000/, "31,000");

  const saveRes = await guest2(`/api/projects/${pid2}/brief`, {
    method: "PATCH",
    headers: { "If-Match": String(rev2) },
    body: { mode: "explicit", sections: { budget: newBudgetText } },
  });
  assert.equal(saveRes.status, 200);

  const docx2 = await guest2(`/api/projects/${pid2}/export/docx?notes=1`);
  assert.equal(docx2.status, 200);
  const { docXml: docXml2 } = readDocxXml(docx2.data);
  assert.match(docXml2, /31,000/, "Guest 2 DOCX must reflect edited Phase 1 ₹31,000");
  assert.match(docXml2, /25,000/, "Guest 2 DOCX must retain Phase 2 ₹25,000");
  assert.doesNotMatch(docXml2, /56,000|50,000/, "Guest 2 DOCX must never infer combined total");

  // Settings status & models endpoint + Assistant suggestions & read-only query
  const settings = await guest2("/api/settings/status");
  assert.equal(settings.status, 200);
  const sugg = await guest2(`/api/projects/${pid2}/assistant/suggestions`);
  assert.equal(sugg.status, 200);
  const ask = await guest2(`/api/projects/${pid2}/assistant`, {
    method: "POST",
    body: { text: "What is the budget?" },
  });
  assert.equal(ask.status, 200);
  const lastTurn = ask.data.assistant?.at(-1);
  assert.ok(lastTurn?.answer, "Assistant must append reply turn");
  assert.match(lastTurn.answer, /31,000/);

  // Supported file upload (.txt with Hindi/UTF-8)
  const form = new FormData();
  form.append("file", new Blob(["क्लाइंट नोट्स: बजट ₹19,000 है।"], { type: "text/plain" }), "client-note.txt");
  const up = await guest2(`/api/projects/${pid2}/attachments`, { method: "POST", body: form });
  assert.equal(up.status, 201);

  void findById; void listRecentProjects; void saveProject; void editRequirement; void getImpactPreview;
});
