import test from "node:test";
import assert from "node:assert/strict";
import { createProject, normalizeLegacyProject } from "../lib/store.js";
import {
  addMessage,
  decide,
  editRequirement,
  projectAnalysis,
  projectAnalysisHybrid,
  proposals,
  redoHistoryEntry,
  resolveConflict,
  undoHistoryEntry,
} from "../lib/workflow.js";
import { getRecordDimensions } from "../lib/evidence.js";

function makeAnalysed(text) {
  const p = createProject("part1-test", false);
  addMessage(p, text);
  projectAnalysis(p);
  return p;
}

test("[P1-A] redo of an undone conflict resolution reapplies side_snapshots, excluded/superseded siblings, and removes conflict edges", () => {
  const p = makeAnalysed(
    "Build a clinic booking website with online payment. No online payment needed. Budget ₹40,000.",
  );
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict, "Should detect payment conflict");
  const payDeliv = p.deliverables.find((d) => /payment/i.test(d.title));
  assert.ok(payDeliv, "Should have a payment deliverable");

  resolveConflict(p, conflict, {
    action: "custom",
    resolution_text: "Patients pay at the clinic only. No online payment.",
    reason: "Confirmed by clinic owner",
  });
  const resHist = p.history.find((h) => h.type === "conflict_resolution" && h.requirement === conflict.id);
  assert.ok(resHist);
  const createdId = resHist.side_snapshots?.created_id;
  assert.ok(createdId, "Custom resolution should create a resolved requirement");
  assert.equal(p.analysis.requirements.find((r) => r.id === conflict.id)?.status, "rejected");
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);

  // Undo -> conflict reopens, custom requirement removed, payment deliverable restored
  const undoEntry = undoHistoryEntry(p, resHist.id);
  assert.equal(p.analysis.requirements.find((r) => r.id === conflict.id)?.status, "conflicting");
  assert.ok(!p.analysis.requirements.some((r) => r.id === createdId), "Undo must remove created resolution req");
  assert.ok(!p.deliverables.find((d) => d.id === payDeliv.id)?.superseded, "Undo must restore deliverable");

  // Redo -> MUST fully reapply conflict resolution (createdId restored, sides superseded, conflict closed, edges removed, deliverable superseded)
  redoHistoryEntry(p, undoEntry.id);
  assert.equal(
    p.analysis.requirements.find((r) => r.id === conflict.id)?.status,
    "rejected",
    "Redo must close the conflict again",
  );
  assert.ok(
    p.analysis.requirements.some((r) => r.id === createdId),
    "Redo must restore the custom resolution requirement",
  );
  assert.equal(
    p.analysis.requirements.filter((r) => r.status === "conflicting").length,
    0,
    "Redo must leave zero active conflicts",
  );
  assert.equal(
    p.deliverables.find((d) => d.id === payDeliv.id)?.superseded,
    true,
    "Redo must re-supersede the payment deliverable",
  );
});

test("[P1-A] duplicate retry of identical client reply does not create duplicate pending proposals", () => {
  const p = makeAnalysed("Build a salon booking website. Budget ₹25,000. Launch by 10 February 2027.");
  const reply = addMessage(p, "Budget is now ₹35,000.", "client reply", { reply: true });
  const first = proposals(p, [reply]);
  assert.equal(first.length, 1);

  // Simulate repeated click / retry on the exact same reply source
  const second = proposals(p, [reply]);
  assert.equal(second.length, 1, "Retry should return existing pending proposal");
  assert.equal(second[0].id, first[0].id, "Retry must reuse same proposal ID");
  assert.equal(
    p.changes.filter((c) => c.decision === "pending" && c.area === "budget").length,
    1,
    "No duplicate pending budget proposals should exist",
  );
});

test("[P1-A] stale proposal 409 includes structured comparison details for fresh approval", () => {
  const p = makeAnalysed("Build a salon booking website. Budget ₹25,000. Launch by 10 February 2027.");
  const budgetReq = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  const reply = addMessage(p, "Budget is now ₹35,000.", "client reply", { reply: true });
  const [prop] = proposals(p, [reply]);

  // Edit the target requirement after proposal creation so proposal becomes stale
  editRequirement(p, budgetReq, { description: "Budget ₹40,000.", reason: "Newer agreed budget" });

  let caught = null;
  try {
    decide(p, prop, true);
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, "Approving stale proposal must throw");
  assert.equal(caught.status, 409);
  assert.equal(caught.code, "CONFLICT");
  assert.ok(caught.details?.stale === true, "Stale 409 must include details.stale = true");
  assert.equal(caught.details?.proposal_id, prop.id);
  assert.equal(caught.details?.requirement_id, budgetReq.id);
  assert.ok(caught.details?.expected_before, "Stale 409 must include expected_before snapshot");
  assert.ok(caught.details?.current, "Stale 409 must include current committed requirement");
  assert.match(caught.details.current.description, /40,000/);
  assert.match(caught.details.expected_before.description, /25,000/);
});

