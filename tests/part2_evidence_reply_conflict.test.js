import assert from "node:assert/strict";
import test from "node:test";
import { analyse, computeReadiness } from "../lib/analysis.js";
import { describeEvidenceSupport, getRecordDimensions } from "../lib/evidence.js";
import {
  addMessage,
  decide,
  projectAnalysis,
  proposals,
  redoHistoryEntry,
  resolveConflict,
  submitQuestionAnswer,
  undoHistoryEntry,
} from "../lib/workflow.js";

function makeProject(text, title = "Part 2 Test Project") {
  const p = {
    id: "p_p2_" + Math.random().toString(36).slice(2, 8),
    title,
    rev: 1,
    sources: [],
    history: [],
    changes: [],
    questions: [],
    deliverables: [],
    brief: [],
    dismissed: [],
  };
  addMessage(p, text, "message");
  projectAnalysis(p);
  return p;
}

test("[P2-B] requirement links to exact original source with quote highlight offsets", () => {
  const text = "We need a booking portal for clinic patients.\nOur budget is ₹45,000.\nWe want launch by 15 August 2027.";
  const p = makeProject(text);
  const budget = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  assert.ok(budget, "Expected confirmed budget requirement");
  assert.ok(budget.evidence?.length >= 1, "Expected linked evidence");
  const ev = budget.evidence[0];
  assert.equal(ev.source, p.sources[0].id);
  assert.equal(ev.verification, "exact");
  assert.equal(ev.line, 2);
  const chars = Array.from(text);
  assert.equal(chars.slice(ev.start, ev.end).join(""), ev.quote);
  const sup = describeEvidenceSupport(budget, p.sources);
  assert.equal(sup.level, "verified");
  assert.equal(sup.is_confirmed, true);
  assert.match(sup.supported_part, /₹45,000/);
});

test("[P2-B] partial supporting evidence clearly separates supported quote from inferred or missing wording", () => {
  const p = makeProject("Build a simple restaurant menu website. Budget is ₹30,000.");
  const req = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  assert.ok(req);
  // Simulate an edited description that adds an unsupported number beyond the client quote
  req.description = "Budget is ₹30,000 including ₹5,000 annual hosting.";
  req.manual = true;
  req.edit_support = {
    status: "contextual",
    reason: "Edited text introduces number(s) (5000) not present in the original client quote.",
  };
  const sup = describeEvidenceSupport(req, p.sources);
  assert.equal(sup.level, "partial");
  assert.ok(sup.supported_part.includes("₹30,000"));
  assert.match(sup.missing_or_inferred, /5000|not present|diverg|edited/i);
});

test("[P2-B] unsupported AI inference is never labelled as confirmed", () => {
  const p = makeProject("Build a small portfolio website.");
  const inferred = {
    id: "r_inf_1",
    title: "Dark mode toggle",
    area: "features",
    status: "inferred",
    description: "Users might appreciate a dark mode toggle.",
    evidence: [],
    origin: "inferred",
  };
  p.analysis.requirements.push(inferred);
  const dims = getRecordDimensions(inferred);
  assert.equal(dims.evidence, "none");
  assert.notEqual(dims.decision, "confirmed");
  assert.equal(dims.origin_kind, "ai_suggestion");
  const sup = describeEvidenceSupport(inferred, p.sources);
  assert.equal(sup.is_confirmed, false);
  assert.equal(sup.level, "unsupported");
  assert.match(sup.origin_label, /ai|inference|suggestion/i);
});

test("[P2-C] client reply answering only part of a question keeps question partial and records classification", () => {
  const p = makeProject("Build a coaching institute website.");
  const budgetQ = p.questions.find((q) => {
    const r = p.analysis.requirements.find((x) => x.id === q.related);
    return r && r.area === "budget";
  });
  assert.ok(budgetQ);
  const multiQ = {
    id: "q_part_check",
    related: budgetQ.related,
    text: "What is the budget and launch date?",
    status: "open",
  };
  p.questions.push(multiQ);
  const out = submitQuestionAnswer(p, multiQ, "₹55,000");
  assert.equal(out.kind, "partial");
  assert.equal(multiQ.status, "partial");
  assert.equal(out.reply_classification, "partially_answers");
});

