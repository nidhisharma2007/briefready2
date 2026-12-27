import test from "node:test";
import assert from "node:assert/strict";
import { deriveActiveDeliverables, getDeliverableSupersededReason } from "../lib/proposal.js";
import { createProject } from "../lib/store.js";
import {
  addMessage,
  analyzeDecisionScopeEffects,
  decide,
  describeConflictSide,
  editRequirement,
  planConflictResolution,
  projectAnalysis,
  proposals,
  recompute,
  resolveConflict,
} from "../lib/workflow.js";

const TEXT_TRAVEL =
  "Build a 5-page travel website for Delhi families. Include a WhatsApp enquiry button. Budget ₹25,000. Launch by 15 January 2027. Online payment nahi chahiye. All bookings must be prepaid online at checkout. Design modern rakho. हम फोटो देंगे।";

function makeProject(text) {
  const p = createProject("cd-test", false);
  if (text) {
    addMessage(p, text);
    projectAnalysis(p);
  }
  return p;
}

function getSection(p, id) {
  return (p.brief || []).find((s) => s.id === id)?.text || "";
}

test("[02][03] Keep B (exclude online payments) uses semantic labels, rewrites active/excluded wording, clarifies bookings, and preserves unrelated scope", () => {
  const p = makeProject(TEXT_TRAVEL);
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict, "Prepaid checkout vs excluded online payment conflict must be detected");

  // Initial deliverables linked to conflicting requirements start blocked, NOT confirmed
  const initCheckout = p.deliverables.find((d) => /checkout/i.test(d.title));
  assert.ok(initCheckout, "Checkout flow deliverable should exist");
  assert.equal(initCheckout.status, "blocked", "Conflicting Checkout flow deliverable must be blocked initially");
  assert.ok(Array.isArray(initCheckout.related_reqs) && initCheckout.related_reqs.length >= 2, "Prepaid checkout deliverable should link both Checkout and Online payment");

  // Preview matches semantic labels and does not mutate project state
  const revSnapshot = JSON.stringify(p.analysis.requirements);
  const preview = planConflictResolution(p, conflict, { action: "keep_b", reason: "No online payments in phase 1" });
  assert.equal(JSON.stringify(p.analysis.requirements), revSnapshot, "Preview must not mutate project");
  assert.equal(preview.valid, true);
  assert.equal(preview.kept_open, false);
  assert.match(preview.side_a_label, /prepayment/i);
  assert.match(preview.side_b_label, /exclude online payment/i);
  assert.ok(preview.becoming_excluded.length >= 1, "Preview must list excluded statement");
  assert.ok(!preview.becoming_excluded.some((x) => /^All bookings must be prepaid/i.test(x.text)), "Exclusion preview must not repeat positive command");
  assert.ok(preview.needs_clarification.some((x) => /booking/i.test(x.title)), "Preview must flag booking offline-vs-excluded clarification");

  // Apply Keep B
  const res = resolveConflict(p, conflict, { action: "keep_b", reason: "No online payments in phase 1" });
  assert.equal(res.kept_open, false);
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);

  // Active Instruction must NOT contain mandatory online prepayment
  const instr = getSection(p, "instruction");
  assert.ok(!/prepaid online at checkout/i.test(instr), `Instruction must drop mandatory prepayment, got: ${instr}`);
  assert.match(instr, /WhatsApp/i, "Unrelated WhatsApp feature stays active");
  assert.match(instr, /25,000/, "Unrelated budget stays active");
  assert.match(instr, /15 January 2027/, "Unrelated timeline stays active");

  // Out of scope uses accurate negative wording, NOT positive source sentences
  const excludedSection = getSection(p, "excluded");
  assert.ok(!/All bookings must be prepaid online at checkout/i.test(excludedSection), `Out of scope must not repeat positive command, got: ${excludedSection}`);
  assert.match(excludedSection, /exclude|do not|without|no /i, `Out of scope must use negative wording, got: ${excludedSection}`);

  // Original verbatim wording stays preserved on requirement/evidence
  const origCheckout = p.analysis.requirements.find((r) => r.title === "Checkout");
  assert.ok(origCheckout);
  assert.match(origCheckout.original_wording || "", /prepaid online at checkout/i);
  assert.match(origCheckout.evidence?.[0]?.quote || "", /prepaid online at checkout/i);

  // Booking system must NOT stay Confirmed active; it should be pending clarification
  const bookingDeliv = p.deliverables.find((d) => /booking/i.test(d.title));
  if (bookingDeliv) {
    assert.notEqual(bookingDeliv.status, "confirmed", "Booking system must not remain confirmed without prepayment clarification");
    assert.equal(bookingDeliv.status, "pending");
  }
  const bookingQ = p.questions.find((q) => q.status === "open" && /offline|booking/i.test(q.text));
  assert.ok(bookingQ, "Should create open question clarifying offline vs excluded bookings");

  // Checkout flow is superseded (not active obligation)
  assert.ok(!deriveActiveDeliverables(p).some((d) => /checkout/i.test(d.title)), "Checkout flow must not be active after excluding payment");

  // Undo restores conflict, sibling requirements, and deliverables
  const histEntry = p.history.find((h) => h.type === "conflict_resolution" && h.requirement === conflict.id);
  assert.ok(histEntry);
  editRequirement(p, conflict, { restore: histEntry.id, reason: "Undo Keep B" });
  assert.equal(conflict.status, "conflicting", "Conflict must reopen on undo");
  assert.equal(p.deliverables.find((d) => /checkout/i.test(d.title))?.status, "blocked", "Checkout flow returns to blocked on undo");
  assert.equal(p.analysis.requirements.find((r) => r.title === "Checkout")?.status, "confirmed", "Original Checkout side restored");
});

