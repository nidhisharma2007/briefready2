import test from "node:test";
import assert from "node:assert/strict";
import { offline } from "../lib/analysis.js";
import { checkBrief } from "../lib/proposal.js";
import { createProject } from "../lib/store.js";
import {
  addMessage,
  decide,
  editRequirement,
  projectAnalysis,
  proposals,
  recompute,
} from "../lib/workflow.js";

test("Budget parsing never confuses years, phone numbers, percentages, or quantities with budgets", () => {
  const src = {
    id: "s1",
    kind: "message",
    text: "Build a solar rooftop portal with total 5 pages and limit 100 users. Contact phone 9876543210. Expect 50% faster lead response. By 2027 our budget is ₹35,000.",
  };
  const a = offline([src]);
  const budgets = a.requirements.filter((r) => r.area === "budget" && r.status !== "missing");
  assert.equal(budgets.length, 1, `Expected exactly 1 budget requirement, got: ${JSON.stringify(budgets.map((b) => b.description))}`);
  assert.ok(budgets[0].normalized?.includes("35,000"), `Expected ₹35,000 instead of year/count/phone: ${budgets[0].normalized}`);
  assert.ok(!budgets[0].normalized?.includes("2,027"), "Year 2027 must never be parsed as budget");

  const formats = offline([
    { id: "s2", kind: "message", text: "Clinic website. Budget Rs. 35000." },
  ]);
  assert.ok(
    formats.requirements.some((r) => r.area === "budget" && r.normalized?.includes("35,000")),
    "Rs. 35000 should normalize to ₹35,000",
  );

  const inrK = offline([
    { id: "s3", kind: "message", text: "Coaching portal. Budget INR 35K." },
  ]);
  assert.ok(
    inrK.requirements.some((r) => r.area === "budget" && r.normalized?.includes("35,000")),
    "INR 35K should normalize to ₹35,000",
  );

  const noMoney = offline([
    { id: "s4", kind: "message", text: "Build a 5-page portfolio with total 12 pages limit 50 users and launch in 2027. Call 9876543210." },
  ]);
  const realBudgets = noMoney.requirements.filter((r) => r.area === "budget" && r.status === "confirmed");
  assert.equal(realBudgets.length, 0, `No monetary value was stated, got: ${JSON.stringify(realBudgets)}`);
});

test("Revised budget/deadline supersede initial ones in same scope; start date and milestone do not conflict with deadline", () => {
  const sameScope = offline([
    {
      id: "s1",
      kind: "message",
      text: "Initial budget was ₹25,000. Our revised budget is ₹40,000 instead of ₹25,000. Project start date 1 January 2027. Prototype milestone by 10 January 2027. Initial deadline was 15 January 2027. Final deadline is 30 January 2027.",
    },
  ]);
  const conflicts = sameScope.requirements.filter((r) => r.status === "conflicting");
  assert.equal(conflicts.length, 0, `Unexpected false conflicts: ${conflicts.map((c) => c.title + ": " + c.incompatibility).join(" | ")}`);
  const activeBudget = sameScope.requirements.filter((r) => r.area === "budget" && r.status === "confirmed");
  assert.equal(activeBudget.length, 1, "Only the revised ₹40,000 budget should stay active");
  assert.ok(activeBudget[0].normalized?.includes("40,000"), `Expected ₹40,000 active, got: ${activeBudget[0].normalized}`);

  const superseded = sameScope.requirements.filter((r) => r.status === "superseded");
  assert.ok(superseded.length >= 2, "Initial budget and initial deadline should be preserved as superseded history");

  // Cross-phase revision must NEVER supersede another phase's budget!
  const crossPhase = offline([
    {
      id: "s2",
      kind: "message",
      text: "Phase 1 budget is ₹25,000. Phase 2 revised budget is ₹45,000.",
    },
  ]);
  const activePhasedBudgets = crossPhase.requirements.filter((r) => r.area === "budget" && r.status === "confirmed");
  assert.equal(activePhasedBudgets.length, 2, "Phase 2 revision must not supersede Phase 1 budget");
});

test("Duplicate confirmed requirements across paragraphs merge evidence instead of creating duplicate entries", () => {
  const a = offline([
    {
      id: "s1",
      kind: "message",
      text: "Build an EV fleet service website. Include a WhatsApp enquiry button.\n\nWe also need a WhatsApp chat link for urgent breakdowns.",
    },
  ]);
  const whatsappReqs = a.requirements.filter((r) => r.title === "WhatsApp integration" && r.status === "confirmed");
  assert.equal(whatsappReqs.length, 1, `Expected 1 merged WhatsApp requirement, got ${whatsappReqs.length}`);
  assert.ok(whatsappReqs[0].evidence.length >= 2, "Both supporting source quotes should be preserved on the merged requirement");
});

