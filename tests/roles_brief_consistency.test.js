import test from "node:test";
import assert from "node:assert/strict";
import { buildRolePerspectives, computeReadiness, guides } from "../lib/analysis.js";
import { compose, directive, formatDeliverablePhrase } from "../lib/instruction.js";
import { buildBrief, checkBrief } from "../lib/proposal.js";
import { createProject } from "../lib/store.js";
import {
  addMessage,
  projectAnalysis,
  recompute,
  resolveConflict,
} from "../lib/workflow.js";

test("Adaptive role intelligence produces project-specific, deduplicated perspectives and updates after conflict resolution", () => {
  const p = createProject("owner_roles", "Travel website");
  addMessage(
    p,
    "Build a 5-page travel website for Delhi families. Include a WhatsApp enquiry button. Budget ₹25,000. Launch by 15 January 2027. Online payment nahi chahiye. All bookings must be prepaid online at checkout. Design modern rakho. हम फोटो देंगे।",
  );
  projectAnalysis(p);

  const persp = p.analysis.perspectives || [];
  assert.ok(persp.length >= 4, "Should produce at least 4 relevant role perspectives");
  // Every perspective must carry concrete project framing (not generic "for website." only)
  for (const role of persp) {
    assert.ok(role.why.includes("travel website"), `Expected project label in why: ${role.why}`);
    assert.ok(role.finding && role.finding.length > 15, `Expected substantive finding for ${role.name}`);
    assert.ok(Array.isArray(role.related) && role.related.length >= 1, `Expected linked req IDs for ${role.name}`);
  }
  // Perspectives should mostly highlight distinct focus findings rather than copying one text everywhere
  const uniqueFindings = new Set(persp.map((x) => x.finding));
  assert.ok(uniqueFindings.size >= Math.min(4, persp.length), "Expected distinct findings across roles");
  // Active conflict must appear in at least one relevant role's finding
  assert.ok(
    persp.some((x) => /active conflict/i.test(x.finding)),
    "Expected at least one role perspective to flag the active payment conflict",
  );

  // Resolve the payment conflict to exclude online payment
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict, "Expected an active payment conflict");
  resolveConflict(p, conflict, { action: "keep_a" });

  const after = p.analysis.perspectives || [];
  assert.ok(
    after.every((x) => !/active conflict on online payment/i.test(x.finding)),
    `Stale conflict wording lingered in perspectives: ${after.map((x) => x.finding).join(" | ")}`,
  );
  // Ensure no perspective links to a rejected requirement
  const reqMap = new Map(p.analysis.requirements.map((r) => [r.id, r]));
  for (const role of after) {
    for (const rid of role.related) {
      const req = reqMap.get(rid);
      assert.ok(req && req.status !== "rejected", `Perspective ${role.name} linked to dead req ${rid}`);
    }
  }
});

test("Adaptive role intelligence ranks domain specialists for healthcare projects", () => {
  const text = "Build a clinic website for patients to book doctor appointments and manage sensitive patient records securely.";
  const reqs = [
    { id: "r1", area: "scope", title: "Clinic appointment portal", description: text, status: "confirmed" },
    { id: "r2", area: "constraints", title: "Patient data privacy", description: "Sensitive patient records must stay private.", status: "unclear", question: "Who may access patient records?" },
    { id: "r3", area: "budget", title: "Budget", description: "₹50,000", status: "confirmed" },
  ];
  const roles = guides(text);
  const persp = buildRolePerspectives(reqs, roles, text, "Healthcare, Website");
  const names = persp.map((x) => x.name);
  assert.ok(names.includes("Healthcare Specialist"), `Expected Healthcare Specialist in ${names.join(", ")}`);
  assert.ok(names.includes("Privacy Specialist"), `Expected Privacy Specialist in ${names.join(", ")}`);
});

test("Final brief generation polishes deliverable wording, articles, exclusions, and budget+timeline prose", () => {
  assert.equal(formatDeliverablePhrase("User Authentication"), "user authentication");
  assert.equal(formatDeliverablePhrase("API & WhatsApp Setup"), "API & WhatsApp setup");
  assert.equal(formatDeliverablePhrase("SEO Report"), "SEO report");

  assert.equal(directive("excluded", "Online payment nahi chahiye"), "Online payment");
  assert.equal(directive("timeline", "Our target delivery timeframe is by 20 January 2027"), "Target delivery by 20 January 2027");
  assert.ok(!directive("timeline", "Our target delivery timeframe is in by 20 January 2027").includes("in by"));

  const lines = {
    overview: ["We need an online store for Delhi families."],
    audience: ["This project is intended for Delhi families."],
    features: ["Users should be able to browse the product catalogue."],
    excluded: ["We have excluded online payment from the scope.", "Do not include SMS alerts."],
    budget: ["Our budget is ₹35,000."],
    timeline: ["We aim to launch by 20 January 2027."],
  };
  const facts = {
    b1: { id: "b1", area: "budget", status: "confirmed" },
    t1: { id: "t1", area: "timeline", status: "confirmed" },
  };
  const instr = compose(lines, [], facts, [
    { title: "User authentication" },
    { title: "API Integration" },
  ]);

  assert.ok(!/\.{2,}/.test(instr), `Unexpected double periods in: ${instr}`);
  assert.ok(!/\ban User\b/i.test(instr), `Unexpected 'an User' article in: ${instr}`);
  assert.ok(!/\ba online\b/i.test(instr), `Unexpected 'a online' article in: ${instr}`);
  assert.ok(instr.includes("Exclude online payment and SMS alerts from the scope."), `Expected consolidated exclusions in: ${instr}`);
  assert.ok(instr.includes("Work within a budget of ₹35,000 and aim to launch by 20 January 2027."), `Expected merged budget+timeline sentence in: ${instr}`);
  assert.ok(instr.includes("Deliverables to hand over include user authentication and API integration."), `Expected polished deliverable phrasing in: ${instr}`);
  // Audience should not be repeated verbatim right after the overview already mentions Delhi families
  assert.equal((instr.match(/delhi families/gi) || []).length, 1, `Audience repeated in: ${instr}`);

  // Full project brief deliverable grammar check
  const p = createProject("owner_brief", "Booking site");
  addMessage(p, "Build a website with user login and online ordering. Budget ₹30,000. Launch by 10 February 2027.");
  projectAnalysis(p);
  const delivSec = (p.brief || []).find((s) => s.id === "deliverables");
  if (delivSec) {
    assert.ok(!/\ban user\b/i.test(delivSec.text), `Bad article in deliverables section: ${delivSec.text}`);
    assert.ok(!/\ba online\b/i.test(delivSec.text), `Bad article in deliverables section: ${delivSec.text}`);
  }
});