test("[02] Keep A (require online prepayment) supersedes the exclusion cleanly with zero incompatible active pairs", () => {
  const p = makeProject(TEXT_TRAVEL);
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");
  const preview = planConflictResolution(p, conflict, { action: "keep_a", reason: "Prepayment required" });
  assert.equal(preview.kept_open, false);
  assert.deepEqual(preview.incompatible_remaining, []);

  resolveConflict(p, conflict, { action: "keep_a", reason: "Prepayment required" });
  assert.equal(p.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);
  const payReq = p.analysis.requirements.find((r) => r.title === "Online payment");
  assert.equal(payReq.status, "rejected", "Conflicting exclusion must be superseded/rejected, not left actively excluded");
  assert.equal(p.analysis.requirements.find((r) => r.title === "Checkout").status, "confirmed");
  const checkoutDeliv = deriveActiveDeliverables(p).find((d) => /checkout/i.test(d.title));
  assert.ok(checkoutDeliv && checkoutDeliv.status === "confirmed", "Checkout flow should become confirmed when Keep A is chosen");
});

test("[02] ask_client leaves conflict open with one linked question, and split_context enforces distinct scopes", () => {
  const p = makeProject(TEXT_TRAVEL);
  const conflict = p.analysis.requirements.find((r) => r.status === "conflicting");

  // Ask client
  const askRes = resolveConflict(p, conflict, { action: "ask_client", question: "Should bookings allow offline pay or require prepayment?" });
  assert.equal(askRes.kept_open, true);
  assert.equal(conflict.status, "conflicting");
  assert.equal(p.questions.filter((q) => q.related === conflict.id && q.status === "open").length, 1);

  // Split context validation
  const bad1 = planConflictResolution(p, conflict, { action: "split_context", phase_a: "Phase 1" });
  assert.equal(bad1.valid, false);
  const bad2 = planConflictResolution(p, conflict, { action: "split_context", phase_a: "Phase 1", phase_b: "phase 1" });
  assert.equal(bad2.valid, false);
  assert.throws(() => resolveConflict(p, conflict, { action: "split_context", role_a: "Admin", role_b: "Admin" }));

  // Valid split context
  const ok = resolveConflict(p, conflict, {
    action: "split_context",
    phase_a: "Phase 2",
    role_a: "Retail customers",
    phase_b: "Phase 1",
    role_b: "Walk-in enquiries",
  });
  assert.equal(ok.kept_open, false);
  assert.equal(conflict.status, "rejected");
  assert.match(p.analysis.requirements.find((r) => r.id === conflict.sides.a.id).conditions, /Phase 2/);
  assert.match(p.analysis.requirements.find((r) => r.id === conflict.sides.b.id).conditions, /Phase 1/);
});

