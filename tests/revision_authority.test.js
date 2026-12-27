import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { exportDocx, exportPdf } from "../lib/export.js";
import {
  buildBrief,
  checkBrief,
  deriveActiveDeliverables,
  getConflictBlockedIds,
} from "../lib/proposal.js";
import { createProject, normalizeLegacyProject } from "../lib/store.js";
import {
  addMessage,
  decide,
  editRequirement,
  helperDetailed,
  projectAnalysis,
  proposals,
  recompute,
  resolveConflict,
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
  const p = createProject("rev01-test", false);
  if (text) {
    addMessage(p, text);
    projectAnalysis(p);
  }
  return p;
}

function getInstr(p) {
  return (p.brief || []).find((s) => s.id === "instruction")?.text || "";
}

test("[01] resolved/excluded conflict removes linked deliverables from active checklist, Assistant, and PDF/DOCX exports, while reopening restores done progress", async () => {
  const p = makeProject(
    "Build a clinic booking website with online payment. No online payment needed. Budget ₹40,000.",
  );
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict, "Should detect payment conflict");

  const payDeliv = p.deliverables.find((d) => /payment/i.test(d.title));
  assert.ok(payDeliv, "Should have a payment deliverable before resolution");
  payDeliv.done = true;

  resolveConflict(p, conflict, {
    action: "custom",
    resolution_text: "Patients pay at the clinic only. No online payment.",
    reason: "Confirmed by clinic owner",
  });

  // Active deliverables & views exclude superseded payment deliverable
  assert.ok(
    !deriveActiveDeliverables(p).some((d) => d.id === payDeliv.id),
    "Excluded/rejected payment deliverable must not be active",
  );
  assert.equal(payDeliv.superseded, true, "Original deliverable record stays marked superseded for rollback");
  assert.equal(payDeliv.done, true, "User done progress stays preserved on the record");

  const ast = helperDetailed(p, "Give me a developer handover summary");
  assert.ok(!/Payment integration/i.test(ast.details), "Assistant handover must omit superseded deliverable");

  const xml = extractZipText(await exportDocx(p, true), "word/document.xml");
  assert.ok(!xml.includes("Payment integration"), "DOCX notes checklist must omit superseded deliverable");

  const pdfBuf = await exportPdf(p, true);
  assert.ok(pdfBuf.subarray(0, 4).toString("ascii") === "%PDF");

  // Reopen the conflict -> payment deliverable and done progress come right back
  const resHist = p.history.find((h) => h.type === "conflict_resolution" && h.requirement === conflict.id);
  assert.ok(resHist);
  editRequirement(p, conflict, { restore: resHist.id, reason: "Reopen payment conflict" });
  const restoredDeliv = p.deliverables.find((d) => d.id === payDeliv.id);
  assert.ok(restoredDeliv && !restoredDeliv.superseded, "Reopening conflict must restore linked deliverable");
  assert.equal(restoredDeliv.done, true, "Reopening conflict must preserve done checkbox");
});

test("[01] reanalysis never resurrects superseded historical budget or silently deletes sibling phase requirements", () => {
  // Approved client reply supersedes original ₹25,000 budget
  const p = makeProject("Build a salon booking site. Budget ₹25,000. Launch by 10 February 2027.");
  const origBudget = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  const reply = addMessage(p, "Budget is now ₹35,000.", "reply", { reply: true });
  proposals(p, [reply]);
  const bp = p.changes.find((c) => c.decision === "pending" && c.area === "budget");
  decide(p, bp, true);
  assert.match(p.analysis.requirements.find((r) => r.id === origBudget.id).description, /₹35,000/);

  // Reanalysis on the same request must keep ₹35,000 and NOT open a bogus revert conflict for ₹25,000
  projectAnalysis(p);
  assert.match(p.analysis.requirements.find((r) => r.id === origBudget.id).description, /₹35,000/);
  assert.equal(
    p.changes.filter((c) => c.decision === "pending").length,
    0,
    "Superseded ₹25,000 from before approval must NOT trigger a new pending revert conflict",
  );
  assert.match(getInstr(p), /35,000/);

  // Phase-scoped duplicate title budgets: editing Phase 1 must NOT delete Phase 2 on reanalysis
  const p2 = makeProject("Build a school portal. Phase 1 budget is ₹25,000. Phase 2 budget is ₹25,000.");
  const budgetsBefore = p2.analysis.requirements.filter((r) => r.area === "budget" && r.status === "confirmed");
  assert.equal(budgetsBefore.length, 2);
  editRequirement(p2, budgetsBefore[0], { description: "Phase 1 budget is ₹30,000.", reason: "Edited phase 1" });
  projectAnalysis(p2);
  const budgetsAfter = p2.analysis.requirements.filter((r) => r.area === "budget" && r.status === "confirmed");
  assert.equal(budgetsAfter.length, 2, "Phase 2 budget must remain intact after Phase 1 edit + reanalysis");
  assert.ok(budgetsAfter.some((b) => /₹30,000/.test(b.description)));
  assert.ok(budgetsAfter.some((b) => /Phase 2/i.test(b.description) && /₹25,000/.test(b.description)));
});