test("Cross-feature consistency: stuck blocked deliverables clear, phase-scoped links stay silent, and issues are not double-counted", () => {
  const p = {
    id: "p_consistency",
    title: "Phased hotel website",
    rev: 2,
    brief_rev: 2,
    sources: [{ id: "s1", kind: "message", text: "Hotel website." }],
    questions: [],
    changes: [],
    brief: [],
    deliverables: [
      {
        id: "d_checkout_mixed",
        title: "Checkout flow",
        description: "Checkout steps.",
        related: "r_checkout",
        related_reqs: ["r_checkout", "r_pay_p1"],
        status: "blocked",
        scope_status: "blocked",
      },
      {
        id: "d_phase2_checkout",
        title: "Checkout flow",
        description: "Checkout and order summary.",
        related: "r_checkout_p2",
        related_reqs: ["r_checkout_p2"],
        status: "confirmed",
        scope_status: "confirmed",
      },
      {
        id: "d_manual_multi",
        title: "Handover guide",
        description: "Documentation for team.",
        related: "r_pay_p1",
        related_reqs: ["r_pay_p1", "r_checkout_p2"],
        status: "confirmed",
        scope_status: "confirmed",
        manual: true,
      },
    ],
    analysis: {
      engine: "Local rules",
      effective_rev: 2,
      requirements: [
        {
          id: "r_checkout",
          area: "features",
          title: "Checkout",
          description: "Allow checkout.",
          status: "confirmed",
          evidence: [{ source: "s1", quote: "Hotel website." }],
        },
        {
          id: "r_pay_p1",
          area: "features",
          title: "Online payment",
          description: "No online payments in phase 1.",
          phase: "Phase 1",
          status: "excluded",
          evidence: [{ source: "s1", quote: "Hotel website." }],
        },
        {
          id: "r_checkout_p2",
          area: "features",
          title: "Checkout",
          description: "Enable checkout in phase 2.",
          phase: "Phase 2",
          status: "confirmed",
          evidence: [{ source: "s1", quote: "Hotel website." }],
        },
      ],
      relationships: [
        { source: "r_pay_p1", target: "d_phase2_checkout", type: "dependency", status: "inferred", reason: "Legacy link" },
      ],
      perspectives: [],
    },
  };

  recompute(p);
  buildBrief(p);

  // 1. Previously-blocked generated deliverable with 1 confirmed + 1 excluded req must NOT stay stuck as blocked
  const mixed = p.deliverables.find((d) => d.id === "d_checkout_mixed");
  assert.notEqual(mixed.status, "blocked", "Resolved prerequisite must not leave deliverable stuck as blocked");
  assert.equal(mixed.needs_review, true, "Mixed confirmed/excluded deliverable should request review");

  // 2. Manual deliverable with active secondary link must NOT be flagged stale_d_
  const report = checkBrief(p);
  assert.ok(
    !report.issues.some((i) => i.id === "stale_d_d_manual_multi"),
    "Manual deliverable with an active supporting requirement must not be flagged stale",
  );
  // 3. d_checkout_mixed flagged with needs_review must NOT be double-counted with stale_d_
  assert.ok(
    !report.issues.some((i) => i.id === "stale_d_d_checkout_mixed"),
    "Deliverable in needs_review must not also emit stale_d_ duplicate issue",
  );
  // 4. Phase 2 checkout deliverable must NOT trigger false dependency_contradiction or excluded_scope_leak against Phase 1 payment exclusion
  assert.ok(
    !report.issues.some((i) => i.id === "dep_contra_d_r_pay_p1_d_phase2_checkout"),
    "Phase 2 deliverable must not falsely contradict Phase 1 exclusion",
  );
  assert.ok(
    !report.issues.some((i) => i.kind === "excluded_scope_leak" && i.affected_values.some((v) => v.includes("d_phase2_checkout"))),
    "Phase 2 deliverable must not falsely leak Phase 1 exclusion",
  );

  // 5. Readiness calculation keeps multi-requirement non-superseded deliverable active consistently
  const rd = computeReadiness(p);
  assert.ok(rd.area_map.deliverables, "Readiness should include active multi-requirement deliverables");
});