test("[02][03] enquiries-only resolution AND Clarify reply approval reconcile Checkout flow and Booking system out of confirmed scope", () => {
  // Path 1: Custom conflict resolution = enquiries only
  const p1 = makeProject(TEXT_TRAVEL);
  const conflict = p1.analysis.requirements.find((r) => r.status === "conflicting");
  const waDeliv1 = p1.deliverables.find((d) => /whatsapp/i.test(d.title));
  if (waDeliv1) waDeliv1.done = true;
  const bookingDeliv1 = p1.deliverables.find((d) => /booking/i.test(d.title));
  if (bookingDeliv1) bookingDeliv1.done = true;

  resolveConflict(p1, conflict, {
    action: "custom",
    resolution_text: "No online payment or checkout. Only WhatsApp enquiries.",
  });

  const active1 = deriveActiveDeliverables(p1);
  assert.ok(!active1.some((d) => /checkout/i.test(d.title)), "Checkout flow must not be active after enquiries-only decision");
  assert.ok(!active1.some((d) => /booking/i.test(d.title)), "Booking system must not be active after enquiries-only decision");
  assert.ok(!active1.some((d) => /payment/i.test(d.title)), "Payment integration must not be active after enquiries-only decision");
  assert.ok(active1.some((d) => /whatsapp/i.test(d.title)), "WhatsApp integration must remain active and confirmed");
  assert.equal(p1.deliverables.find((d) => /booking/i.test(d.title))?.done, true, "Completion state retained for restoration");
  assert.ok(!/make a booking|provide a booking system/i.test(getSection(p1, "instruction")), "Instruction must not command booking system under enquiries-only scope");

  // Undo restores Booking system back into deliverables with done=true preserved
  const h1 = p1.history.find((h) => h.type === "conflict_resolution" && h.requirement === conflict.id);
  editRequirement(p1, conflict, { restore: h1.id, reason: "Undo enquiries-only" });
  assert.equal(p1.deliverables.find((d) => /booking/i.test(d.title))?.done, true);
  assert.equal(conflict.status, "conflicting");

  // Path 2: Approved enquiries-only client reply in Clarify
  const p2 = makeProject("Build a hotel website with bookings, checkout, and WhatsApp enquiry button. Budget ₹60,000. Launch by 10 June 2027.");
  assert.ok(p2.deliverables.some((d) => /booking/i.test(d.title) && d.status === "confirmed"));
  const reply = addMessage(p2, "We only want WhatsApp enquiries now. No online booking or online payment.", "client reply", { reply: true });
  proposals(p2, [reply]);
  const pending = p2.changes.filter((c) => c.decision === "pending");
  assert.ok(pending.length >= 1, "Enquiries-only client reply should create proposal(s)");
  for (const ch of pending) {
    if (ch.decision === "pending") decide(p2, ch, true);
  }
  const active2 = deriveActiveDeliverables(p2);
  assert.ok(!active2.some((d) => /checkout|payment|booking/i.test(d.title)), `Confirmed checkout/booking/payment must clear after enquiries-only reply, got: ${active2.map((d) => `${d.title}:${d.status}`).join(", ")}`);
  assert.ok(active2.some((d) => /whatsapp/i.test(d.title) && d.status === "confirmed"), "WhatsApp integration stays confirmed");
});

test("[03] manual deliverables are preserved and flagged needs_review (never deleted), and repeated analysis never duplicates items", () => {
  const p = makeProject("Build a bakery site with online ordering and contact form. Budget ₹35,000.");
  const ordReq = p.analysis.requirements.find((r) => /online ordering/i.test(r.title));
  assert.ok(ordReq);
  const manualDeliv = {
    id: "d_manual_1",
    title: "Custom cake order invoice template",
    description: "PDF invoice sent after every online order.",
    related: ordReq.id,
    related_reqs: [ordReq.id],
    status: "confirmed",
    scope_status: "confirmed",
    manual: true,
    done: true,
  };
  p.deliverables.push(manualDeliv);
  recompute(p);

  // Exclude supporting requirement -> manual item stays visible, done=true, flagged needs_review
  ordReq.status = "excluded";
  ordReq.manual = true;
  ordReq.approved = true;
  recompute(p);

  const afterManual = p.deliverables.find((d) => d.id === "d_manual_1");
  assert.ok(afterManual, "Manual deliverable must never be deleted");
  assert.equal(afterManual.done, true, "Completion state must be preserved separately from scope status");
  assert.equal(afterManual.needs_review, true, "Unsupported manual commitment must be flagged needs_review");
  assert.equal(afterManual.status, "pending");
  assert.ok(deriveActiveDeliverables(p).some((d) => d.id === "d_manual_1"), "Flagged manual deliverable remains visible for review");

  // Generated online ordering deliverable is superseded (not active obligation)
  const genOrd = p.deliverables.find((d) => !d.manual && /online ordering/i.test(d.title));
  if (genOrd) {
    assert.equal(genOrd.superseded, true);
    assert.ok(getDeliverableSupersededReason(p, genOrd));
  }

  // Repeated analysis must not duplicate deliverables (excluded uncompleted generated items may be pruned once, then stay stable)
  projectAnalysis(p);
  const countAfter1 = p.deliverables.length;
  projectAnalysis(p);
  const countAfter2 = p.deliverables.length;
  assert.equal(countAfter2, countAfter1, "Repeated analysis must not duplicate deliverables");
  assert.equal(new Set(p.deliverables.map((d) => d.title.toLowerCase().trim())).size, p.deliverables.length, "All deliverable titles must remain unique");
  assert.ok(p.deliverables.some((d) => d.id === "d_manual_1" && d.done === true && d.needs_review === true), "Manual item survives repeated analysis with done and needs_review intact");
});

