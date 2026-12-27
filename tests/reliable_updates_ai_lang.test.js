import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyError,
  getModel,
  redactSecrets,
  validateChangesShape,
  withBoundedRetry,
} from "../lib/gemini.js";
import { compose, fixArticles } from "../lib/instruction.js";
import { checkRewriteSafety } from "../lib/proposal.js";
import { createProject } from "../lib/store.js";
import {
  addMessage,
  applyBriefSectionEdit,
  decide,
  editRequirement,
  projectAnalysis,
  recordDeliverableHistory,
  redoHistoryEntry,
  resolveConflict,
  submitQuestionAnswer,
  undoHistoryEntry,
  updateQuestionStatus,
} from "../lib/workflow.js";

function makeProject(text) {
  const p = createProject("reliable-updates-test", false);
  if (text) {
    addMessage(p, text);
    projectAnalysis(p);
  }
  return p;
}

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function createHttpSession() {
  const pageRes = await fetch(`${BASE_URL}/workspace`);
  const setCookies = pageRes.headers.getSetCookie?.() || [];
  const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
  const html = await pageRes.text();
  const csrfMatch = html.match(/name="csrf-token"\s+content="([^"]+)"/i) || html.match(/data-csrf="([^"]+)"/i);
  const csrf = csrfMatch ? csrfMatch[1] : "";
  return {
    async request(path, opts = {}) {
      const headers = {
        ...(opts.body ? { "content-type": "application/json" } : {}),
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
        ...(csrf ? { "x-csrf-token": csrf } : {}),
        ...(opts.headers || {}),
      };
      const res = await fetch(`${BASE_URL}${path}`, { ...opts, headers });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      return { res, data, text };
    },
  };
}

// ---------- [08] Immediate, independent undo & safe redo ----------

test("[08] Independent undo reverts accepted reply proposal, preserves unrelated later edits, keeps evidence, marks proposal undone, and supports safe redo", () => {
  const p = makeProject("Build an event venue booking website with gallery and inquiry form.");
  const budgetReq = p.analysis.requirements.find((r) => r.area === "budget");
  const timelineReq = p.analysis.requirements.find((r) => r.area === "timeline");
  const budgetQ = p.questions.find((q) => q.related === budgetReq?.id);
  assert.ok(budgetReq && timelineReq && budgetQ, "Expected budget req, timeline req, and budget question");

  const originalBudgetDesc = budgetReq.description;
  const sub = submitQuestionAnswer(p, budgetQ, "Updated budget is ₹35,000");
  assert.equal(sub.proposal_created, true);
  const prop = sub.proposals[0];

  const histEntry = decide(p, prop, true);
  assert.ok(histEntry?.id, "decide() must return the created history entry");
  assert.match(budgetReq.description, /35,000/);
  assert.equal(prop.decision, "approved");

  // Unrelated later edit on timeline requirement
  editRequirement(p, timelineReq, { description: "Launch target: 15 March 2027." });
  const savedTimelineDesc = timelineReq.description;

  const sourcesBeforeUndo = p.sources.length;
  const undoEntry = undoHistoryEntry(p, histEntry.id);
  assert.equal(undoEntry.type, "undo");
  assert.equal(histEntry.undone, true);

  // Target reverted, unrelated edit preserved
  assert.equal(budgetReq.description, originalBudgetDesc);
  assert.equal(timelineReq.description, savedTimelineDesc, "Unrelated later edit must be preserved");

  // Undone proposal MUST NOT still appear as currently applied
  assert.equal(prop.decision, "undone");
  // Evidence preserved
  assert.equal(p.sources.length, sourcesBeforeUndo);
  assert.ok(p.history.some((h) => h.id === histEntry.id));
  assert.ok(p.history.some((h) => h.id === undoEntry.id));

  // Question reopens cleanly without erasing history (re-read live record after recompute)
  const liveBudgetQ = p.questions.find((q) => q.id === budgetQ.id);
  assert.equal(liveBudgetQ.status, "open");
  assert.equal(liveBudgetQ.last_decision, "undone");

  // Safe redo reapplies the proposal and updates decision back to approved
  const redoEntry = redoHistoryEntry(p, undoEntry.id);
  assert.ok(redoEntry?.id);
  const liveBudgetReq = p.analysis.requirements.find((r) => r.id === budgetReq.id);
  assert.match(liveBudgetReq.description, /35,000/);
  assert.equal(p.changes.find((c) => c.id === prop.id).decision, "approved");
  assert.equal(undoEntry.redone, true);
  assert.equal(p.analysis.requirements.find((r) => r.id === timelineReq.id).description, savedTimelineDesc);
});

