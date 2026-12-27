import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { exportDocx, exportPdf } from "../lib/export.js";
import {
  buildExportSnapshot,
  checkBrief,
  computeBriefSyncStatus,
  detectBriefSectionFactChanges,
  toSingleParagraph,
} from "../lib/proposal.js";
import { createProject } from "../lib/store.js";
import {
  addMessage,
  applyBriefSectionEdit,
  projectAnalysis,
  reconcileBriefSectionFacts,
} from "../lib/workflow.js";

function extractZipText(buf, targetName) {
  let offset = 0;
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = buf.subarray(dataStart, dataStart + compSize);
    if (name === targetName) {
      if (method === 0) return data.toString("utf8");
      if (method === 8) return zlib.inflateRawSync(data).toString("utf8");
    }
    offset = dataStart + compSize;
  }
  return "";
}

function makeProject(text) {
  const p = createProject("sync04-test", false);
  if (text) {
    addMessage(p, text);
    projectAnalysis(p);
  }
  return p;
}

const PHASE_TEXT = "Build a school portal. Phase 1 budget is ₹25,000. Phase 2 budget is ₹25,000.";

test("[04] Phase 1 budget edit updates ONLY Phase 1 ID across instruction, preview, copy, PDF, and DOCX without touching Phase 2 or fabricating client quotes", async () => {
  const p = makeProject(PHASE_TEXT);
  const budgets = p.analysis.requirements.filter((r) => r.area === "budget" && r.status === "confirmed");
  assert.equal(budgets.length, 2);
  const p1 = budgets.find((r) => /phase 1/i.test(r.description));
  const p2 = budgets.find((r) => /phase 2/i.test(r.description));
  assert.ok(p1 && p2);
  const origClientQuoteP1 = p1.evidence?.[0]?.quote || "";

  // Step 1: Draft edit separates draft text from committed scope
  const editedBudget = "Phase 1 budget is ₹31,000.\n\nPhase 2 budget is ₹25,000.";
  applyBriefSectionEdit(p, "budget", editedBudget, { mode: "draft" });
  const draftSync = computeBriefSyncStatus(p);
  assert.equal(draftSync.synchronized, false);
  assert.equal(draftSync.status_label, "Draft saved", "Draft edit must report Draft saved, NOT All sections synchronized");
  assert.match(p.analysis.requirements.find((r) => r.id === p1.id).description, /25,000/, "Draft mode must not silently mutate committed requirement");
  assert.equal(draftSync.pending_fact_updates.length, 1);
  assert.equal(draftSync.pending_fact_updates[0].req_id, p1.id, "Must target ONLY Phase 1 ID");
  assert.equal(checkBrief(p).issues.some((i) => i.kind === "unsynced_draft"), true);

  // Step 2: Explicit edit applies unambiguous non-approved Phase 1 change cleanly
  applyBriefSectionEdit(p, "budget", editedBudget, { mode: "explicit" });
  const p1After = p.analysis.requirements.find((r) => r.id === p1.id);
  const p2After = p.analysis.requirements.find((r) => r.id === p2.id);
  assert.match(p1After.description, /₹31,000/, "Phase 1 requirement updated to ₹31,000");
  assert.match(p2After.description, /₹25,000/, "Phase 2 requirement MUST remain ₹25,000");
  assert.equal(p1After.verification_status, "user_decision", "Must label edit honestly as user decision");
  assert.equal(p1After.evidence?.[0]?.quote || "", origClientQuoteP1, "Original client quote MUST NOT be rewritten or fabricated");

  // All sections synchronized!
  const afterSync = computeBriefSyncStatus(p);
  assert.equal(afterSync.synchronized, true, `Expected synchronized, got: ${JSON.stringify(afterSync.unsynced_sections)}`);
  assert.equal(afterSync.status_label, "All sections synchronized");

  // Unified export snapshot, single paragraph instruction, full proposal, DOCX, PDF all agree
  const snap = buildExportSnapshot(p, { includeNotes: true });
  assert.ok(!snap.instruction.includes("\n"), "Copy Brief instruction must remain a single paragraph");
  assert.match(snap.instruction, /Phase 1 budget is ₹31,000/i);
  assert.match(snap.instruction, /Phase 2 budget is ₹25,000/i);
  assert.match(snap.full_proposal_text, /₹31,000/);
  assert.match(snap.full_proposal_text, /₹25,000/);

  const xml = extractZipText(await exportDocx(p, false), "word/document.xml");
  assert.match(xml, /31,000/);
  assert.match(xml, /25,000/);
  assert.ok(xml.includes("Pending decisions"), "Proposal DOCX must include separated Pending decisions section");

  const pdfBuf = await exportPdf(p, false);
  assert.equal(pdfBuf.subarray(0, 4).toString("ascii"), "%PDF");
});

