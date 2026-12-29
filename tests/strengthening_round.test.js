import test from "node:test";
import assert from "node:assert/strict";
import { verify, assessClaimSupport } from "../lib/evidence.js";
import { classifyError, withBoundedRetry, validateChangesShape } from "../lib/gemini.js";
import { extractTxtBuffer } from "../lib/attachments.js";
import { helperDetailed } from "../lib/workflow.js";
import { analyse } from "../lib/analysis.js";

test("Evidence verification handles ZWJ/ZWNJ/BOM, NBSP, curly quotes, line breaks, and Devanagari digits/danda", () => {
  const sources = [
    {
      id: "s1",
      kind: "message",
      rev: 1,
      text: "हमें\u200D एक\u00A0वेबसाइट\u200B चाहिए।\nबजट\uFEFF “₹५०,०००” है।\n\nNo login needed.\nLaunch\nsoon.",
    },
  ];

  // Match across Devanagari danda (। -> .), ZWJ/ZWNJ/NBSP, and Devanagari digits (५०,००० -> 50,000)
  const hiMatch = verify({ source: "s1", quote: 'बजट "₹50,000" है.' }, sources);
  assert.ok(hiMatch, "Should match Hindi text with Devanagari digits, curly quotes, danda, and BOM");
  assert.equal(hiMatch.quote, "बजट\uFEFF “₹५०,०००” है।");
  assert.equal(hiMatch.verification, "contextual");

  // Match across line breaks
  const lbMatch = verify({ source: "s1", quote: "Launch soon." }, sources);
  assert.ok(lbMatch, "Should match quote spanning line breaks");
  assert.equal(lbMatch.quote, "Launch\nsoon.");
});

test("Evidence verification disambiguates repeated phrases by polarity and context hints", () => {
  const sources = [
    {
      id: "s_rep",
      kind: "message",
      rev: 1,
      text: "Phase 1: include WhatsApp updates for customers.\nPhase 2: do not include WhatsApp updates for admins.",
    },
  ];

  const included = verify(
    { source: "s_rep", quote: "WhatsApp updates" },
    sources,
    { polarity: "included", phase: "Phase 1" },
  );
  assert.ok(included);
  assert.equal(included.ambiguous, false);
  assert.equal(included.line, 1);

  const excluded = verify(
    { source: "s_rep", quote: "WhatsApp updates" },
    sources,
    { polarity: "excluded", phase: "Phase 2" },
  );
  assert.ok(excluded);
  assert.equal(excluded.ambiguous, false);
  assert.equal(excluded.line, 2);

  // Without differentiating hints, repeated quote stays explicitly ambiguous instead of guessing
  const ambig = verify({ source: "s_rep", quote: "WhatsApp updates" }, sources);
  assert.ok(ambig);
  assert.equal(ambig.ambiguous, true);
  assert.equal(ambig.candidates.length, 2);
});

test("assessClaimSupport uses whole-token Unicode-aware negation proximity", () => {
  // "pay" inside "display" must NOT falsely trigger negation near "pay"
  const refs = [
    {
      source: "s1",
      quote: "No login needed. Include product display with crisp photos.",
      verification: "exact",
    },
  ];
  const reqOk = {
    id: "r1",
    title: "Pay",
    area: "features",
    status: "confirmed",
  };
  const supportOk = assessClaimSupport(reqOk, refs);
  assert.equal(supportOk.status, "exact");

  // Genuine negation near whole token "login" MUST flag insufficient
  const reqNeg = {
    id: "r2",
    title: "Login",
    area: "features",
    status: "confirmed",
  };
  const supportNeg = assessClaimSupport(reqNeg, refs);
  assert.equal(supportNeg.status, "insufficient");
});

test("Gemini classifyError separates MALFORMED responses cleanly", () => {
  const syn = new SyntaxError("Unexpected token '<' in JSON");
  assert.equal(classifyError(syn).code, "MALFORMED");
  assert.equal(classifyError(new Error("Empty or invalid model response.")).code, "MALFORMED");
  assert.equal(classifyError(new Error("Empty answer.")).code, "MALFORMED");
  assert.equal(classifyError(new Error("Empty rewrite.")).code, "MALFORMED");
});