test("[08] Same-field subsequent edit triggers FIELD_CONFLICT before undoing until confirm_overwrite", () => {
  const p = makeProject("Build a home bakery ordering website. Budget is ₹20,000.");
  const budgetReq = p.analysis.requirements.find((r) => r.area === "budget");
  assert.ok(budgetReq);

  const firstEdit = editRequirement(p, budgetReq, { description: "Budget ₹28,000 total." });
  editRequirement(p, budgetReq, { description: "Budget ₹32,000 total." });

  assert.throws(
    () => undoHistoryEntry(p, firstEdit.id),
    (err) => err.code === "FIELD_CONFLICT" && err.status === 409 && Array.isArray(err.details?.conflicts) && err.details.conflicts.length > 0,
  );
  // Still untouched after rejected undo
  assert.match(budgetReq.description, /32,000/);

  // Explicit confirmation proceeds cleanly
  undoHistoryEntry(p, firstEdit.id, { confirm_overwrite: true });
  assert.doesNotMatch(budgetReq.description, /32,000/);
  assert.equal(firstEdit.undone, true);
});

test("[08] Deliverable add, edit, and remove plus brief edit support undo and redo", () => {
  const p = makeProject("Create a coaching institute portal with batch schedule and student attendance.");
  const added = { id: "d_custom_test", title: "Parent SMS guide", description: "Setup notes for batch alerts.", status: "confirmed", source: "manual" };
  p.deliverables.push(added);
  const addEntry = recordDeliverableHistory(p, null, added, "deliverable_add", "Added Parent SMS guide");

  // Undo add removes deliverable
  const undoAdd = undoHistoryEntry(p, addEntry.id);
  assert.ok(!p.deliverables.some((d) => d.id === "d_custom_test"));

  // Redo add restores deliverable
  redoHistoryEntry(p, undoAdd.id);
  assert.ok(p.deliverables.some((d) => d.id === "d_custom_test"));

  // Remove + undo remove restores it
  const cur = p.deliverables.find((d) => d.id === "d_custom_test");
  p.deliverables = p.deliverables.filter((d) => d.id !== "d_custom_test");
  const remEntry = recordDeliverableHistory(p, cur, null, "deliverable_remove", "Removed Parent SMS guide");
  undoHistoryEntry(p, remEntry.id);
  assert.ok(p.deliverables.some((d) => d.id === "d_custom_test"));

  // Edit brief section + undo + redo
  const sec = p.brief.find((s) => s.id === "overview");
  assert.ok(sec);
  const origText = sec.text;
  const editRes = applyBriefSectionEdit(p, "overview", "Coaching institute portal with attendance tracking and batch schedule.");
  const briefHist = p.history.find((h) => h.type === "brief_edit" && h.requirement === "brief:overview");
  assert.ok(editRes && briefHist);
  const undoBrief = undoHistoryEntry(p, briefHist.id);
  assert.equal(sec.text, origText);
  redoHistoryEntry(p, undoBrief.id);
  assert.match(sec.text, /attendance tracking/i);
});

test("[08] Conflict resolution undo reopens conflict cleanly without losing unrelated edits", () => {
  const p = makeProject("Build a clinic website. All bookings must be prepaid online at checkout.");
  addMessage(p, "Actually exclude online payments completely for now.");
  projectAnalysis(p);
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict, "Expected a detected payment conflict");

  const resolved = resolveConflict(p, conflict, { action: "keep_b" });
  const histEntry = resolved.history_entry || p.history.find((h) => h.type === "conflict_resolution");
  assert.ok(histEntry, "Expected conflict_resolution history entry");
  assert.notEqual(conflict.status, "conflicting");

  const scopeReq = p.analysis.requirements.find((r) => r.area === "audience" || (r.id !== conflict.id && r.area !== "budget"));
  if (scopeReq) {
    editRequirement(p, scopeReq, { description: "Clinic patients in Pune and nearby towns." });
  }
  const savedScopeDesc = scopeReq?.description;

  const undoEntry = undoHistoryEntry(p, histEntry.id);
  assert.equal(undoEntry.decision_status, "conflict_reopened");
  assert.ok(p.analysis.requirements.some((r) => r.status === "conflicting"), "Conflict should reopen after undo");
  if (scopeReq) {
    assert.equal(scopeReq.description, savedScopeDesc, "Unrelated later edit must survive conflict undo");
  }
});