test("Manual edits trigger conflict recalculation, stale conflicts auto-resolve, and resolved conflicts stay closed", () => {
  const p = createProject("owner_audit", "EV Service Site");
  addMessage(p, "Build an EV repair website with online booking. Budget ₹25,000. Launch by 20 March 2027.");
  projectAnalysis(p);

  const budgetReq = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  assert.ok(budgetReq);

  // Add a conflicting second confirmed budget manually
  p.analysis.requirements.push({
    id: "r_budget_manual_2",
    area: "budget",
    title: "Additional budget",
    description: "Budget is ₹50,000",
    status: "confirmed",
    manual: true,
    rev: 1,
    evidence: [{ source: p.sources[0].id, quote: "Budget ₹25,000." }],
  });
  recompute(p);
  let activeConflicts = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.ok(activeConflicts.length >= 1, "Manual contradictory budget should trigger a conflict");

  // Edit the manual budget to match ₹25,000 -> conflict must auto-resolve!
  const second = p.analysis.requirements.find((r) => r.id === "r_budget_manual_2");
  editRequirement(p, second, { description: "Budget is ₹25,000" });
  activeConflicts = p.analysis.requirements.filter((r) => r.status === "conflicting");
  assert.equal(activeConflicts.length, 0, "Matching budgets after edit must auto-resolve the conflict");
  const resolved = p.analysis.requirements.find((r) => r.status === "resolved");
  assert.ok(resolved && resolved.resolved_reason, "Resolved conflict should be kept in history with a reason");

  // Recomputing again with unchanged revisions must NOT reopen the resolved conflict
  recompute(p);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);
});

test("Client reply approval and rejection record who decided and when", () => {
  const p = createProject("owner_audit_2", "Solar Installer");
  addMessage(p, "Build a solar rooftop website for homeowners. Budget ₹30,000. Launch by 10 April 2027.");
  projectAnalysis(p);

  const replySrc = addMessage(p, "Our revised budget is ₹45,000 instead of ₹30,000.", "message", { reply: true });
  const props = proposals(p, [replySrc]);
  assert.ok(props.length >= 1, "Should propose budget update from client reply");
  p.changes = props;

  decide(p, props[0], true, { actor: "reviewer_ananya" });
  assert.ok(props[0].decided_at, "Approval must record decided_at timestamp");
  assert.equal(props[0].decided_by, "reviewer_ananya", "Approval must record who approved it");
  const updatedBudget = p.analysis.requirements.find((r) => r.area === "budget" && r.status === "confirmed");
  assert.equal(updatedBudget.approved_by, "reviewer_ananya");
  assert.ok(updatedBudget.approved_at);

  // Quality checker agrees superseded/resolved items never trigger warnings
  const report = checkBrief(p);
  assert.ok(!report.issues.some((i) => i.kind === "money_mismatch"), `Unexpected money mismatch after clean approval: ${JSON.stringify(report.issues)}`);
});

test("Export endpoints return automatic consistency check headers X-Brief-Check and X-Brief-Issues", async () => {
  const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  let cookie = "";
  let csrf = "";
  const client = async (path, opts = {}) => {
    const res = await fetch(base + path, {
      ...opts,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        ...(opts.headers || {}),
      },
    });
    const sc = res.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    const token = res.headers.get("x-csrf-token");
    if (token) csrf = token;
    return { res };
  };

  await client("/workspace");
  const created = await client("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Solar audit test" }),
  });
  assert.equal(created.res.status, 201);
  const proj = await created.res.json();
  await client(`/api/projects/${proj.id}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "If-Match": String(proj.rev) },
    body: JSON.stringify({ text: "Build a solar rooftop website for Jaipur homeowners. Budget ₹40,000. Launch by 15 May 2027." }),
  });
  const refreshed = await (await client(`/api/projects/${proj.id}`)).res.json();
  await client(`/api/projects/${proj.id}/analyse`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "If-Match": String(refreshed.rev) },
    body: "{}",
  });

  const snap = await client(`/api/projects/${proj.id}/export/snapshot`);
  assert.ok(["ready", "draft"].includes(snap.res.headers.get("x-brief-check")), "Snapshot must include X-Brief-Check header");
  assert.ok(/^\d+$/.test(snap.res.headers.get("x-brief-issues") || ""), "Snapshot must include numeric X-Brief-Issues header");

  const pdf = await client(`/api/projects/${proj.id}/export/pdf`);
  assert.equal(pdf.res.status, 200);
  assert.ok(["ready", "draft"].includes(pdf.res.headers.get("x-brief-check")), "PDF export must include X-Brief-Check header");
  assert.ok(/^\d+$/.test(pdf.res.headers.get("x-brief-issues") || ""), "PDF export must include numeric X-Brief-Issues header");

  await client(`/api/projects/${proj.id}`, { method: "DELETE" });
});