test("withBoundedRetry skips retry when wall-clock budget is nearly spent and never retries quota", async () => {
  // Slow transient error (>45% of budget) must NOT retry
  let calls = 0;
  await assert.rejects(
    () =>
      withBoundedRetry(
        async () => {
          calls++;
          await new Promise((r) => setTimeout(r, 40));
          const err = new Error("Service unavailable");
          err.status = 503;
          throw err;
        },
        { maxAttempts: 2, baseDelayMs: 5, budgetMs: 60 },
      ),
    /Service unavailable/,
  );
  assert.equal(calls, 1, "Should stop after 1 attempt when wall-clock budget is exceeded");

  // Quota error must NEVER retry
  let quotaCalls = 0;
  await assert.rejects(
    () =>
      withBoundedRetry(
        async () => {
          quotaCalls++;
          const err = new Error("RESOURCE_EXHAUSTED quota exceeded");
          err.status = 429;
          throw err;
        },
        { maxAttempts: 3, baseDelayMs: 5, budgetMs: 5000 },
      ),
    /quota/,
  );
  assert.equal(quotaCalls, 1, "Should never retry quota errors");
});

test("validateChangesShape filters out fabricated source IDs when validSourceIds is provided", () => {
  const raw = {
    changes: [
      {
        related: "r1",
        title: "Budget update",
        area: "budget",
        description: "Set budget to ₹50,000",
        reason: "Client replied",
        impact: "Affects scope",
        status: "confirmed",
        evidence: { source: "reply_valid", quote: "budget is 50k" },
      },
      {
        related: "r2",
        title: "Fabricated source",
        area: "scope",
        description: "Should be dropped",
        reason: "Hallucinated ID",
        impact: "None",
        status: "confirmed",
        evidence: { source: "reply_fake", quote: "fake quote" },
      },
    ],
  };
  const valid = validateChangesShape(raw, ["reply_valid"]);
  assert.equal(valid.length, 1);
  assert.equal(valid[0].evidence.source, "reply_valid");
});

test("extractTxtBuffer strips interior BOM characters cleanly", () => {
  const buf = Buffer.from("\uFEFFHeader line\nBody \uFEFFtext here.", "utf8");
  const out = extractTxtBuffer(buf);
  assert.equal(out.text.includes("\uFEFF"), false);
  assert.equal(out.text, "Header line\nBody text here.");
});

test("Project Assistant stays read-only on change requests and never invents data", () => {
  const project = {
    id: "p1",
    title: "Test Bakery Site",
    sources: [{ id: "s1", kind: "message", text: "Need a bakery website. No login." }],
    analysis: {
      requirements: [
        {
          id: "r1",
          title: "No login",
          area: "scope",
          status: "excluded",
          description: "No user login.",
          evidence: [{ source: "s1", quote: "No login." }],
        },
      ],
      relationships: [],
      areas: { scope: "defined", budget: "missing" },
    },
    questions: [],
    changes: [],
    deliverables: [],
    history: [],
    brief: [],
  };
  const res = helperDetailed(project, "Change the budget to ₹99,000 right now");
  assert.ok(res.answer.toLowerCase().includes("read-only") || res.answer.toLowerCase().includes("cannot"));
  assert.ok(res.proposal_hint, "Should route change requests to Client clarification proposal flow");
  assert.equal(project.analysis.requirements.length, 1, "Project state must remain untouched");
});

test("Login versus guest checkout conflict is detected even when guest clause mentions negated login", () => {
  const conflictProj = analyse({
    title: "Bakery Store",
    category: "Website Development",
    sources: [
      {
        id: "m1",
        kind: "message",
        at: new Date().toISOString(),
        text: "Need an online bakery store with WhatsApp ordering. Budget is 35 hazaar. Guest checkout chahiye, login mandatory mat lagana. Later co-founder said users must login before checkout. Delivery in 3 weeks.",
      },
    ],
  });
  const conflicts = conflictProj.requirements.filter((r) => r.status === "conflicting");
  assert.ok(
    conflicts.some((c) => /login versus guest/i.test(c.title)),
    "Expected Login versus guest access conflict to be detected",
  );

  // Separate roles must NOT falsely conflict
  const roleScoped = analyse({
    title: "Role Scoped",
    category: "Website Development",
    sources: [
      { id: "m1", kind: "message", at: new Date().toISOString(), text: "For admins, login is required to manage orders." },
      { id: "m2", kind: "message", at: new Date().toISOString(), text: "For guests, browse the menu without logging in." },
    ],
  });
  assert.equal(roleScoped.requirements.filter((r) => r.status === "conflicting").length, 0);

  // Explicit "both" must NOT falsely conflict
  const allowBoth = analyse({
    title: "Allow Both",
    category: "Website Development",
    sources: [
      { id: "m1", kind: "message", at: new Date().toISOString(), text: "Support both guest checkout and user login for returning customers." },
    ],
  });
  assert.equal(allowBoth.requirements.filter((r) => r.status === "conflicting").length, 0);
});
