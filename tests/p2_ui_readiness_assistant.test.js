import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { computeReadiness } from "../lib/analysis.js";
import { createProject } from "../lib/store.js";
import {
  addMessage,
  decide,
  editRequirement,
  getAssistantSuggestions,
  helperDetailed,
  projectAnalysis,
  recompute,
  submitQuestionAnswer,
  undoHistoryEntry,
  updateQuestionStatus,
} from "../lib/workflow.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

function makeClient() {
  let cookie = "";
  let csrf = "";
  return async function req(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    if (csrf && !headers["X-CSRF-Token"]) headers["X-CSRF-Token"] = csrf;
    if (opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(`${BASE_URL}${path}`, { ...opts, headers });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const token = res.headers.get("x-csrf-token");
    if (token) csrf = token;
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, data };
  };
}

function loadViewsSandbox(project) {
  const viewsCode = fs.readFileSync("frontend/static/js/views.js", "utf8");
  const sandbox = {
    p: project,
    tab: "brief",
    briefPane: "proposal",
    filter: "confirmed",
    allEvidence: [],
    drafts: {},
    edits: {},
    listMode: false,
    focusedNodeId: "",
    openQuestionEditorId: "",
    questionErrors: {},
    hiddenReviewProposals: new Set(),
    statusInfo: { speech: false, vision: false, max_mb: 15 },
    assetsHref: "/assets/",
    recorder: null,
    live: () => false,
    esc: (s) =>
      String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    icon: (name) => `<i data-lucide="${name}"></i>`,
    $: () => ({ innerHTML: "" }),
    window: {},
    console,
  };
  vm.runInNewContext(viewsCode, sandbox);
  return sandbox;
}

test("[15] Duplicate UI reduced: single Check brief button, single Full overview, and compact non-repetitive requirement cards", () => {
  const p = createProject("u15");
  addMessage(
    p,
    "Build a dental clinic website with appointment booking. No online payments. Budget ₹45,000. Launch by 15 February 2027.",
  );
  projectAnalysis(p);
  p.analysis.requirements.push({
    id: "dup_req",
    title: "Appointment booking",
    description: "Appointment booking",
    area: "features",
    status: "confirmed",
    evidence: [{ source: p.sources[0].id, quote: "Appointment booking", line: 1, paragraph: 1 }],
    reason: "Appointment booking",
    impact: "Appointment booking",
    priority: "medium",
    normalized: "Appointment booking",
    rev: 1,
  });
  recompute(p);

  const sb = loadViewsSandbox(p);
  const briefHtml = sb.briefView(false, null);
  const checkBriefCount = (briefHtml.match(/data-act="check-brief"/g) || []).length;
  assert.equal(checkBriefCount, 1, `Expected single Check brief button, found ${checkBriefCount}`);

  sb.focusedNodeId = p.analysis.requirements[0].id;
  const graphHtml = sb.graphView();
  const focusClearCount = (graphHtml.match(/data-act="focus-clear"/g) || []).length;
  assert.equal(focusClearCount, 1, `Expected single Full overview / focus-clear button, found ${focusClearCount}`);

  const dupCard = sb.requirement(p.analysis.requirements.find((r) => r.id === "dup_req"), true);
  assert.ok(dupCard.includes('data-act="source"'), "Compact card must keep evidence shortcut");
  assert.ok(dupCard.includes('data-act="edit-req"'), "Compact card must keep edit action");
  assert.ok(dupCard.includes('data-act="impact"'), "Compact card must keep impact action");
  assert.ok(dupCard.includes('<details class="req-details">'), "Full evidence/details must remain accessible inside expandable drawer");
  const summarySection = dupCard.split("<details")[0];
  const titleHits = (summarySection.match(/Appointment booking/g) || []).length;
  assert.equal(titleHits, 1, `Collapsed requirement card repeated identical text ${titleHits} times`);

  // Modal view (actions=false) keeps details open by default
  const modalCard = sb.requirement(p.analysis.requirements.find((r) => r.id === "dup_req"), false);
  assert.ok(modalCard.includes('<details class="req-details" open>'));
});