// ---------- [09] Answer history per question ----------

test("[09] Question answer history preserves pending, superseded, rejected, accepted with user edit, undone, and reopened events with readable labels and linked history IDs", () => {
  const p = makeProject("Create a logistics fleet dashboard for dispatchers in Mumbai.");
  const q = p.questions.find((item) => {
    const r = p.analysis.requirements.find((x) => x.id === item.related);
    return r && r.area === "timeline";
  });
  assert.ok(q, "Expected an open timeline question");

  // 1st answer -> pending proposal
  const a1 = submitQuestionAnswer(p, q, "Within 4 weeks");
  assert.equal(a1.proposal_created, true);

  // 2nd answer -> supersedes 1st pending event
  const a2 = submitQuestionAnswer(p, q, "Within 6 weeks");
  assert.equal(a2.proposal_created, true);
  assert.ok(q.history.some((ev) => ev.decision === "superseded"), "Earlier pending answer should be marked superseded");

  // Reject 2nd answer
  decide(p, a2.proposals[0], false);
  assert.ok(q.history.some((ev) => ev.event === "rejected"));

  // 3rd answer -> Edit & accept
  const a3 = submitQuestionAnswer(p, q, "Launch by 28 February 2027");
  const acceptHist = decide(p, a3.proposals[0], true, { description: "Launch target: 28 February 2027 (beta 20 February 2027)." });
  const acceptedEv = q.history.find((ev) => ev.event === "accepted");
  assert.ok(acceptedEv, "Expected accepted event in question history");
  assert.match(acceptedEv.user_edit || "", /beta 20 February 2027/);
  assert.equal(acceptedEv.history_id, acceptHist.id);
  assert.ok(p.history.some((h) => h.id === acceptedEv.history_id), "history_id must point to a real global History entry");

  // Undo acceptance
  const undoEv = undoHistoryEntry(p, acceptHist.id);
  assert.ok(q.history.some((ev) => ev.event === "undone" && ev.history_id === undoEv.id));

  // Manual close + reopen must NOT erase history
  const countBeforeReopen = q.history.length;
  updateQuestionStatus(p, q, { status: "removed", reason: "Owner confirmed offline" });
  updateQuestionStatus(p, q, { status: "open" });
  assert.ok(q.history.length >= countBeforeReopen + 2, "Reopening must append without erasing history");
  assert.ok(q.history.some((ev) => ev.event === "reopened"));

  // Check readable labels on events (no bare internal r_1/m_1/q_1 IDs)
  for (const ev of q.history) {
    assert.ok(ev.at, "Event must have timestamp (at)");
    assert.ok(ev.question_text, "Event must preserve original question text");
    if (ev.linked_req_title) {
      assert.doesNotMatch(ev.linked_req_title, /^r_\d+$/);
    }
    if (ev.source_label) {
      assert.doesNotMatch(ev.source_label, /^[mq]_\d+$/);
    }
  }
});

// ---------- [10] Gemini & Local Rules stability ----------