test("[P2-C] multi-decision reply separates flexible timeline from fixed budget instead of approving both", () => {
  const p = makeProject("Build a yoga studio website. Budget is ₹50,000. Launch by 10 May 2027.");
  const reply = addMessage(
    p,
    "The delivery date is flexible, but the budget remains fixed at ₹50,000.",
    "client reply",
    { reply: true },
  );
  const created = proposals(p, [reply]);
  assert.ok(created.length >= 2, "Expected separate proposals for timeline and budget decisions");
  const timelineProp = created.find((c) => c.area === "timeline");
  const budgetProp = created.find((c) => c.area === "budget");
  assert.ok(timelineProp, "Expected timeline proposal");
  assert.ok(budgetProp, "Expected budget proposal");
  assert.notEqual(timelineProp.status, "confirmed", "Flexible delivery date must not be auto-confirmed as a fixed deadline");
});

test("[P2-C] client reply introducing a new requirement does not overwrite unrelated linked question", () => {
  const p = makeProject("Build a bakery brochure website.");
  const budgetQ = p.questions.find((q) => {
    const r = p.analysis.requirements.find((x) => x.id === q.related);
    return r && r.area === "budget";
  });
  assert.ok(budgetQ);
  const budgetBefore = structuredClone(p.analysis.requirements.find((r) => r.id === budgetQ.related));

  const reply = addMessage(p, "We also need a WhatsApp integration button.", "client reply", {
    reply: true,
    question: budgetQ.id,
  });
  const created = proposals(p, [reply]);
  assert.ok(created.length >= 1);
  const waProp = created.find((c) => /whatsapp/i.test(c.title) || /whatsapp/i.test(c.description));
  assert.ok(waProp, "Expected proposal for WhatsApp integration");
  assert.notEqual(waProp.related, budgetQ.related, "Unrelated new feature must NOT overwrite the budget requirement");
  assert.equal(waProp.reply_classification, "new_requirement");

  // Even after accepting the new feature proposal, the budget requirement remains missing/open
  decide(p, waProp, true);
  const budgetAfter = p.analysis.requirements.find((r) => r.id === budgetQ.related);
  assert.equal(budgetAfter.status, budgetBefore.status);
  assert.notEqual(budgetQ.status, "answered");
});

test("[P2-C] client reply contradicting an approved decision flags conflict and caps readiness", () => {
  const p = makeProject("Build a dental clinic website. Budget is ₹40,000. Launch in 4 weeks.");
  const budgetReq = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  assert.ok(budgetReq);
  // Simulate previously approved decision
  budgetReq.approved = true;
  budgetReq.manual = true;

  const reply = addMessage(p, "Actually the budget is ₹75,000 now.", "client reply", { reply: true });
  const created = proposals(p, [reply]);
  const prop = created.find((c) => c.area === "budget");
  assert.ok(prop, "Expected budget proposal");
  assert.equal(prop.reply_classification, "contradicts_decision");
  assert.equal(prop.conflict, true);

  const rd = computeReadiness(p);
  assert.equal(rd.blocked, true, "Contradicting proposal against approved decision must block readiness");
  assert.ok(rd.score <= 79, "Readiness must be capped while conflict proposal awaits resolution");
});

test("[P2-C] reply that does not answer the question is classified honestly and leaves question open", () => {
  const p = makeProject("Build a photography studio website.");
  const budgetQ = p.questions.find((q) => {
    const r = p.analysis.requirements.find((x) => x.id === q.related);
    return r && r.area === "budget";
  });
  assert.ok(budgetQ);
  const out = submitQuestionAnswer(p, budgetQ, "Our studio is in Jaipur near MI Road.");
  assert.equal(out.reply_classification, "does_not_answer");
  assert.equal(out.proposal_created, false);
  assert.notEqual(budgetQ.status, "answered");
});