test("[15] Conflict card does not repeat conflictKindLabel in both badge and metadata tags", () => {
  const p = createProject("u15b");
  addMessage(p, "Allow online payments for all orders.");
  addMessage(p, "No online payments at all.");
  projectAnalysis(p);
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict, "Expected a conflict requirement");
  const sb = loadViewsSandbox(p);
  const card = sb.requirement(conflict, true);
  const kindLabel = sb.conflictKindLabel(conflict);
  const occurrences = (card.match(new RegExp(kindLabel, "g")) || []).length;
  assert.equal(occurrences, 1, `Expected conflict kind label once, found ${occurrences}`);
});

test("[16] Readiness avoids double-counting, excludes pending non-conflict proposals from conflict cap, guards unsupported confirmations, and links next_action", () => {
  const p = createProject("u16");
  p.sources.push({ id: "s1", kind: "message", text: "Build a tuition portal for local students. Budget ₹60,000.", at: new Date().toISOString() });
  p.analysis = {
    title: "Tuition portal",
    domain: "Education",
    requirements: [
      { id: "r1", title: "Audience", description: "Local students", area: "audience", status: "confirmed", evidence: [{ source: "s1", quote: "local students" }], priority: "high" },
      { id: "r2", title: "Budget", description: "₹60,000", area: "budget", status: "confirmed", evidence: [{ source: "s1", quote: "₹60,000" }], priority: "high" },
      { id: "r3", title: "Timeline", description: "Deadline missing", area: "timeline", status: "missing", evidence: [], question: "What is the launch date?", priority: "high" },
      // Unsupported confirmation: no evidence, not manual_confirmed, not approved
      { id: "r4", title: "Ghost claim", description: "Auto-guessed feature", area: "technical", status: "confirmed", evidence: [], priority: "low" },
    ],
    relationships: [],
    perspectives: [],
  };
  // Pending non-conflict proposal answering timeline
  p.changes = [
    { id: "c1", related: "r3", title: "Timeline", area: "timeline", description: "Launch in May 2027", status: "confirmed", reason: "Proposed update from client reply.", decision: "pending" },
  ];
  p.questions = [
    { id: "q1", related: "r3", text: "What is the launch date?", status: "open", priority: "high" },
  ];
  p.deliverables = [];

  const rd = computeReadiness(p);
  assert.equal(rd.blocked, false, "Non-conflict pending proposal must NOT trigger blocking conflict cap");
  assert.equal(rd.active_conflicts, 0);
  assert.equal(rd.pending_proposals, 1);
  assert.equal(rd.area_map.technical, "unclear", "Unsupported confirmed claim must NOT create false completeness");
  assert.equal(rd.area_map.timeline, "missing", "Pending proposal must NOT inflate readiness before approval");
  assert.ok(!("responsibilities" in rd.area_map), "Irrelevant categories must be excluded");
  assert.ok(rd.next_action && rd.next_action.tab === "clarify", "Next action should point to reviewing pending proposal");

  // Area deductions must reconcile with (100 - raw_score) without exceeding it
  const areaDedSum = rd.deductions
    .filter((d) => /areas \(/i.test(d.label))
    .reduce((acc, d) => acc + Math.abs(d.points), 0);
  assert.equal(areaDedSum, 100 - rd.raw_score, "Area deductions must reconcile exactly with (100 - raw_score)");

  // Manual closure keeps requirement missing and does NOT inflate readiness
  const beforeScore = rd.score;
  updateQuestionStatus(p, p.questions[0], { status: "answered", confirm_manual: true, reason: "Will discuss later" });
  const rdAfterClose = computeReadiness(p);
  assert.equal(rdAfterClose.score, beforeScore, "Manual closure must NOT inflate readiness");
  assert.equal(rdAfterClose.manually_closed_open, 1);

  // Add active conflict -> must cap readiness at 79 and explain why
  p.analysis.requirements.push({
    id: "r_conf",
    title: "Payment conflict",
    description: "Online payment conflict",
    area: "features",
    status: "conflicting",
    evidence: [],
    incompatibility: "Prepaid vs excluded payment",
    priority: "high",
  });
  const rdBlocked = computeReadiness(p);
  assert.equal(rdBlocked.blocked, true);
  assert.ok(rdBlocked.score <= 79);
  assert.ok(rdBlocked.cap_reason.includes("79%"));
  assert.equal(rdBlocked.blockers.length, 1);
  assert.equal(rdBlocked.next_action.req_id, "r_conf");
});

test("[17] Assistant answers budget, deadline, exclusions, readiness, proposals vs approved, handover, follow-ups, and Hinglish/Hindi mutation guards accurately", () => {
  const p = createProject("u17");
  addMessage(
    p,
    "Build a bakery website for local families in Pune. Budget is ₹55,000. Launch by 10 March 2027. No user login needed. No online payments.",
  );
  projectAnalysis(p);
  recompute(p);

  // Deadline must NOT be hijacked into Dependencies
  const dlRes = helperDetailed(p, "What is the deadline?");
  assert.match(dlRes.answer, /timeline|10 March 2027/i);
  assert.doesNotMatch(dlRes.answer, /tracked connection/i);

  // Budget
  const budRes = helperDetailed(p, "What is the budget?");
  assert.match(budRes.answer, /55,000/);
  assert.ok(budRes.references.length > 0, "Budget answer should link source evidence");

  // Exclusions
  const exRes = helperDetailed(p, "What is excluded from scope?");
  assert.match(exRes.answer, /exclusion/i);
  assert.match(exRes.details, /login|payment/i);

  // Readiness
  const rdRes = helperDetailed(p, "What is the readiness score?");
  assert.match(rdRes.answer, /\d+%/);

  // Developer handover
  const hoRes = helperDetailed(p, "Give me a developer handover summary");
  assert.match(hoRes.answer, /Developer handover/);
  assert.match(hoRes.details, /Exclusions/);

  // Insufficient evidence for unknown topic (no fabrication)
  const audUnknown = helperDetailed(p, "What are the pending proposals?");
  assert.match(audUnknown.answer, /No pending proposals/i);

  // Pending proposal must stay distinct from approved commitments
  const openQ = p.questions.find((q) => q.status === "open");
  if (openQ) {
    submitQuestionAnswer(p, openQ, "Use React and deploy on Vercel");
    const pendRes = helperDetailed(p, "Show pending proposals");
    assert.match(pendRes.answer, /pending proposal|NOT part of the approved scope/i);
  }

  // Edit budget, then ask follow-up using live revision (not stale text)
  const budReq = p.analysis.requirements.find((r) => r.area === "budget");
  assert.ok(budReq);
  const budAnswer1 = helperDetailed(p, "What is the budget?");
  p.assistant.push({ text: "What is the budget?", ...budAnswer1 });
  const editHist = editRequirement(p, budReq, { description: "Budget is ₹72,000.", reason: "Client increased budget" });
  p.rev = 2;
  const followUp = helperDetailed(p, "What is the current status and proof for that?");
  assert.match(followUp.details, /72,000/, "Follow-up must reflect live edited budget");
  assert.match(followUp.details, /Re-checked live project revision v2/);

  // Undo budget edit and verify follow-up reflects restored ₹55,000
  undoHistoryEntry(p, editHist.id);
  p.rev = 3;
  const afterUndo = helperDetailed(p, "What is the budget?");
  assert.match(afterUndo.answer, /55,000/);

  // Change requests (English, Hinglish, Hindi) routed through review without modifying state
  for (const mutPrompt of [
    "Change budget to ₹99,000",
    "budget 99k kar do",
    "लॉगिन हटा दो",
    "Please exclude WhatsApp button",
  ]) {
    const revBefore = p.rev;
    const res = helperDetailed(p, mutPrompt);
    assert.equal(p.rev, revBefore, `Assistant must remain read-only for: ${mutPrompt}`);
    assert.ok(res.proposal_hint, `Mutation request must route to Client clarification: ${mutPrompt}`);
  }

  // Read-only Hinglish/Hindi queries must NOT be blocked as mutation commands
  const hiBud = helperDetailed(p, "budget kitna hai?");
  assert.equal(hiBud.proposal_hint, null);
  assert.match(hiBud.answer, /55,000/);

  const hiEx = helperDetailed(p, "kya nahi chahiye?");
  assert.equal(hiEx.proposal_hint, null);
  assert.match(hiEx.answer, /exclusion/i);

  // Suggestions are non-empty and dynamic
  const suggs = getAssistantSuggestions(p);
  assert.ok(suggs.length >= 3);
});

test("[17] Novel generalized project types (Hindi wedding studio, typo-heavy Hinglish kirana store) work cleanly", () => {
  const kirana = createProject("u_novel_1");
  addMessage(kirana, "Meri kirana shop ke liye website chahiye. Onln paymnt nahi chahiye. Cash on delivery chalega. Dedline 25 April 2027. Boking form optional hai.");
  projectAnalysis(kirana);
  const resBud = helperDetailed(kirana, "What is the budget?");
  assert.match(resBud.answer, /Insufficient|not confirmed/i, "Must never invent a budget");
  const resTl = helperDetailed(kirana, "deadline kab hai?");
  assert.doesNotMatch(resTl.answer, /tracked connection/i);

  const wedding = createProject("u_novel_2");
  addMessage(wedding, "हमें वेडिंग फोटोग्राफी पोर्टफोलियो वेबसाइट चाहिए। बजट ₹40,000 है। ऑनलाइन पेमेंट नहीं चाहिए।");
  projectAnalysis(wedding);
  const hiBudget = helperDetailed(wedding, "बजट क्या है?");
  assert.match(hiBudget.answer, /40,000/);
  const hiExcl = helperDetailed(wedding, "क्या हटाया गया है?");
  assert.match(hiExcl.answer, /exclusion/i);
});

test("[17][18] Live HTTP: Assistant revision tracking, project switch isolation, and accessible/responsive markup & CSS", async () => {
  const req = makeClient();
  const ws = await req("/workspace");
  assert.equal(ws.status, 200);
  assert.ok(ws.data.includes('class="skip-link"'), "Workspace must include skip-to-content link");
  assert.ok(ws.data.includes('id="notice"'), "Workspace must include live announcement region");
  assert.ok(ws.data.includes('aria-label="Project Assistant"'), "Assistant button must have accessible label");
  assert.ok(ws.data.includes('aria-label="Delete project"'), "Delete icon button must have accessible label");
  assert.ok(ws.data.includes('aria-label="Change history"'), "History icon button must have accessible label");

  const baseCss = fs.readFileSync("frontend/static/css/base.css", "utf8");
  assert.ok(baseCss.includes("#notice.visible button"), "Toast Undo/Redo buttons must be clickable");
  const workCss = fs.readFileSync("frontend/static/css/work.css", "utf8");
  assert.ok(workCss.includes("@media (max-width: 440px)"), "Mobile 360-430px rules must exist");
  assert.ok(workCss.includes("@media (pointer: coarse)"), "Touch-friendly target rules must exist");

  // Create two separate projects and verify Assistant isolation & checked_rev persistence
  const pA = (await req("/api/projects", { method: "POST", body: { title: "Project Alpha" } })).data;
  const pB = (await req("/api/projects", { method: "POST", body: { title: "Project Beta" } })).data;
  await req(`/api/projects/${pA.id}/messages`, { method: "POST", body: { text: "Budget is ₹25,000 for Alpha logo design." } });
  await req(`/api/projects/${pA.id}/analyse`, { method: "POST", body: {} });
  await req(`/api/projects/${pB.id}/messages`, { method: "POST", body: { text: "Budget is ₹95,000 for Beta mobile app." } });
  await req(`/api/projects/${pB.id}/analyse`, { method: "POST", body: {} });

  const ansA = (await req(`/api/projects/${pA.id}/assistant`, { method: "POST", body: { text: "What is the budget?", tab: "review" } })).data;
  const ansB = (await req(`/api/projects/${pB.id}/assistant`, { method: "POST", body: { text: "What is the budget?", tab: "review" } })).data;
  const turnA = ansA.assistant[ansA.assistant.length - 1];
  const turnB = ansB.assistant[ansB.assistant.length - 1];
  assert.match(turnA.answer, /25,000/);
  assert.doesNotMatch(turnA.answer, /95,000/);
  assert.match(turnB.answer, /95,000/);
  assert.doesNotMatch(turnB.answer, /25,000/);
  assert.equal(typeof turnA.checked_rev, "number");
  assert.ok(Array.isArray(turnA.topic));
});
