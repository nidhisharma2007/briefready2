import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { computeReadiness } from "../lib/analysis.js";
import { extractDocxBuffer, extractPdfBuffer, extractTxtBuffer } from "../lib/attachments.js";
import { exportDocx, exportPdf } from "../lib/export.js";
import { validateAnalysisShape } from "../lib/gemini.js";
import { buildBrief, buildExportSnapshot, checkBrief, checkRewriteSafety } from "../lib/proposal.js";
import { createProject } from "../lib/store.js";
import {
  addMessage,
  decide,
  helperDetailed,
  preservesQuestionMeaning,
  projectAnalysis,
  reopenAllQuestions,
  simplifyQuestionSafely,
  submitQuestionAnswer,
  undoHistoryEntry,
  updateQuestionStatus,
} from "../lib/workflow.js";

function makeProject(title, messages) {
  const p = createProject("p3_owner", false);
  p.title = title;
  for (const m of messages) addMessage(p, m);
  projectAnalysis(p);
  return p;
}

test("[P3-E1] contact/enquiry website does not imply login/accounts, while ordering website still flags access gap", () => {
  const brochure = makeProject("CA Firm Brochure", [
    "We need a simple 4-page informational website for our accounting firm with a contact form and enquiry email details. Budget is ₹35,000 and timeline is 3 weeks.",
  ]);
  const brochureReqs = brochure.analysis.requirements;
  assert.equal(
    brochureReqs.some((r) => r.id === "gap_access"),
    false,
    "Contact/enquiry brochure website must not add a missing Account access/login gap",
  );
  assert.equal(
    brochure.questions.some((q) => /sign in|login|account access/i.test(q.text)),
    false,
    "Should not ask whether users need to sign in for a simple contact-form website",
  );

  const store = makeProject("Craft Shop", [
    "Build an online store website with product catalogue, shopping cart, and online ordering for handmade soaps.",
  ]);
  assert.equal(
    store.analysis.requirements.some((r) => r.id === "gap_access"),
    true,
    "Online store without stated login/guest choice should still ask about account access",
  );
});

test("[P3-E1] mixed-language long request preserved without truncation; attachments validate cleanly and DOCX never invents page numbers", async () => {
  const filler = "Details about product photography, packaging labels, and supplier handoff notes. ".repeat(35);
  const longText = `Hume ek catering booking website chahiye — बजट ₹1,20,000 है और launch 15 May 2027 tak. ${filler}No online payment in phase 1.`;
  const p = makeProject("Catering Intake", [longText]);
  const src = p.sources.find((s) => s.kind === "message");
  assert.equal(src.text, longText, "Original mixed-language long request must be preserved verbatim");
  assert.ok(p.analysis.requirements.some((r) => r.area === "budget" && /1,20,000/.test(r.description)));
  assert.ok(p.analysis.requirements.some((r) => r.status === "excluded"));

  assert.throws(() => extractTxtBuffer(Buffer.from("   \n  ")), /empty|no readable text/i);
  assert.throws(() => extractPdfBuffer(Buffer.from("not a pdf")), /not a valid PDF/i);
  assert.throws(() => extractDocxBuffer(Buffer.from("not a docx")), /not a valid DOCX/i);

  const realDocx = await exportDocx(p, false);
  const docxRes = extractDocxBuffer(realDocx);
  assert.equal(docxRes.pages, null, "DOCX extraction must not invent page numbers");
  assert.ok(docxRes.text.length > 0);
});