test("[P2-C] rejected proposal does not change committed project and repeated approval fails safely", () => {
  const p = makeProject("Build a law firm website. Budget is ₹60,000.");
  const budgetReq = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  assert.ok(budgetReq);
  const beforeDesc = budgetReq.description;

  const r1 = addMessage(p, "Revised budget is ₹90,000.", "client reply", { reply: true });
  const props1 = proposals(p, [r1]);
  assert.ok(props1.length >= 1);
  decide(p, props1[0], false);
  assert.equal(budgetReq.description, beforeDesc, "Rejected proposal must not alter requirement");
  assert.equal(props1[0].decision, "rejected");

  const r2 = addMessage(p, "Confirmed budget is ₹80,000.", "client reply", { reply: true });
  const props2 = proposals(p, [r2]);
  decide(p, props2[0], true);
  assert.throws(() => decide(p, props2[0], true), /Already reviewed/i);
});

test("[P2-D] detects technology/platform and quantity/capacity conflicts while preserving conflict metadata", () => {
  const techProj = makeProject(
    "We must use WordPress only for this site.\nWe require React and Node.js custom build instead.",
  );
  const techConflict = techProj.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(techConflict, "Expected technology/platform conflict");
  assert.equal(techConflict.conflict_status, "unresolved");
  assert.ok(techConflict.sides?.a && techConflict.sides?.b);
  assert.ok("newer_side" in techConflict);
  assert.equal(typeof techConflict.a_approved, "boolean");

  const qtyProj = makeProject(
    "The website must have 5 pages.\nThe website must have 15 pages.",
  );
  const qtyConflict = qtyProj.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(qtyConflict, "Expected quantity conflict for 5 pages vs 15 pages");
  assert.equal(qtyConflict.conflict_status, "unresolved");
});

test("[P2-D] conflict remains unresolved on ask_client and updates brief cleanly when resolved", () => {
  const p = makeProject(
    "Users must sign in with user login.\nUsers must have guest access without creating an account.",
  );
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict);
  assert.equal(conflict.conflict_status, "unresolved");

  resolveConflict(p, conflict, { action: "ask_client", question: "Should login be mandatory or optional?" });
  assert.equal(conflict.status, "conflicting");
  assert.equal(conflict.conflict_status, "awaiting_clarification");

  resolveConflict(p, conflict, { action: "keep_b", reason: "Guest access only for launch" });
  assert.equal(conflict.conflict_status, "resolved");
  const conflictSec = (p.brief || []).find((s) => s.id === "conflicts");
  assert.ok(!conflictSec || !/Login versus guest access/i.test(conflictSec.text || ""), "Resolved conflict must not remain active in brief");
});

test("[P2-D] undo and redo preserve source evidence and decision history", () => {
  const p = makeProject("Build a catering portal. Budget is ₹50,000.");
  const budgetReq = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  const origSourceId = budgetReq.evidence[0].source;

  const reply = addMessage(p, "Updated budget is ₹65,000.", "client reply", { reply: true });
  const [prop] = proposals(p, [reply]);
  const h = decide(p, prop, true);
  assert.ok(h?.id);

  const undoEntry = undoHistoryEntry(p, h.id);
  const afterUndo = p.analysis.requirements.find((r) => r.id === budgetReq.id);
  assert.equal(afterUndo.evidence[0].source, origSourceId);

  redoHistoryEntry(p, undoEntry.id);
  const afterRedo = p.analysis.requirements.find((r) => r.id === budgetReq.id);
  assert.equal(afterRedo.evidence[0].source, reply.id);
  assert.match(afterRedo.description, /65,000/);
});