test("[P1-A] normalizeLegacyProject flags ambiguous legacy exclusions for review without erasing history", () => {
  const legacy = {
    id: "legacy-excl-1",
    title: "Legacy Store",
    rev: 2,
    sources: [{ id: "s1", kind: "message", text: "Either online ordering or phone ordering works." }],
    history: [{ id: "h1", requirement: "r_old", type: "analysis", reason: "Old analysis" }],
    analysis: {
      title: "Legacy Store",
      requirements: [
        {
          id: "r_old",
          title: "Phone ordering",
          area: "features",
          status: "excluded",
          description: "Either online ordering or phone ordering works.",
          evidence: [{ source: "s1", quote: "Either online ordering or phone ordering works." }],
        },
        {
          id: "r_clear",
          title: "User login",
          area: "features",
          status: "excluded",
          description: "No user login.",
          evidence: [{ source: "s1", quote: "No user login." }],
        },
      ],
    },
  };
  const migrated = normalizeLegacyProject(legacy);
  const ambig = migrated.analysis.requirements.find((r) => r.id === "r_old");
  const clear = migrated.analysis.requirements.find((r) => r.id === "r_clear");

  assert.equal(ambig.status, "excluded", "Preserve original legacy status rather than guessing");
  assert.equal(ambig.needs_review, true, "Ambiguous legacy exclusion must request review");
  assert.equal(ambig.legacy_exclusion_review, true);
  assert.ok(ambig.review_reason, "Must explain why review is requested");
  assert.equal(migrated.history.length, 1, "Must preserve legacy history intact");
  assert.equal(clear.legacy_exclusion_review, undefined, "Clear negated exclusion must NOT be flagged");
});

test("[P1-A] getRecordDimensions separates evidence, decision, active state, and origin kind", () => {
  const evOnly = getRecordDimensions({
    id: "r1",
    status: "confirmed",
    evidence: [{ source: "s1", quote: "Budget ₹50,000", verification: "exact" }],
  });
  assert.equal(evOnly.evidence, "verified");
  assert.equal(evOnly.decision, "confirmed");
  assert.equal(evOnly.active, true);
  assert.equal(evOnly.origin_kind, "original_statement");

  const disputedQuote = getRecordDimensions(
    {
      id: "r2",
      status: "conflicting",
      evidence: [{ source: "s1", quote: "Online payment", verification: "exact" }],
    },
    new Set(["r2"]),
  );
  assert.equal(disputedQuote.evidence, "verified", "Verbatim quote can still be verified even when disputed");
  assert.equal(disputedQuote.decision, "disputed");
  assert.equal(disputedQuote.active, false);

  const rejectedAlt = getRecordDimensions({
    id: "r3",
    status: "rejected",
    approved: true,
    manual: true,
    evidence: [{ source: "s1", quote: "Old budget ₹25,000", verification: "exact" }],
  });
  assert.equal(rejectedAlt.evidence, "verified");
  assert.equal(rejectedAlt.decision, "rejected_alternative", "Rejected alternative must stay distinct from client exclusion");
  assert.equal(rejectedAlt.active, false);
  assert.equal(rejectedAlt.origin_kind, "user_decision");

  const excluded = getRecordDimensions({
    id: "r4",
    status: "excluded",
    evidence: [{ source: "s1", quote: "No user login", verification: "exact" }],
  });
  assert.equal(excluded.decision, "excluded");
  assert.equal(excluded.active, true);

  const aiSuggestion = getRecordDimensions({
    id: "r5",
    status: "inferred",
    evidence: [],
  });
  assert.equal(aiSuggestion.evidence, "none");
  assert.equal(aiSuggestion.decision, "proposed");
  assert.equal(aiSuggestion.origin_kind, "ai_suggestion");
});

test("[P1-A] projectAnalysisHybrid ignores late analysis when getLatestRev detects a newer committed revision", async () => {
  const p = makeAnalysed("Build a bakery website. Budget ₹30,000.");
  let committedRev = p.rev;
  const origBudget = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  const beforeDesc = origBudget.description;

  const result = await projectAnalysisHybrid(p, {
    getLatestRev: () => committedRev + 1,
  });
  assert.equal(result.skipped_stale, true, "Must skip applying stale analysis when store rev advanced");
  assert.equal(
    p.analysis.requirements.find((r) => r.id === origBudget.id)?.description,
    beforeDesc,
    "Must not mutate project when stale",
  );
});