test("[P3-E2] readiness is reproducible, does not inflate on manual close, caps on conflict, and updates on undo", () => {
  const p = makeProject("Readiness Check", [
    "Build a bakery website with online ordering and online payment.",
    "We do not want online payment at checkout.",
  ]);
  const rd1 = computeReadiness(p);
  assert.equal(rd1.blocked, true);
  assert.ok(rd1.score <= 79, "Active conflict must cap readiness at <= 79");

  const openQ = p.questions.find((q) => q.status === "open" && q.related === "gap_budget");
  if (openQ) {
    const before = computeReadiness(p).score;
    updateQuestionStatus(p, openQ, { status: "answered", confirm_manual: true, reason: "Deferred" });
    const after = computeReadiness(p).score;
    assert.equal(after, before, "Manually closing a question without evidence must never inflate readiness");
  }

  const p2 = makeProject("Undo Readiness", [
    "Build a fitness studio website for local members. Include class schedule and contact form.",
  ]);
  const budgetQ = p2.questions.find((q) => q.related === "gap_budget");
  const scoreBefore = p2.analysis.readiness.score;
  submitQuestionAnswer(p2, budgetQ, "Our budget is ₹50,000");
  const pending = p2.changes.find((c) => c.decision === "pending");
  const hist = decide(p2, pending, true);
  const scoreAfterApprove = p2.analysis.readiness.score;
  assert.ok(scoreAfterApprove > scoreBefore, "Approving missing budget should increase readiness");
  undoHistoryEntry(p2, hist.id);
  assert.equal(p2.analysis.readiness.score, scoreBefore, "Undoing approval must restore exact prior readiness");
});

test("[P3-E4] clarify questions rank blockers/dependencies first, simplify safely preserves constraints, realistic choices, and reopen-all preserves history", () => {
  const p = makeProject("Clarify Rank & Simplify", [
    "Build an online store website with product catalogue, shopping cart, checkout, and online payment. Budget is ₹80,000.",
    "No online payment at checkout.",
  ]);
  const q0 = p.questions[0];
  assert.ok(typeof q0.rank_score === "number", "Questions should carry transparent rank_score");
  assert.ok(Array.isArray(q0.impact_tags) && q0.impact_tags.length > 0, "Questions should expose impact_tags");
  assert.ok(Array.isArray(q0.answer_choices), "Questions should expose answer_choices array");
  const conflictQ = p.questions.find((q) => {
    const req = p.analysis.requirements.find((r) => r.id === q.related);
    return req?.status === "conflicting";
  });
  assert.ok(conflictQ, "Expected a conflict question");
  assert.equal(p.questions[0].id, conflictQ.id, "Conflict/delivery-blocking question must rank first");

  // Simplify must preserve numbers, currency, exclusions, alternatives, and conditions
  const complexQ = "Could you please confirm whether Phase 1 should include ₹45,000 fixed scope without SMS alerts, or WordPress vs React only if the client approves?";
  const simplified = simplifyQuestionSafely(complexQ, { title: "Phase 1 scope", area: "scope" }, "simplify");
  assert.equal(preservesQuestionMeaning(complexQ, simplified), true, `Simplified lost meaning: ${simplified}`);
  assert.ok(/45,000/.test(simplified), "Simplified question must keep ₹45,000");
  assert.ok(/without|no|exclude/i.test(simplified), "Simplified question must keep exclusion");
  assert.ok(/\bor\b|\bvs\b/i.test(simplified), "Simplified question must keep alternatives");

  // Reject unsafe rewrite missing numbers/exclusions
  assert.equal(preservesQuestionMeaning(complexQ, "Can you clarify Phase 1 scope?"), false);

  // Reopen all preserves approved decisions and prior responses/history
  const timeQ = p.questions.find((q) => q.related === "gap_timeline");
  submitQuestionAnswer(p, timeQ, "Launch by 30 June 2027");
  const prop = p.changes.find((c) => c.decision === "pending");
  decide(p, prop, true);
  assert.equal(timeQ.status === "answered" || p.questions.find((q) => q.id === timeQ.id)?.status === "answered", true);
  const confirmedTimeline = p.analysis.requirements.find((r) => r.area === "timeline" && r.status === "confirmed");
  assert.ok(confirmedTimeline, "Timeline should be confirmed after accepting proposal");

  const reopenedCount = reopenAllQuestions(p);
  assert.ok(reopenedCount >= 1, "reopenAllQuestions should reopen closed questions");
  const reopenedQ = p.questions.find((q) => q.id === timeQ.id);
  assert.equal(reopenedQ.status, "open");
  assert.ok(Array.isArray(reopenedQ.history) && reopenedQ.history.some((h) => h.event === "reopened"));
  assert.equal(
    p.analysis.requirements.find((r) => r.id === confirmedTimeline.id)?.status,
    "confirmed",
    "Reopening questions must never erase approved decisions",
  );
});

