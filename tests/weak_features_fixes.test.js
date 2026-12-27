import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createProject, getFile, getProject, reloadStoreFromDisk, saveProject, storeFile } from "../lib/store.js";
import { addMessage, helperDetailed, projectAnalysis, recompute } from "../lib/workflow.js";
import { checkBrief } from "../lib/proposal.js";
import { classifyError, withBoundedRetry } from "../lib/gemini.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

function makeClient() {
  let cookie = "";
  let csrf = "";
  return async function req(urlPath, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    if (csrf && !headers["X-CSRF-Token"]) headers["X-CSRF-Token"] = csrf;
    if (opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(`${BASE_URL}${urlPath}`, { ...opts, headers });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const token = res.headers.get("x-csrf-token");
    if (token) csrf = token;
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, data };
  };
}

test("Weak-feature fix 1: Conflict resolution preview uses valid api() positional signature and works over HTTP", async () => {
  const workJs = fs.readFileSync("frontend/static/js/work.js", "utf8");
  const baseJs = fs.readFileSync("frontend/static/js/base.js", "utf8");
  assert.doesNotMatch(
    workJs,
    /api\(\s*projectPath\(\)\s*\+\s*"\/conflicts\/"\s*\+\s*id\s*\+\s*"\/preview"\s*,\s*\{/,
    "Preview must not pass an options object as api() method parameter",
  );
  assert.match(workJs, /"\/conflicts\/"\s*\+\s*id\s*\+\s*"\/preview"\s*,\s*"POST"\s*,\s*collectPayload\(\)/);
  assert.match(baseJs, /function clearNotice\(\)/);
  assert.match(workJs, /async function openProject[\s\S]{0,160}clearNotice\(\)/);

  const client = makeClient();
  const ws = await client("/workspace");
  assert.equal(ws.status, 200);
  const created = await client("/api/projects", { method: "POST", body: { title: "Preview Fix Check" } });
  assert.equal(created.status, 201);
  const pid = created.data.id;
  await client(`/api/projects/${pid}/messages`, {
    method: "POST",
    body: { text: "Build a 5-page travel website. Online payment nahi chahiye. All bookings must be prepaid online at checkout." },
  });
  const analysed = await client(`/api/projects/${pid}/analyse`, { method: "POST", body: {} });
  const conflict = analysed.data.analysis.requirements.find((r) => r.status === "conflicting");
  assert.ok(conflict);
  const preview = await client(`/api/projects/${pid}/conflicts/${conflict.id}/preview`, {
    method: "POST",
    body: { action: "keep_a" },
  });
  assert.equal(preview.status, 200);
  assert.equal(typeof preview.data.score_after, "number");
});

test("Weak-feature fix 2: Disk persistence survives simulated server restart (projects + uploaded files)", () => {
  const owner = "persist_guest_test";
  const p = createProject(owner);
  addMessage(p, "Build a pottery shop website. Budget ₹30,000. Launch by 12 May 2027.");
  projectAnalysis(p);
  recompute(p);
  const saved = saveProject(owner, p);
  const fileId = `f_${p.id}`;
  storeFile(fileId, Buffer.from("नमस्ते क्लाइंट नोट्स ₹30,000", "utf8"), "text/plain", "notes.txt");

  assert.equal(reloadStoreFromDisk(), true, "Store must reload from disk snapshot");
  const reloaded = getProject(owner, saved.id);
  assert.equal(reloaded.id, saved.id);
  assert.equal(reloaded.rev, saved.rev);
  assert.match(reloaded.sources[0].text, /₹30,000/);
  const reloadedFile = getFile(fileId);
  assert.ok(reloadedFile, "Uploaded file must survive store reload");
  assert.match(reloadedFile.buffer.toString("utf8"), /नमस्ते क्लाइंट नोट्स/);

  // Clean up test records from disk store
  saveProject(owner, reloaded, true);
});

test("Weak-feature fix 3: Phase/role-scoped Quality Checker avoids false excluded_scope_leak warnings and ignores superseded system deliverables", () => {
  const p = createProject("qc_phase");
  addMessage(
    p,
    "Build a hotel website. Do not include online payments in phase 1. Include online payments in phase 2. Phase 1 budget is ₹25,000. Phase 2 budget is ₹25,000.",
  );
  projectAnalysis(p);
  p.deliverables.push({
    id: "d_old_sys",
    title: "Legacy gateway setup",
    description: "Old item",
    status: "blocked",
    superseded: true,
    manual: false,
    needs_review: true,
    done: false,
  });
  recompute(p);

  const report = checkBrief(p);
  const falseExcl = (report.issues || []).filter((i) => i.kind === "excluded_scope_leak");
  assert.equal(falseExcl.length, 0, `Phase 1 exclusion must not falsely flag Phase 2: ${JSON.stringify(falseExcl)}`);
  const oldDelivWarn = (report.issues || []).filter((i) => i.id === "rev_d_d_old_sys");
  assert.equal(oldDelivWarn.length, 0, "Superseded non-manual deliverables must not raise warnings");
});

test("Weak-feature fix 4: Gemini quota exhaustion (429/402/billing/credits) jumps straight to Local rules with zero retries", async () => {
  for (const err of [
    Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 }),
    Object.assign(new Error("402 Billing required / credits exhausted"), { status: 402 }),
    new Error("You exceeded your current quota, please check your billing details."),
  ]) {
    const info = classifyError(err);
    assert.equal(info.code, "QUOTA", `Expected QUOTA for: ${err.message}`);
    let attempts = 0;
    await assert.rejects(() =>
      withBoundedRetry(
        async () => {
          attempts++;
          throw err;
        },
        { maxAttempts: 3, baseDelayMs: 5 },
      ),
    );
    assert.equal(attempts, 1, `QUOTA error must not retry (${err.message})`);
  }
});

test("Weak-feature fix 5: Typo-heavy payment conflict, Hinglish 'clean' vague check, and specific backend-stack Assistant guard", () => {
  const p = createProject("typo_hinglish");
  addMessage(
    p,
    "Create a 3-page dental clinic site for Jaipur seniors. Budgt ₹42,000. Dedline 10 March 2027. Onln paymnt nahi chahiye. All appointments must be paid online during booking. Look clean rakho. Android app and web dashboard. हम डॉक्टर की फोटो भेजेंगे।",
  );
  projectAnalysis(p);
  recompute(p);

  const reqs = p.analysis.requirements;
  assert.ok(
    reqs.some((r) => r.status === "conflicting" && /pay/i.test(`${r.title} ${r.description}`)),
    "Typo-heavy 'Onln paymnt nahi chahiye' vs 'paid online' must detect payment conflict",
  );
  assert.ok(
    reqs.some((r) => /clean/i.test(`${r.title} ${r.description} ${r.vague_phrase || ""}`) && r.status === "unclear"),
    "Vague Hinglish 'Look clean rakho' must be flagged as unclear",
  );

  const backendAns = helperDetailed(p, "What is the backend tech stack?");
  assert.match(
    backendAns.answer,
    /insufficient evidence/i,
    `Assistant must not claim broad Technology preferences answers backend stack (got: ${backendAns.answer})`,
  );
});