test("[04] approved requirements, manual instruction overrides, and ambiguous edits require explicit confirmation (Apply / Keep original / Merge)", () => {
  // Approved requirement requires confirmation
  const pApp = makeProject(PHASE_TEXT);
  const p1 = pApp.analysis.requirements.find((r) => /phase 1/i.test(r.description));
  p1.approved = true;
  applyBriefSectionEdit(pApp, "budget", "Phase 1 budget is ₹31,000.\n\nPhase 2 budget is ₹25,000.", { mode: "explicit" });
  assert.equal(computeBriefSyncStatus(pApp).synchronized, false, "Editing an approved requirement must NOT auto-commit");
  assert.match(p1.description, /25,000/);

  // Keep original reverts draft cleanly
  reconcileBriefSectionFacts(pApp, "budget", { action: "keep_original" });
  assert.equal(computeBriefSyncStatus(pApp).synchronized, true);
  assert.match(pApp.brief.find((s) => s.id === "budget").text, /Phase 1 budget is ₹25,000/);

  // Manual instruction override requires confirmation & preserves custom instruction text
  const pMan = makeProject(PHASE_TEXT);
  const instr = pMan.brief.find((s) => s.id === "instruction");
  instr.text = "Custom executive instruction kept by editor.";
  instr.manual = true;
  applyBriefSectionEdit(pMan, "budget", "Phase 1 budget is ₹31,000.\n\nPhase 2 budget is ₹25,000.", { mode: "explicit" });
  assert.equal(computeBriefSyncStatus(pMan).synchronized, false);
  assert.equal(pMan.brief.find((s) => s.id === "instruction").text, "Custom executive instruction kept by editor.");

  // Ambiguous edit (omits phase when two phased budgets exist) must NOT guess
  const pAmb = makeProject(PHASE_TEXT);
  applyBriefSectionEdit(pAmb, "budget", "Budget is ₹31,000.", { mode: "explicit" });
  const ambUpdates = pAmb.brief.find((s) => s.id === "budget").pending_fact_updates || [];
  assert.equal(ambUpdates.length, 1);
  assert.equal(ambUpdates[0].ambiguous, true, "Omitting phase must be flagged ambiguous");
  assert.throws(() => reconcileBriefSectionFacts(pAmb, "budget", { action: "apply" }), /Select which requirement/);

  // Explicit target selection resolves the ambiguous edit cleanly
  const targetP2 = pAmb.analysis.requirements.find((r) => /phase 2/i.test(r.description));
  reconcileBriefSectionFacts(pAmb, "budget", {
    action: "apply",
    target_req_ids: { [ambUpdates[0].id]: targetP2.id },
  });
  assert.match(pAmb.analysis.requirements.find((r) => r.id === targetP2.id).description, /31,000/);
  assert.match(pAmb.analysis.requirements.find((r) => /phase 1/i.test(r.description)).description, /25,000/);
});

test("[04] preserves unaffected custom wording and separates pending decisions from agreed commitments", () => {
  const p = makeProject(PHASE_TEXT);
  applyBriefSectionEdit(
    p,
    "budget",
    "Phase 1 budget is ₹31,000.\n\nPhase 2 budget is ₹25,000.\n\nInvoices will be raised monthly.",
    { mode: "explicit" },
  );
  const bud = p.brief.find((s) => s.id === "budget");
  assert.match(bud.text, /31,000/);
  assert.match(bud.text, /25,000/);
  assert.match(bud.text, /Invoices will be raised monthly/i, "Custom wording must be preserved");
  assert.match(p.brief.find((s) => s.id === "instruction").text, /31,000/);

  const snap = buildExportSnapshot(p, { includeNotes: false });
  assert.ok(snap.pending_decisions.length >= 1, "Open/missing items appear in separated pending_decisions");
  assert.equal(snap.draft, true, "Draft remains marked draft when open checks exist");
  assert.equal(toSingleParagraph("Line one.\n\nLine two."), "Line one. Line two.");
});