test("[02][03] generalized novel inputs across English, Hindi, Hinglish, spelling mistakes, and different project types", () => {
  // Typo-heavy Hinglish + Hindi
  const eff1 = analyzeDecisionScopeEffects("Sirf Whatsapp enqury chahiye, onln paymnt ya chekut nahi");
  assert.equal(eff1.enquiriesOnly, true);
  assert.equal(eff1.excludesPayment, true);
  assert.equal(eff1.excludesCheckout, true);
  assert.equal(eff1.excludesBooking, true);

  const eff2 = analyzeDecisionScopeEffects("केवल पूछताछ फॉर्म रखो, ऑनलाइन भुगतान नहीं चाहिए");
  assert.equal(eff2.enquiriesOnly, true);
  assert.equal(eff2.excludesPayment, true);

  const eff3 = analyzeDecisionScopeEffects("No paymnt online, patients can pay at the clinic during visit.");
  assert.equal(eff3.enquiriesOnly, false);
  assert.equal(eff3.excludesPayment, true);
  assert.equal(eff3.offlineAllowed, true);

  const eff4 = analyzeDecisionScopeEffects("No online buking or chekut please.");
  assert.equal(eff4.excludesBooking, true);
  assert.equal(eff4.excludesCheckout, true);

  // Novel project: tutoring center allowing offline pay-at-center
  const pTutor = makeProject(
    "Build a tutoring center website with bookings, online payment, and contact form. Budget ₹30,000. Launch by 10 July 2027.",
  );
  const replyOffline = addMessage(pTutor, "No online payment needed, students will pay at the office.", "client reply", { reply: true });
  proposals(pTutor, [replyOffline]);
  for (const ch of pTutor.changes.filter((c) => c.decision === "pending")) decide(pTutor, ch, true);
  assert.ok(!deriveActiveDeliverables(pTutor).some((d) => /payment/i.test(d.title)), "Payment deliverable removed");
  assert.ok(deriveActiveDeliverables(pTutor).some((d) => /booking/i.test(d.title) && d.status === "confirmed"), "Offline bookings remain confirmed when explicitly allowed");

  // Novel project: catering service conflict + semantic label check
  assert.equal(describeConflictSide({ title: "Online payment", status: "excluded", description: "ऑनलाइन भुगतान नहीं चाहिए" }), "Exclude online payments");
  assert.equal(describeConflictSide({ title: "Checkout", status: "confirmed", description: "All orders must be prepaid online." }), "Require online prepayment");
});

test("[02] live HTTP: /conflicts/:rid/preview matches /resolve and preserves CSRF/revision guards", async () => {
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
      body: JSON.stringify({ title: "Conflict Preview Test" }),
    })
  ).json();
  const p1 = await (
    await req(`/api/projects/${p0.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": String(p0.rev) },
      body: JSON.stringify({ text: TEXT_TRAVEL }),
    })
  ).json();
  const p2 = await (
    await req(`/api/projects/${p0.id}/analyse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": String(p1.rev) },
      body: JSON.stringify({}),
    })
  ).json();
  const conflict = p2.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict);

  const prevRes = await req(`/api/projects/${p0.id}/conflicts/${conflict.id}/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "If-Match": String(p2.rev) },
    body: JSON.stringify({ action: "keep_b", reason: "Check live preview" }),
  });
  assert.equal(prevRes.status, 200);
  const preview = await prevRes.json();
  assert.equal(preview.valid, true);
  assert.match(preview.side_a_label, /prepayment/i);
  assert.match(preview.side_b_label, /exclude online payment/i);
  assert.ok(preview.becoming_excluded.length >= 1);

  const resolveRes = await req(`/api/projects/${p0.id}/conflicts/${conflict.id}/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "If-Match": String(p2.rev) },
    body: JSON.stringify({ action: "keep_b", reason: "Check live preview" }),
  });
  assert.equal(resolveRes.status, 200);
  const p3 = await resolveRes.json();
  assert.equal(p3.analysis.score, preview.score_after, "Preview projected readiness must match committed readiness");
  assert.equal(p3.analysis.requirements.filter((r) => r.status === "conflicting").length, 0);

  await req(`/api/projects/${p0.id}`, {
    method: "DELETE",
    headers: { "If-Match": String(p3.rev) },
  });
});