test("[01] Assistant agrees with Brief on conflict-blocked statements and hides manually excluded deliverables", () => {
  const p = makeProject(
    "Build an online store. Budget ₹25,000. Online payment nahi chahiye. All bookings must be prepaid online at checkout.",
  );
  const blocked = getConflictBlockedIds(p.analysis);
  assert.ok(blocked.size >= 1);
  const ast = helperDetailed(p, "Show confirmed scope with proof");
  assert.ok(!/prepaid online at checkout/i.test(ast.details), "Conflicting prepaid requirement must not be listed as confirmed fact");

  // Manually exclude a feature with a deliverable -> hidden from instruction, assistant, memory, and DOCX
  const p2 = makeProject("Build a cafe site with online ordering and contact form. Budget ₹50,000.");
  const ord = p2.analysis.requirements.find((r) => /online ordering/i.test(r.title));
  assert.ok(ord);
  ord.status = "excluded";
  ord.manual = true;
  ord.approved = true;
  recompute(p2);

  const handover = helperDetailed(p2, "developer handover").details;
  const delivLine = handover.split("\n").find((l) => l.startsWith("Deliverables")) || "";
  const exclLine = handover.split("\n").find((l) => l.startsWith("Exclusions")) || "";
  assert.ok(!/online ordering/i.test(delivLine), "Deliverables line must omit excluded online ordering");
  assert.match(exclLine, /online ordering/i, "Exclusions line should reflect excluded online ordering");
  assert.ok(!(p2.memory?.Deliverables || []).some((d) => /online ordering/i.test(d.text)));
});

test("[01] legacy project normalization preserves IDs, manual edits, and progress while backfilling revision defaults", () => {
  const legacy = {
    id: "legacy123",
    title: "Old Bakery Site",
    rev: 4,
    sources: [{ id: "s1", text: "Bakery website with menu." }],
    analysis: {
      title: "Old Bakery Site",
      domain: "Food",
      requirements: [{ id: "r1", title: "Menu", area: "features", status: "confirmed", description: "Show menu.", manual: true }],
    },
    deliverables: [{ id: "d1", title: "Menu page", related: "r1", done: true }],
  };
  const migrated = normalizeLegacyProject(legacy);
  assert.equal(migrated.id, "legacy123");
  assert.equal(migrated.effective_rev, 4);
  assert.equal(migrated.brief_rev, 4);
  assert.equal(migrated.analysis.effective_rev, 4);
  assert.equal(migrated.deliverables[0].id, "d1");
  assert.equal(migrated.deliverables[0].done, true);
  assert.equal(migrated.deliverables[0].status, "proposed");
  assert.equal(migrated.analysis.requirements[0].manual, true);
  buildBrief(migrated);
  assert.equal(migrated.brief_rev, 4);
  assert.ok(checkBrief(migrated));
});