test("[04] generalized novel inputs across Hindi Devanagari digits, Hinglish, typos, and different project types", () => {
  // Hindi Devanagari digits & चरण matching
  const pHindi = makeProject("Build a clinic portal. Phase 1 budget is ₹20,000. Phase 2 budget is ₹20,000.");
  const hindiChanges = detectBriefSectionFactChanges(pHindi, "budget", "चरण १ बजट ₹२८,०००.\n\nचरण २ बजट ₹२०,०००.");
  assert.equal(hindiChanges.length, 1, "Only Phase 1 changed in Devanagari digits");
  assert.equal(hindiChanges[0].ambiguous, false);
  assert.match(hindiChanges[0].proposed_desc, /28,000/);

  // Novel domain: logistics dashboard with typo timeline edit
  const pLog = makeProject("Build a courier tracking dashboard. Budget ₹50,000. Launch by 10 March 2027.");
  const timeChanges = detectBriefSectionFactChanges(pLog, "timeline", "Launc by 25 March 2027.");
  assert.equal(timeChanges.length, 1);
  assert.match(timeChanges[0].new_value, /25 March 2027/i);

  // Novel domain: tutoring website with shorthand currency (45k)
  const pTutor = makeProject("Build a tutoring website. Budget ₹30,000. Launch by 15 May 2027.");
  applyBriefSectionEdit(pTutor, "budget", "Budget is ₹45k.", { mode: "explicit" });
  const budReq = pTutor.analysis.requirements.find((r) => r.area === "budget");
  assert.match(budReq.description, /45k/i);
  assert.equal(budReq.verification_status, "user_decision");
});

test("[04] live HTTP: draft save vs synchronized headers, reconcile endpoint, and unified export snapshot", async () => {
  const base = "http://127.0.0.1:3000";
  let cookie = "";
  let csrf = "";
  const req = async (urlPath, opts = {}) => {
    const headers = { ...(opts.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    if (csrf && opts.method && !["GET", "HEAD"].includes(opts.method) && !headers["X-CSRF-Token"]) {
      headers["X-CSRF-Token"] = csrf;
    }
    const res = await fetch(base + urlPath, { ...opts, headers });
    const sc = res.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    const tok = res.headers.get("x-csrf-token");
    if (tok) csrf = tok;
    return res;
  };

  await req("/api/settings/status");
  const p0 = await (
    await req("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Sync04 Live Test" }),
    })
  ).json();
  const p1 = await (
    await req(`/api/projects/${p0.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": String(p0.rev) },
      body: JSON.stringify({ text: PHASE_TEXT }),
    })
  ).json();
  const p2 = await (
    await req(`/api/projects/${p0.id}/analyse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": String(p1.rev) },
      body: JSON.stringify({}),
    })
  ).json();

  // Draft save sets unsynced status
  const p3 = await (
    await req(`/api/projects/${p0.id}/brief`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "If-Match": String(p2.rev) },
      body: JSON.stringify({
        mode: "draft",
        sections: { budget: "Phase 1 budget is ₹31,000.\n\nPhase 2 budget is ₹25,000." },
      }),
    })
  ).json();
  assert.equal(p3.sync_status.synchronized, false);
  assert.equal(p3.sync_status.status_label, "Draft saved");

  // Snapshot exposes unsynced header and draft_mode=generated offers consistent alternative
  const snapUnsynced = await req(`/api/projects/${p0.id}/export/snapshot`);
  assert.equal(snapUnsynced.headers.get("x-brief-sync"), "unsynced");
  const snapGen = await (await req(`/api/projects/${p0.id}/export/snapshot?draft_mode=generated`)).json();
  assert.match(snapGen.instruction, /Phase 1 budget is ₹25,000/i);

  // Reconcile Apply updates Phase 1 ONLY and synchronizes all sections
  const p4 = await (
    await req(`/api/projects/${p0.id}/brief/reconcile`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": String(p3.rev) },
      body: JSON.stringify({ section_id: "budget", action: "apply" }),
    })
  ).json();
  assert.equal(p4.sync_status.synchronized, true);
  assert.equal(p4.sync_status.status_label, "All sections synchronized");

  const snapSynced = await req(`/api/projects/${p0.id}/export/snapshot`);
  assert.equal(snapSynced.headers.get("x-brief-sync"), "synced");
  const syncedJson = await snapSynced.json();
  assert.match(syncedJson.instruction, /Phase 1 budget is ₹31,000/i);
  assert.match(syncedJson.instruction, /Phase 2 budget is ₹25,000/i);

  const pdfRes = await req(`/api/projects/${p0.id}/export/pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get("x-brief-sync"), "synced");
  assert.equal(pdfRes.headers.get("x-brief-revision"), String(p4.rev));

  const docxRes = await req(`/api/projects/${p0.id}/export/docx`);
  assert.equal(docxRes.status, 200);
  const docxBuf = Buffer.from(await docxRes.arrayBuffer());
  const xml = extractZipText(docxBuf, "word/document.xml");
  assert.match(xml, /31,000/);
  assert.match(xml, /25,000/);

  await req(`/api/projects/${p0.id}`, {
    method: "DELETE",
    headers: { "If-Match": String(p4.rev) },
  });
});