test("[10] classifyError, withBoundedRetry, validateChangesShape, getModel, and redactSecrets handle faults safely", async () => {
  assert.equal(classifyError(Object.assign(new Error("Quota exceeded"), { status: 429 })).code, "QUOTA");
  assert.equal(classifyError(Object.assign(new Error("Invalid API key"), { status: 401 })).code, "AUTH");
  assert.equal(classifyError(Object.assign(new Error("Model not found"), { status: 404 })).code, "MODEL");
  assert.equal(classifyError(Object.assign(new Error("Service unavailable"), { status: 503 })).code, "TEMPORARY");
  assert.equal(classifyError(new Error("Request timed out after 12s")).code, "TEMPORARY");

  // Retry succeeds on transient error within maxAttempts
  let transientAttempts = 0;
  const ok = await withBoundedRetry(
    async () => {
      transientAttempts++;
      if (transientAttempts === 1) throw Object.assign(new Error("503 busy"), { status: 503 });
      return "recovered";
    },
    { maxAttempts: 2, baseDelayMs: 5 },
  );
  assert.equal(ok, "recovered");
  assert.equal(transientAttempts, 2);

  // Never retries auth or quota errors
  let authAttempts = 0;
  await assert.rejects(
    () =>
      withBoundedRetry(
        async () => {
          authAttempts++;
          throw Object.assign(new Error("401 unauthorized"), { status: 401 });
        },
        { maxAttempts: 3, baseDelayMs: 5 },
      ),
    /401/,
  );
  assert.equal(authAttempts, 1);

  // Deprecated model names fall back safely
  const prevModel = process.env.GEMINI_MODEL;
  try {
    for (const old of ["gemini-1.5-flash", "gemini-2.0-flash", "gemini-pro", "gemini-2.0-pro"]) {
      process.env.GEMINI_MODEL = old;
      assert.equal(getModel(), "gemini-helium", `${old} must fall back to gemini-helium`);
    }
    process.env.GEMINI_MODEL = "gemini-helium";
    assert.equal(getModel(), "gemini-helium");
  } finally {
    if (prevModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = prevModel;
  }

  // Secret redaction
  const prevKey = process.env.GEMINI_API_KEY;
  try {
    process.env.GEMINI_API_KEY = "AIzaSyTestSecretTokenValue123456";
    assert.equal(redactSecrets("leak AIzaSyTestSecretTokenValue123456 here"), true);
    assert.equal(redactSecrets("clean message"), false);

    // Structured output validation rejects malformed entries & secret leaks
    assert.equal(validateChangesShape(null), null);
    assert.equal(validateChangesShape({ changes: "bad" }), null);
    const cleaned = validateChangesShape({
      changes: [
        { title: "Missing quote", description: "Should be dropped", evidence: { source: "m1", quote: "" } },
        { title: "Secret leak", description: "key AIzaSyTestSecretTokenValue123456", evidence: { source: "m1", quote: "ok" } },
        {
          related: "r1",
          title: "Valid budget update",
          area: "budget",
          description: "Budget is ₹40,000.",
          status: "confirmed",
          evidence: { source: "m1", quote: "₹40,000" },
        },
      ],
    });
    assert.equal(cleaned.length, 1);
    assert.equal(cleaned[0].title, "Valid budget update");
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }

  // Local analysis truthfully reports engine_mode: "local"
  const p = makeProject("Build a veterinary clinic website with vaccination reminders.");
  assert.equal(p.analysis.engine_mode, "local");
});

// ---------- [11] Generated language quality without changing facts ----------

test("[11] fixArticles repairs English vowel/consonant sound articles accurately including acronyms and exceptions", () => {
  assert.equal(fixArticles("an User authentication"), "a User authentication");
  assert.equal(fixArticles("a API endpoint"), "an API endpoint");
  assert.equal(fixArticles("a hour delay"), "an hour delay");
  assert.equal(fixArticles("an unique workflow"), "a unique workflow");
  assert.equal(fixArticles("an URL redirect"), "a URL redirect");
  assert.equal(fixArticles("a SMS alert"), "an SMS alert");
  assert.equal(fixArticles("an one-page brochure"), "a one-page brochure");
  assert.equal(fixArticles("an CRM dashboard"), "a CRM dashboard");
  assert.equal(fixArticles("an PDF invoice"), "a PDF invoice");
  assert.equal(fixArticles("an QR code"), "a QR code");
  assert.equal(fixArticles("an UI/UX audit"), "a UI/UX audit");
  assert.equal(fixArticles("an KPI report"), "a KPI report");
  assert.equal(fixArticles("a LMS portal"), "an LMS portal");
  assert.equal(fixArticles("a HR tool"), "an HR tool");
  assert.equal(fixArticles("an LOW budget"), "a LOW budget");
});

test("[11] compose removes audience repetition and groups missing handover deliverables into one fluent sentence", () => {
  const out = compose(
    {
      overview: ["Build a nutrition planning website for Delhi families"],
      audience: ["Design for Delhi families"],
    },
    [{ area: "budget", status: "missing", description: "" }],
    {},
    [
      { title: "Meal plan catalog" },
      { title: "Doctor profile cards" },
      { title: "WhatsApp inquiry flow" },
    ],
  );
  const matches = out.toLowerCase().match(/delhi families/g) || [];
  assert.equal(matches.length, 1, `Expected no repeated audience phrase, got: ${out}`);
  assert.equal((out.match(/Deliverables to hand over include/g) || []).length, 1);
  assert.doesNotMatch(out, /Include .* in the handover\./);
});

test("[11] compose preserves Hindi output framing when input is predominantly Devanagari", () => {
  const out = compose(
    {
      overview: ["यह वेबसाइट जयपुर के स्थानीय बेकरी ग्राहकों के लिए ऑनलाइन कैटलॉग और पूछताछ फॉर्म बनाएगी"],
      scope: ["इसमें केक कैटलॉग, कस्टम ऑर्डर फॉर्म और संपर्क पेज शामिल होगा"],
    },
    [{ area: "budget", status: "missing", description: "" }],
    {},
    [{ title: "केक कैटलॉग पेज" }, { title: "संपर्क फॉर्म" }],
  );
  assert.match(out, /।/, "Hindi output should use Devanagari danda punctuation");
  assert.match(out, /हैंडओवर में|पुष्टि करें/, "Hindi output should frame handover/pending clauses in Hindi");
});

test("[11] checkRewriteSafety blocks changes to figures, dates, exclusions, uncertainty, and responsibility roles", () => {
  assert.equal(
    checkRewriteSafety("Budget is ₹25,000 for Phase 1.", "Budget is ₹28,000 for Phase 1.", "budget").ok,
    false,
  );
  assert.equal(
    checkRewriteSafety("Launch target is 20 January 2027.", "Launch target is 25 January 2027.", "timeline").ok,
    false,
  );
  assert.equal(
    checkRewriteSafety("Exclude online payments from Phase 1.", "Online payments are in Phase 1.", "excluded").ok,
    false,
  );
  assert.equal(
    checkRewriteSafety("Budget is pending confirmation from the client.", "Budget is confirmed by the client.", "budget").ok,
    false,
  );
  assert.equal(
    checkRewriteSafety("Client provides logo; developer builds site.", "Developer builds site.", "responsibilities").ok,
    false,
  );
  assert.equal(
    checkRewriteSafety("Budget is ₹25,000 for Phase 1.", "The Phase 1 budget is ₹25,000.", "budget").ok,
    true,
  );
});

test("[11] Novel generalized inputs across project types, Hindi/Hinglish, and typos stay clean and grammatically sound", () => {
  const novelInputs = [
    "need a dental clinik webstie with an User authentication portal and a API for SMS reminders, budget rs 42000",
    "we want a event venue bookng site for Pune couples. Design for Pune couples. no onlin payment yet",
    "Hame ek home tiffin service ke liye website chahiye, daily menu aur WhatsApp order link, budget shayad 18000",
    "हमें एक योग स्टूडियो के लिए वेबसाइट चाहिए जिसमें क्लास शेड्यूल और ट्रायल बुकिंग फॉर्म हो, बजट अभी तय नहीं है",
  ];
  for (const text of novelInputs) {
    const p = makeProject(text);
    const instr = p.brief?.find((b) => b.id === "instruction")?.text || "";
    assert.ok(instr.length > 20, `Expected non-empty instruction for: ${text}`);
    assert.doesNotMatch(instr, /\ban User\b/i);
    assert.doesNotMatch(instr, /\ba API\b/i);
    assert.doesNotMatch(instr, /\ba SMS\b/i);
    assert.doesNotMatch(instr, /will focus on for\b/i);
    assert.doesNotMatch(instr, /will focus on Hame\b/i);
    assert.doesNotMatch(instr, /for Pune couples\.\s*Design for Pune couples/i);
  }
  const hiProject = makeProject(novelInputs[3]);
  const hiInstr = hiProject.brief?.find((b) => b.id === "instruction")?.text || "";
  assert.match(hiInstr, /।/, `Expected Devanagari punctuation in Hindi instruction, got: ${hiInstr}`);
  assert.doesNotMatch(hiInstr, /Before implementation/i, `Expected Hindi pending clause, got: ${hiInstr}`);
});

// ---------- Live HTTP tests for [08]–[11] ----------

test("Live HTTP: /history/:hid/undo, /redo, FIELD_CONFLICT 409, /brief/rewrite without switchedToLocal, and /settings/models", async () => {
  const api = await createHttpSession();

  // Create project
  const created = await api.request("/api/projects", {
    method: "POST",
    body: JSON.stringify({ title: "Undo HTTP Check", text: "Build a bakery ordering site. Budget is ₹25,000." }),
  });
  assert.equal(created.res.status, 201);
  const pid = created.data.id;
  let rev = created.data.rev;

  // Add initial message and analyse project first (matching workspace flow)
  const msg = await api.request(`/api/projects/${pid}/messages`, {
    method: "POST",
    body: JSON.stringify({ text: "Build a bakery ordering site. Budget is ₹25,000." }),
  });
  assert.equal(msg.res.status, 201);
  const analysed = await api.request(`/api/projects/${pid}/analyse`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(analysed.res.status, 200);
  rev = analysed.data.rev;

  // Add a custom deliverable -> verify last_change returned
  const addDeliv = await api.request(`/api/projects/${pid}/deliverables`, {
    method: "POST",
    headers: { "if-match": String(rev) },
    body: JSON.stringify({ title: "Menu PDF template", description: "Printable menu PDF." }),
  });
  assert.equal(addDeliv.res.status, 200);
  assert.ok(addDeliv.data.last_change?.history_id, "Expected last_change.history_id on deliverable add");
  rev = addDeliv.data.rev;
  const delivHistId = addDeliv.data.last_change.history_id;

  // Undo deliverable add
  const undoDeliv = await api.request(`/api/projects/${pid}/history/${delivHistId}/undo`, {
    method: "POST",
    headers: { "if-match": String(rev) },
    body: JSON.stringify({}),
  });
  assert.equal(undoDeliv.res.status, 200);
  assert.equal(undoDeliv.data.last_change?.redo_available, true);
  assert.ok(!undoDeliv.data.deliverables.some((d) => d.title === "Menu PDF template"));
  rev = undoDeliv.data.rev;
  const undoHistId = undoDeliv.data.last_change.history_id;

  // Redo deliverable add
  const redoDeliv = await api.request(`/api/projects/${pid}/history/${undoHistId}/redo`, {
    method: "POST",
    headers: { "if-match": String(rev) },
    body: JSON.stringify({}),
  });
  assert.equal(redoDeliv.res.status, 200);
  assert.ok(redoDeliv.data.deliverables.some((d) => d.title === "Menu PDF template"));
  rev = redoDeliv.data.rev;

  // Edit requirement twice -> undo first -> expect 409 FIELD_CONFLICT
  const budgetReq = redoDeliv.data.analysis.requirements.find((r) => r.area === "budget");
  assert.ok(budgetReq);
  const edit1 = await api.request(`/api/projects/${pid}/requirements/${budgetReq.id}`, {
    method: "PATCH",
    headers: { "if-match": String(rev) },
    body: JSON.stringify({ description: "Budget ₹31,000 total." }),
  });
  assert.equal(edit1.res.status, 200);
  const edit1HistId = edit1.data.last_change?.history_id;
  assert.ok(edit1HistId);
  rev = edit1.data.rev;

  const edit2 = await api.request(`/api/projects/${pid}/requirements/${budgetReq.id}`, {
    method: "PATCH",
    headers: { "if-match": String(rev) },
    body: JSON.stringify({ description: "Budget ₹35,000 total." }),
  });
  assert.equal(edit2.res.status, 200);
  rev = edit2.data.rev;

  const conflictUndo = await api.request(`/api/projects/${pid}/history/${edit1HistId}/undo`, {
    method: "POST",
    headers: { "if-match": String(rev) },
    body: JSON.stringify({}),
  });
  assert.equal(conflictUndo.res.status, 409);
  assert.equal(conflictUndo.data.error?.code, "FIELD_CONFLICT");

  // Confirm overwrite -> succeeds
  const forcedUndo = await api.request(`/api/projects/${pid}/history/${edit1HistId}/undo`, {
    method: "POST",
    headers: { "if-match": String(rev) },
    body: JSON.stringify({ confirm_overwrite: true }),
  });
  assert.equal(forcedUndo.res.status, 200);

  // Brief rewrite when live AI unavailable (or returns safely): never emits switchedToLocal
  const rewrite = await api.request(`/api/projects/${pid}/brief/rewrite`, {
    method: "POST",
    body: JSON.stringify({ id: "overview" }),
  });
  assert.equal(rewrite.res.status, 200);
  assert.equal("switchedToLocal" in rewrite.data, false, "switchedToLocal must be removed from rewrite response");
  assert.ok(typeof rewrite.data.text === "string" && rewrite.data.text.length > 0);

  // Settings models endpoint keeps accurate config/availability info
  const models = await api.request("/api/settings/models");
  assert.equal(models.res.status, 200);
  assert.ok(Array.isArray(models.data.configured));
  assert.equal(typeof models.data.selected, "string");
  assert.ok(models.data.mode === "local" || models.data.mode === "gemini");
});