test("[P3-E5] final brief check, rewrite safety lock, draft snapshot, and Devanagari+₹ PDF/DOCX exports", async () => {
  const p = makeProject("हिंदी डिज़ाइन स्टूडियो", [
    "हमें बुटीक के लिए आधुनिक वेबसाइट चाहिए। बजट ₹65,000 है। ऑनलाइन पेमेंट नहीं चाहिए।",
    "Include online payment at checkout for card buyers.",
  ]);
  const chk = checkBrief(p);
  assert.equal(chk.draft, true);
  assert.ok(chk.issues.some((i) => i.kind === "unresolved_conflict"));
  const snap = buildExportSnapshot(p, { includeNotes: true });
  assert.equal(snap.draft, true);
  assert.ok(snap.pending_decisions.length > 0);

  // Rewrite safety blocks dropped amount, exclusion, or date
  assert.equal(checkRewriteSafety("Budget is ₹65,000. No online payment.", "Budget is ₹50,000. No online payment.", "budget").ok, false);
  assert.equal(checkRewriteSafety("Exclude online payment from phase 1.", "Support online payment in phase 1.", "excluded").ok, false);
  assert.equal(checkRewriteSafety("Launch by 20 May 2027.", "Launch next month.", "timeline").ok, false);

  const pdfBuf = await exportPdf(p, true);
  assert.ok(pdfBuf.subarray(0, 5).toString("latin1") === "%PDF-");
  assert.ok(pdfBuf.length > 1000);

  const docxBuf = await exportDocx(p, true);
  assert.ok(docxBuf.readUInt32LE(0) === 0x04034b50);
  assert.ok(docxBuf.length > 1000);
});

test("[P3-F1] Project Assistant stays isolated per project, handles simple-brief explanation, and stays read-only", () => {
  const projA = makeProject("Alpha Clinic", [
    "Build a dental clinic website in Jaipur. Budget is ₹42,000.",
  ]);
  const projB = makeProject("Beta Bakery", [
    "Build a bakery website in Kochi. Budget is ₹1,15,000.",
  ]);
  const ansA = helperDetailed(projA, "What is the budget?");
  assert.ok(/42,000/.test(ansA.answer) || /42,000/.test(ansA.details));
  assert.ok(!/1,15,000|Kochi|Bakery/i.test(ansA.answer + ansA.details), "Assistant must not leak another project");

  const simple = helperDetailed(projA, "Create a simpler explanation of the current brief.");
  assert.ok(simple.answer.length > 15);
  assert.match(simple.details, /Confirmed|Exclusions|Open|Draft/i);

  const mut = helperDetailed(projB, "Change budget to ₹90,000");
  assert.match(mut.answer, /read-only/i);
  assert.ok(mut.proposal_hint);
  assert.ok(projB.analysis.requirements.some((r) => /1,15,000/.test(r.description)));
});