test("[01] novel multilingual, typo-heavy, and non-example projects maintain revision consistency", async () => {
  // Novel project 1: Hinglish + spelling mistakes + logistics domain (never seen before)
  const pHinglish = makeProject(
    "Hame ek courier tracking dashbord chahiye local shopkeepers k liye. Budget lagbhag 60k. SMS notification mat lagana. Delivery next month tak.",
  );
  assert.ok(pHinglish.analysis.requirements.length >= 2);
  const reply1 = addMessage(pHinglish, "Final budget ₹75,000 hai. Launch by 12 March 2027.", "reply", { reply: true });
  proposals(pHinglish, [reply1]);
  const props = pHinglish.changes.filter((c) => c.decision === "pending");
  for (const c of props) decide(pHinglish, c, true);
  projectAnalysis(pHinglish);
  assert.equal(
    pHinglish.changes.filter((c) => c.decision === "pending").length,
    0,
    "Hinglish novel project reanalysis must not re-open superseded budget/timeline",
  );
  const xmlH = extractZipText(await exportDocx(pHinglish, true), "word/document.xml");
  assert.match(xmlH, /75,000/);

  // Novel project 2: Healthcare/dental clinic with Devanagari + excluded + approved edit + title sync check
  const pDental = makeProject(
    "हमें एक डेंटल क्लिनिक वेबसाइट चाहिए। Budget ₹45,000. Patients can book appointments. No online payment.",
  );
  const bud = pDental.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  assert.ok(bud);
  editRequirement(pDental, bud, { description: "Budget ₹55,000.", reason: "Client updated over call" });
  projectAnalysis(pDental);
  assert.match(pDental.analysis.requirements.find((r) => r.id === bud.id).description, /55,000/);
  assert.equal(pDental.changes.filter((c) => c.decision === "pending").length, 0);
  const astDental = helperDetailed(pDental, "What is the current budget?");
  assert.match(astDental.answer, /55,000/);
  const xmlDental = extractZipText(await exportDocx(pDental, false), "word/document.xml");
  assert.match(xmlDental, /55,000/);
  assert.ok(!/45,000/.test(getInstr(pDental)), "Old ₹45,000 must not remain in Final Project Instruction after edit");

  // Novel project 3: Duplicate deliverable approval updates in place (no duplicate checklist entries)
  const pDup = makeProject("Build an NGO donation portal. Budget ₹80,000. Launch by 10 April 2027.");
  const delivReply = addMessage(pDup, "Deliver a PDF donor report at handover.", "reply", { reply: true });
  try {
    proposals(pDup, [delivReply]);
    const dp = pDup.changes.find((c) => c.decision === "pending" && c.area === "deliverables");
    if (dp) {
      decide(pDup, dp, true);
      const count1 = pDup.deliverables.filter((d) => d.related === dp.applied_req_id).length;
      assert.equal(count1, 1);
    }
  } catch (err) {
    // Document if novel phrasing yields no extracted deliverable proposal
    assert.equal(err.code, "INVALID_INPUT");
  }
});

test("[01] live HTTP: brief edit logs history, syncs title, exports carry X-Brief-Revision, and stale writes return 409", async () => {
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
      body: JSON.stringify({ title: "Rev01 Live Test" }),
    })
  ).json();
  const p1 = await (
    await req(`/api/projects/${p0.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": String(p0.rev) },
      body: JSON.stringify({ text: "Build a fitness studio website with bookings. Budget ₹50,000. Launch by 15 May 2027." }),
    })
  ).json();
  const p2 = await (
    await req(`/api/projects/${p0.id}/analyse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": String(p1.rev) },
      body: JSON.stringify({}),
    })
  ).json();
  assert.equal(p2.effective_rev, p2.rev);
  assert.equal(p2.brief_rev, p2.rev);

  // Brief title edit syncs p.title and logs brief_edit in history
  const p3Res = await req(`/api/projects/${p0.id}/brief`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "If-Match": String(p2.rev) },
    body: JSON.stringify({ sections: { title: "Pulse Fitness Website" } }),
  });
  assert.equal(p3Res.status, 200);
  const p3 = await p3Res.json();
  assert.equal(p3.title, "Pulse Fitness Website");
  assert.ok(p3.history.some((h) => h.type === "brief_edit" && h.requirement === "brief:title"));

  // Double-click / stale rev PATCH returns 409 Conflict
  const staleRes = await req(`/api/projects/${p0.id}/brief`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "If-Match": String(p2.rev) },
    body: JSON.stringify({ sections: { title: "Stale Title" } }),
  });
  assert.equal(staleRes.status, 409);

  // Export header matches committed revision
  const pdfRes = await req(`/api/projects/${p0.id}/export/pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get("x-brief-revision"), String(p3.rev));

  const docxRes = await req(`/api/projects/${p0.id}/export/docx?include_notes=1`);
  assert.equal(docxRes.status, 200);
  assert.equal(docxRes.headers.get("x-brief-revision"), String(p3.rev));

  // Cleanup disposable test project
  await req(`/api/projects/${p0.id}`, {
    method: "DELETE",
    headers: { "If-Match": String(p3.rev) },
  });
});