test("[P3-F2] validateAnalysisShape strips fabricated source IDs and enforces valid statuses", () => {
  const validated = validateAnalysisShape(
    {
      title: "Test Validation",
      domain: "Education",
      requirements: [
        {
          id: "r1",
          title: "Course page",
          description: "List workshops",
          area: "scope",
          status: "confirmed",
          evidence: [
            { source: "src_real", quote: "list workshops" },
            { source: "src_fabricated_999", quote: "fake quote" },
          ],
          reason: "Stated by client",
          impact: "High",
          question: "",
          priority: "high",
        },
        {
          id: "r2",
          title: "Unknown status item",
          description: "Something",
          area: "invalid_area_xyz",
          status: "invented_status",
          evidence: [],
          reason: "",
          impact: "",
          question: "",
          priority: "invalid_pri",
        },
      ],
      relationships: [
        { source: "r1", target: "r_nonexistent", type: "dependency", reason: "bad", evidence: [] },
      ],
      perspectives: [],
      deliverables: [],
    },
    new Set(["src_real"]),
  );
  assert.ok(validated);
  assert.deepEqual(validated.requirements[0].evidence.map((e) => e.source), ["src_real"]);
  assert.equal(validated.requirements[1].status, "inferred");
  assert.equal(validated.requirements[1].area, "scope");
  assert.equal(validated.requirements[1].priority, "medium");
  assert.equal(validated.relationships.length, 0);
});

test("[P3-H] generalisation across unseen non-software domains (marketing, education event, research, Hinglish interior design)", () => {
  const cases = [
    {
      title: "Diwali Marketing Campaign",
      msg: "Plan an Instagram campaign and brochure design for our spice brand launch targeting young families in Indore. Budget is ₹28,000 by 10 October 2027.",
    },
    {
      title: "School Science Fair",
      msg: "Organize an annual science exhibition for 300 students and parents with judging rubrics, printed certificates, and volunteer responsibilities. No online registration.",
    },
    {
      title: "Community Health Survey",
      msg: "Conduct a qualitative research study interviewing 40 senior citizens in Mysuru to evaluate clinic waiting times. Deliver a summary PDF report.",
    },
    {
      title: "Hinglish Cafe Interiors",
      msg: "Humare naye cafe ka interior design aur signage banwana hai. Audience college students hain. Budget 2.5 lakh hai, AC renovation nahi chahiye.",
    },
  ];
  for (const c of cases) {
    const p = makeProject(c.title, [c.msg]);
    assert.ok(p.analysis.requirements.length >= 3, `Expected structured requirements for ${c.title}`);
    assert.ok(p.analysis.perspectives.length >= 1, `Expected relevant perspectives for ${c.title}`);
    buildBrief(p);
    const snap = buildExportSnapshot(p);
    assert.ok(snap.sections.length >= 2, `Expected usable brief sections for ${c.title}`);
    // Ensure prompt-injection/demo strings never leak
    assert.ok(!/Luna Studio/i.test(snap.full_proposal_text));
  }
});

test("[P3-E3/E4/F4] frontend views count unique conflicts, offer Reopen all, validate uploads per file, and include accessibility hooks", () => {
  const viewsJs = fs.readFileSync("frontend/static/js/views.js", "utf8");
  const workJs = fs.readFileSync("frontend/static/js/work.js", "utf8");
  const serverJs = fs.readFileSync("server.js", "utf8");
  const workCss = fs.readFileSync("frontend/static/css/work.css", "utf8");

  assert.match(viewsJs, /const conflictCount\s*=\s*conflictReqs\.length/, "Relationships tab must count unique conflicts, not edges");
  assert.match(viewsJs, /reopen-all/, "Clarify tab must expose Reopen all action");
  assert.match(viewsJs, /impact_tags/, "Clarify tab should render ranking impact tags");
  assert.match(viewsJs, /answer_choices/, "Clarify tab should render realistic answer choices");
  assert.match(workJs, /reopen-all/, "work.js must handle reopen-all");
  assert.match(workJs, /max_mb/, "work.js upload must validate against server max_mb");
  assert.match(serverJs, /test_ok/, "test-connection endpoint should report actual probe result");
  assert.match(serverJs, /reopen-all/, "server must expose reopen-all endpoint");
  assert.match(workCss, /prefers-reduced-motion|overflow-x/i, "CSS should include reduced-motion / overflow protection");
});
