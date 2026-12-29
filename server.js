import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express from "express";
import multer from "multer";
import { GAPS } from "./lib/analysis.js";
import { extractDocxBuffer, extractPdfBuffer, extractTxtBuffer } from "./lib/attachments.js";
import { exportDocx, exportPdf } from "./lib/export.js";
import {
  canTryGemini,
  getFallbackStatus,
  getModel,
  rewriteQuestionWithGemini,
  rewriteSectionWithGemini,
  testConnection,
} from "./lib/gemini.js";
import {
  BRIEF_VERSION,
  buildBrief,
  buildExportSnapshot,
  checkBrief,
  checkRewriteSafety,
  computeBriefSyncStatus,
  preservesTerms,
  supported,
} from "./lib/proposal.js";
import {
  Problem,
  createProject,
  deleteFile,
  findById,
  getFile,
  getOrCreateSession,
  getProject,
  getProjectRev,
  hasSession,
  listRecentProjects,
  now,
  saveProject,
  storeFile,
  uid,
  validateString,
} from "./lib/store.js";
import {
  addMessage,
  applyBriefSectionEdit,
  decide,
  editRequirement,
  getAssistantSuggestions,
  getImpactPreview,
  helperHybrid,
  planConflictResolution,
  preservesQuestionMeaning,
  projectAnalysis,
  projectAnalysisHybrid,
  proposalsHybrid,
  recompute,
  reconcileBriefSectionFacts,
  recordDeliverableHistory,
  redoHistoryEntry,
  refresh,
  reopenAllQuestions,
  resolveConflict,
  simplifyQuestionSafely,
  submitQuestionAnswerHybrid,
  undoHistoryEntry,
  updateQuestionStatus,
} from "./lib/workflow.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MAX_UPLOAD_MB = Math.min(25, Math.max(1, Number(process.env.MAX_UPLOAD_MB || 15)));
const DEMO_MODE = process.env.DEMO_MODE === "true";
const COOKIE_NAME = "briefready_sid";

const app = express();
app.set("trust proxy", 1);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// Serve existing vendored static assets at both /assets and /static.
const staticDir = path.join(__dirname, "frontend", "static");
app.use("/assets", express.static(staticDir, { maxAge: "1h" }));
app.use("/static", express.static(staticDir, { maxAge: "1h" }));

app.use(cookieParser());
app.use(express.json({ limit: "600kb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
});

// Basic security headers — keep iframe embedding allowed for AI Studio preview.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)");
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

// Health check & favicon (before session middleware so they never create junk sessions or write to disk)
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.get("/favicon.ico", (_req, res) => {
  res.redirect(302, "/assets/images/mark.svg");
});

function parseCookieValues(cookieHeader, name) {
  if (!cookieHeader) return [];
  const out = [];
  for (const part of String(cookieHeader).split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key !== name) continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) continue;
    let val = raw;
    try {
      val = decodeURIComponent(raw);
    } catch {
      val = raw;
    }
    if (!out.includes(val)) out.push(val);
  }
  return out;
}

// Session & CSRF middleware
function isCrossOriginReferer(req) {
  const ref = String(req.headers.referer || "");
  if (!ref) return false;
  try {
    const refHost = new URL(ref).host.toLowerCase();
    const reqHost = String(req.get("host") || "").toLowerCase();
    return Boolean(refHost && reqHost && refHost !== reqHost);
  } catch {
    return false;
  }
}

app.use((req, res, next) => {
  const candidates = parseCookieValues(req.headers.cookie, COOKIE_NAME);
  if (req.cookies[COOKIE_NAME] && !candidates.includes(req.cookies[COOKIE_NAME])) {
    candidates.push(req.cookies[COOKIE_NAME]);
  }
  const matchedId = candidates.find((candidate) => hasSession(candidate));
  const { id, session, isNew } = getOrCreateSession(matchedId);
  req.briefSession = session;
  res.locals.csrf = session.csrf;

  const fwdProto = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const isHttps = req.secure || fwdProto === "https";
  const fetchDest = String(req.headers["sec-fetch-dest"] || "").toLowerCase();
  const fetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  const isCrossSiteFrame =
    isHttps &&
    (fetchDest === "iframe" ||
      fetchDest === "frame" ||
      fetchSite === "cross-site" ||
      req.get("X-BR-Frame") === "1" ||
      isCrossOriginReferer(req));
  const isPageGet =
    req.method === "GET" &&
    !req.path.startsWith("/api/") &&
    !req.path.startsWith("/assets/") &&
    !req.path.startsWith("/static/");

  // Issue new cookies, upgrade SameSite attributes inside HTTPS iframes, and slide expiry on page loads.
  if (isNew || isPageGet || (isCrossSiteFrame && req.get("X-BR-Frame") === "1")) {
    res.cookie(COOKIE_NAME, id, {
      httpOnly: true,
      sameSite: isCrossSiteFrame ? "none" : "lax",
      secure: isHttps,
      ...(isCrossSiteFrame ? { partitioned: true } : {}),
      path: "/",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }
  res.setHeader("X-CSRF-Token", session.csrf);
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const provided = Buffer.from(String(req.get("X-CSRF-Token") || ""));
    const expected = Buffer.from(session.csrf);
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      return next(new Problem("Session expired. Refresh the page.", "FORBIDDEN", 403));
    }
  }
  next();
});

function loadProject(req, analysed = false) {
  const p = getProject(req.briefSession.guest, req.params.pid);
  const ifMatch = req.get("If-Match");
  if (req.method !== "GET" && ifMatch !== undefined && ifMatch !== String(p.rev)) {
    throw new Problem("Newer version saved. Refresh before editing.", "CONFLICT", 409);
  }
  if (p.analysis && p.brief_version !== BRIEF_VERSION) {
    buildBrief(p);
  }
  if (analysed && !p.analysis) {
    throw new Problem("Analyse your project first.");
  }
  return p;
}

function statusPayload() {
  const fb = getFallbackStatus();
  return {
    provider: "gemini",
    configured: fb.configured ? ["gemini"] : [],
    selected: fb.configured ? getModel() : "",
    mode: fb.mode,
    fallbackReason: fb.fallbackReason,
    retryAt: fb.retryAt,
    speech: false,
    vision: false,
    attachments: [".txt", ".md", ".pdf", ".docx"],
    max_mb: MAX_UPLOAD_MB,
    demo: DEMO_MODE,
  };
}

function requireObjectBody(req) {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    throw new Problem("Invalid request. Check your input.", "BAD_REQUEST", 400);
  }
  return req.body;
}

const DEMO_TITLE = "Luna Studio website";
const DEMO_MESSAGES = [
  "We need a modern website for our design studio with a product catalogue, online ordering and online payments. Launch ASAP.",
  "Our audience is local shoppers. No user login. Our budget is ₹90,000.",
];

function createDemoProject(owner) {
  const p = createProject(owner, true);
  p.title = DEMO_TITLE;
  for (const msg of DEMO_MESSAGES) {
    addMessage(p, msg);
  }
  projectAnalysis(p);
  return saveProject(owner, p);
}

let cachedDemoPreview = null;
function getDemoPreviewData() {
  if (cachedDemoPreview) return cachedDemoPreview;
  // Run real analysis purely in-memory on a throwaway object (never persisted to store).
  const p = {
    id: "preview",
    title: DEMO_TITLE,
    user_titled: true,
    rev: 0,
    demo: true,
    sources: [],
    analysis: null,
    history: [],
    questions: [],
    changes: [],
    brief: [],
    deliverables: [],
    assistant: [],
    dismissed: [],
    hidden_outputs: [],
    memory: {},
    hints: [],
    dirty: false,
  };
  for (const msg of DEMO_MESSAGES) {
    addMessage(p, msg);
  }
  projectAnalysis(p);
  const reqs = p.analysis?.requirements || [];
  const buckets = [
    ["confirmed", "Confirmed", "circle-check"],
    ["unclear", "Unclear", "circle-help"],
    ["missing", "Missing", "circle-alert"],
    ["excluded", "Excluded", "circle-minus"],
  ];
  const sample = buckets.map(([status, label, ico]) => [
    label,
    ico,
    ...reqs.filter((r) => r.status === status).map((r) => r.title),
  ]);
  const byId = new Map(reqs.map((r) => [r.id, r]));
  const flowRels = (p.analysis?.relationships || [])
    .filter((e) => (e.type === "dependency" || e.type === "impact") && byId.has(e.source) && byId.has(e.target))
    .slice(0, 2);
  const flowNodes = [];
  for (const e of flowRels) {
    for (const id of [e.source, e.target]) {
      const title = byId.get(id)?.title;
      if (title && !flowNodes.includes(title)) flowNodes.push(title);
    }
  }
  const budgetReq = reqs.find((r) => r.area === "budget");
  const overviewText =
    p.brief?.find((b) => b.id === "overview")?.text ||
    "Create a website for local shoppers with a product catalogue, online ordering and payments.";
  const budgetText =
    (budgetReq?.evidence?.[0]?.quote || "").replace(/^.*?(₹[\d,]+).*$/, "$1") ||
    p.brief?.find((b) => b.id === "budget")?.text ||
    "";
  const pendingItems = reqs
    .filter((r) => r.status === "unclear" || r.status === "missing")
    .map((r) => r.title);
  cachedDemoPreview = {
    title: p.title,
    messages: DEMO_MESSAGES,
    sample,
    flow: flowNodes.length >= 2 ? flowNodes : ["Product catalogue", "Online ordering", "Online payments"],
    questions: (p.questions || []).slice(0, 4).map((q) => q.text),
    brief: {
      title: p.title,
      summary: `${overviewText} User login is excluded.`,
      budget: budgetText,
      pending: pendingItems.slice(0, 4).join(", "),
    },
  };
  return cachedDemoPreview;
}

// --- API Routes ---
const api = express.Router();

api.get("/settings/status", (_req, res) => {
  res.json(statusPayload());
});

api.get("/settings/models", (_req, res) => {
  const status = statusPayload();
  res.json({ ...status, models: status.configured.length ? [getModel()] : [] });
});

api.post("/settings/models", (req, res) => {
  const status = statusPayload();
  res.json({ ...status, models: status.configured.length ? [getModel()] : [] });
});

api.post("/settings/test-connection", async (_req, res, next) => {
  try {
    const result = await testConnection();
    const status = statusPayload();
    res.json({
      ...status,
      models: result.models || [],
      test_ok: Boolean(result.ok),
      test_code: result.code || "",
      test_reason: result.reason || "",
    });
  } catch (err) {
    next(err);
  }
});

api.get("/projects", (req, res) => {
  res.json({ projects: listRecentProjects(req.briefSession.guest) });
});

api.post("/projects", (req, res) => {
  const inp = requireObjectBody(req);
  const demo = inp.demo === true;
  if (demo) {
    return res.status(201).json(createDemoProject(req.briefSession.guest));
  }
  const title = validateString(inp.title !== undefined ? inp.title : "Untitled project", 100);
  const p = createProject(req.briefSession.guest, false);
  p.title = title;
  p.user_titled = inp.title !== undefined && title.trim() !== "Untitled project";
  res.status(201).json(saveProject(req.briefSession.guest, p));
});

api.get("/projects/:pid", (req, res) => {
  res.json(loadProject(req));
});

api.patch("/projects/:pid", (req, res) => {
  const p = loadProject(req);
  const inp = requireObjectBody(req);
  if ("title" in inp) {
    p.title = validateString(inp.title, 100);
    p.user_titled = true;
    if (p.analysis) buildBrief(p);
  }
  if ("dismiss" in inp) {
    const dismissId = validateString(inp.dismiss, 64);
    if (!p.dismissed.includes(dismissId)) p.dismissed.push(dismissId);
  }
  refresh(p);
  res.json(saveProject(req.briefSession.guest, p));
});

api.delete("/projects/:pid", (req, res) => {
  const p = loadProject(req);
  saveProject(req.briefSession.guest, p, true);
  res.json({ success: true });
});

api.post("/projects/:pid/messages", (req, res) => {
  const p = loadProject(req);
  const inp = requireObjectBody(req);
  let key = null;
  if (inp.hint) {
    findById(p.hints || [], inp.hint);
    const candidate = String(inp.hint).replace(/^gap_/, "");
    key = candidate in GAPS ? candidate : null;
  }
  const isSuggestion = inp.suggestion === true;
  if (isSuggestion) {
    const cleanText = validateString(inp.text, 20000).trim();
    const exists = (p.sources || []).some(
      (s) => !s.removed && s.kind === "suggestion" && (s.text || "").trim() === cleanText,
    );
    if (exists) {
      return res.status(200).json(p);
    }
  }
  addMessage(p, inp.text, isSuggestion ? "suggestion" : "message", key ? { hint: key } : {});
  res.status(201).json(saveProject(req.briefSession.guest, p));
});

api.post("/projects/:pid/attachments", upload.single("file"), (req, res) => {
  const p = loadProject(req);
  const existingFiles = (p.sources || []).filter((s) => s.filename);
  if (existingFiles.length >= 16) {
    throw new Problem("Up to 16 attachments per project, including archived sources.");
  }
  const f = req.file;
  if (!f || !f.originalname) {
    throw new Problem("Choose a file.");
  }
  if (!f.buffer || f.buffer.length === 0 || f.buffer.length > MAX_UPLOAD_MB * 1024 * 1024) {
    throw new Problem("Empty file or upload exceeds the file size limit.");
  }
  const reply = req.body?.reply === "true";
  const rawName = f.originalname.replace(/\\/g, "/").split("/").pop() || "source";
  const ext = path.extname(rawName).toLowerCase().replace(/^\./, "");
  const safeBase = path.basename(rawName, path.extname(rawName)).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 105) || "source";
  const filename = ext ? `${safeBase}.${ext}` : safeBase;

  if (["mp3", "m4a", "wav"].includes(ext)) {
    throw new Problem("Audio transcription is not configured in this runtime. Paste the transcript text instead.");
  }
  if (["png", "jpg", "jpeg", "webp"].includes(ext)) {
    throw new Problem(
      "Image and screenshot OCR is not configured in this runtime. Paste the text from the image directly into the request box.",
    );
  }
  let extracted;
  if (ext === "txt" || ext === "md") {
    extracted = extractTxtBuffer(f.buffer, ext === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8");
  } else if (ext === "docx") {
    extracted = extractDocxBuffer(f.buffer);
  } else if (ext === "pdf") {
    extracted = extractPdfBuffer(f.buffer);
  } else {
    throw new Problem(
      `Unsupported file type (.${ext || "unknown"}). Upload TXT, MD, text-based PDF, or DOCX files.`,
    );
  }
  validateString(extracted.text, 50000);

  const id = uid();
  const s = {
    id,
    filename,
    original_name: validateString(rawName, 255),
    reply,
    kind: "document",
    mime: extracted.mime,
    size: f.buffer.length,
    lines: extracted.lines,
    paragraphs: extracted.paragraphs,
    ...(extracted.pages ? { pages: extracted.pages, page_count: extracted.pages.length } : {}),
    extraction_method: extracted.method,
    rev: 1,
    versions: [],
    text: extracted.text,
    at: now(),
  };
  storeFile(id, f.buffer, s.mime, filename);
  try {
    p.sources.push(s);
    if (!reply) {
      p.dirty = true;
      refresh(p);
    }
    res.status(201).json(saveProject(req.briefSession.guest, p));
  } catch (err) {
    deleteFile(id);
    throw err;
  }
});

api.get("/projects/:pid/attachments/:aid", (req, res) => {
  const p = loadProject(req);
  const s = findById(p.sources, req.params.aid);
  if (!s.filename) throw new Problem("Item not found.", "NOT_FOUND", 404);
  const entry = getFile(s.id);
  if (!entry) throw new Problem("Item not found.", "NOT_FOUND", 404);
  res.setHeader("Content-Type", s.mime || "application/octet-stream");
  if (s.kind !== "image") {
    res.setHeader("Content-Disposition", `attachment; filename="${s.filename.replace(/"/g, "")}"`);
  }
  res.send(entry.buffer);
});

api.delete("/projects/:pid/attachments/:aid", (req, res) => {
  const p = loadProject(req);
  const s = findById(p.sources, req.params.aid);
  if (!s.filename) throw new Problem("Item not found.", "NOT_FOUND", 404);
  if (s.submitted) {
    throw new Problem("Submitted replies are preserved in history.");
  }
  s.removed = true;
  if (!s.reply) {
    p.dirty = true;
    refresh(p);
  }
  if (!p.analysis || s.reply) {
    p.sources = p.sources.filter((item) => item.id !== s.id);
    const saved = saveProject(req.briefSession.guest, p);
    deleteFile(s.id);
    return res.json(saved);
  }
  res.json(saveProject(req.briefSession.guest, p));
});

api.post("/projects/:pid/analyse", async (req, res, next) => {
  try {
    const p = loadProject(req);
    const outcome = await projectAnalysisHybrid(p, {
      getLatestRev: () => getProjectRev(req.briefSession.guest, req.params.pid),
    });
    if (outcome?.skipped_stale) {
      throw new Problem(
        "Project changed while analysis was running. Reload and retry.",
        "CONFLICT",
        409,
      );
    }
    res.json(saveProject(req.briefSession.guest, p));
  } catch (err) {
    next(err);
  }
});

api.patch("/projects/:pid/requirements/:rid", (req, res) => {
  const p = loadProject(req, true);
  const hist = editRequirement(p, findById(p.analysis.requirements, req.params.rid), requireObjectBody(req));
  const saved = saveProject(req.briefSession.guest, p);
  res.json({
    ...saved,
    last_change: hist ? { history_id: hist.id, summary: `${hist.requirement_title || "Requirement"} updated` } : null,
  });
});

api.get("/projects/:pid/requirements/:rid/impact", (req, res) => {
  const p = loadProject(req, true);
  res.json(getImpactPreview(p, req.params.rid));
});

api.post("/projects/:pid/conflicts/:rid/preview", (req, res) => {
  const p = loadProject(req, true);
  res.json(planConflictResolution(p, findById(p.analysis.requirements, req.params.rid), requireObjectBody(req)));
});

api.post("/projects/:pid/conflicts/:rid/resolve", (req, res) => {
  const p = loadProject(req, true);
  const result = resolveConflict(p, findById(p.analysis.requirements, req.params.rid), requireObjectBody(req));
  const topHist = (p.history || []).find((h) => h.type === "conflict_resolution");
  const saved = saveProject(req.briefSession.guest, p);
  res.json({
    ...saved,
    last_change: !result.kept_open && topHist ? { history_id: topHist.id, summary: `Conflict resolved: ${result.label || topHist.requirement_title}` } : null,
  });
});

api.post("/projects/:pid/history/:hid/undo", (req, res) => {
  const p = loadProject(req, true);
  const inp = requireObjectBody(req);
  const undoEntry = undoHistoryEntry(p, req.params.hid, { confirm_overwrite: inp.confirm_overwrite === true });
  const saved = saveProject(req.briefSession.guest, p);
  res.json({
    ...saved,
    undo_entry: undoEntry,
    last_change: { history_id: undoEntry.id, redo_available: true, summary: `Undid change to ${undoEntry.requirement_title}` },
  });
});

api.post("/projects/:pid/history/:hid/redo", (req, res) => {
  const p = loadProject(req, true);
  const inp = requireObjectBody(req);
  const redoEntry = redoHistoryEntry(p, req.params.hid, { confirm_overwrite: inp.confirm_overwrite === true });
  const saved = saveProject(req.briefSession.guest, p);
  res.json({
    ...saved,
    redo_entry: redoEntry,
    last_change: { history_id: redoEntry.id, summary: `Reapplied change to ${redoEntry.requirement_title}` },
  });
});

api.post("/projects/:pid/questions/reopen-all", (req, res) => {
  const p = loadProject(req, true);
  const reopened_count = reopenAllQuestions(p);
  const saved = saveProject(req.briefSession.guest, p);
  res.json({ ...saved, reopened_count });
});

const handleQuestion = async (req, res, next) => {
  try {
    const p = loadProject(req, true);
    const inp = requireObjectBody(req);
    const q = findById(p.questions, req.params.qid);
    const op = inp.action;
    if (op === "simplify" || op === "regenerate") {
      const r = (p.analysis.requirements || []).find((item) => item.id === q.related) || {
        title: "this requirement",
        area: "scope",
        description: q.reason || q.text,
      };
      let updatedText = "";
      if (canTryGemini(p)) {
        const aiResult = await rewriteQuestionWithGemini(q.text, r, op);
        if (aiResult.ok && preservesQuestionMeaning(q.text, aiResult.text)) {
          updatedText = aiResult.text;
        }
      }
      if (!updatedText) {
        if (op === "regenerate" && q.text !== q.original && q.original) {
          updatedText = q.original;
        } else {
          updatedText = simplifyQuestionSafely(q.text, r, op);
        }
      }
      q.text = updatedText;
    }
    if ("text" in inp) q.text = validateString(inp.text, 2000);
    if ("status" in inp) {
      updateQuestionStatus(p, q, inp);
    }
    buildBrief(p);
    res.json(saveProject(req.briefSession.guest, p));
  } catch (err) {
    next(err);
  }
};
api.patch("/projects/:pid/questions/:qid", handleQuestion);
api.post("/projects/:pid/questions/:qid", handleQuestion);

api.post("/projects/:pid/questions/:qid/answer", async (req, res, next) => {
  try {
    const p = loadProject(req, true);
    const inp = requireObjectBody(req);
    const q = findById(p.questions, req.params.qid);
    const answer_result = await submitQuestionAnswerHybrid(p, q, inp.text);
    const saved = saveProject(req.briefSession.guest, p);
    res.json({ ...saved, answer_result });
  } catch (err) {
    next(err);
  }
});

api.post("/projects/:pid/clarifications", async (req, res, next) => {
  try {
    const p = loadProject(req, true);
    const inp = requireObjectBody(req);
    const pendingReplies = (p.sources || []).filter((s) => s.reply && !s.submitted && !s.removed);
    if (inp.question_id && inp.text && pendingReplies.length === 0) {
      const q = findById(p.questions, inp.question_id);
      const answer_result = await submitQuestionAnswerHybrid(p, q, inp.text);
      const saved = saveProject(req.briefSession.guest, p);
      return res.json({ ...saved, answer_result });
    }
    const sources = [...pendingReplies];
    if (inp.text) {
      const meta = { reply: true };
      if (inp.question_id) {
        const q = findById(p.questions, inp.question_id);
        meta.question = q.id;
        meta.related_req = q.related || "";
      } else if (inp.hint) {
        meta.hint = String(inp.hint);
      }
      sources.push(addMessage(p, inp.text, "client reply", meta));
    }
    const created = await proposalsHybrid(p, sources);
    const saved = saveProject(req.briefSession.guest, p);
    res.json(inp.question_id ? { ...saved, answer_result: { proposal_created: created.length > 0, proposals: created, reply_classification: created[0]?.reply_classification || "does_not_answer" } } : saved);
  } catch (err) {
    next(err);
  }
});

api.post("/projects/:pid/changes/:cid/:action", (req, res) => {
  const { action } = req.params;
  if (action !== "approve" && action !== "reject") {
    throw new Problem("We couldn’t find that page or project.", "NOT_FOUND", 404);
  }
  const p = loadProject(req, true);
  const change = findById(p.changes, req.params.cid);
  const hist = decide(p, change, action === "approve", requireObjectBody(req));
  const saved = saveProject(req.briefSession.guest, p);
  const summary =
    action === "approve" && hist
      ? `${change.title} updated${change.applied ? ` to ${String(change.applied).replace(/[.]+$/, "").slice(0, 48)}` : ""}`
      : null;
  res.json({
    ...saved,
    last_change: action === "approve" && hist ? { history_id: hist.id, summary } : null,
  });
});

api.patch("/projects/:pid/brief", (req, res) => {
  const p = loadProject(req, true);
  const body = requireObjectBody(req);
  const sections = body.sections || {};
  if (!sections || typeof sections !== "object" || Array.isArray(sections)) {
    throw new Problem("Invalid request. Check your input.", "BAD_REQUEST", 400);
  }
  if ("instruction" in sections && sections.instruction === null) {
    buildBrief(p);
  }
  const mode = body.mode === "draft" ? "draft" : "explicit";
  let titleChanged = false;
  for (const [key, value] of Object.entries(sections)) {
    const resEdit = applyBriefSectionEdit(p, key, value, { mode, auto_sync_unambiguous: body.auto_sync_unambiguous });
    if (resEdit.titleChanged) titleChanged = true;
  }
  if (titleChanged && p.analysis) {
    refresh(p);
  }
  const savedProject = saveProject(req.briefSession.guest, p);
  savedProject.sync_status = computeBriefSyncStatus(savedProject);
  res.json(savedProject);
});

api.post("/projects/:pid/brief/reconcile", (req, res) => {
  const p = loadProject(req, true);
  const body = requireObjectBody(req);
  const key = validateString(body.section_id || "", 40);
  reconcileBriefSectionFacts(p, key, body);
  const savedProject = saveProject(req.briefSession.guest, p);
  savedProject.sync_status = computeBriefSyncStatus(savedProject);
  res.json(savedProject);
});

api.get("/projects/:pid/brief/check", (req, res) => {
  const p = loadProject(req, true);
  res.json(checkBrief(p));
});

api.post("/projects/:pid/brief/rewrite", async (req, res, next) => {
  try {
    const p = loadProject(req, true);
    const section = findById(p.brief, requireObjectBody(req).id);
    if (!canTryGemini(p)) {
      return res.json({
        text: section.text,
        keptOriginal: true,
        requiresAi: true,
        reason: "Automatic polish is unavailable without a live AI connection. Your original text was preserved — you can edit it directly or compare with the generated version.",
      });
    }
    if (section.id === "request" || section.id === "references") {
      return res.json({ text: section.text, keptOriginal: true, reason: "Original evidence cannot be rewritten." });
    }
    const approved = (p.analysis.requirements || []).filter((r) =>
      r.status === "confirmed" || r.status === "excluded",
    );
    const aiResult = await rewriteSectionWithGemini(section, approved);
    if (!aiResult.ok) {
      return res.json({
        text: section.text,
        keptOriginal: true,
        requiresAi: true,
        reason: "Automatic polish could not be completed right now. Your original text was preserved — you can edit it directly or try again later.",
      });
    }
    const safety = checkRewriteSafety(section.text, aiResult.text, section.id);
    if (!safety.ok) {
      return res.json({
        text: section.text,
        keptOriginal: true,
        review_required: true,
        candidate: aiResult.text,
        reason: safety.reason,
      });
    }
    res.json({ text: aiResult.text, engine_mode: "gemini" });
  } catch (err) {
    next(err);
  }
});

api.post("/projects/:pid/deliverables", (req, res) => {
  const p = loadProject(req, true);
  if ((p.deliverables || []).length >= 100) {
    throw new Problem("Checklist is full.");
  }
  const inp = requireObjectBody(req);
  const d = {
    id: "d" + uid(),
    status: "proposed",
    description: "",
    related: "",
    done: false,
    title: validateString(inp.title, 180),
  };
  if ("description" in inp) d.description = validateString(inp.description, 4000, true);
  if ("related" in inp) {
    if (inp.related) findById(p.analysis.requirements, inp.related);
    d.related = inp.related;
  }
  if ("status" in inp) {
    if (!["confirmed", "proposed", "pending"].includes(inp.status)) {
      throw new Problem("Invalid request. Check your input.", "BAD_REQUEST", 400);
    }
    d.status = inp.status;
  }
  if ("done" in inp) {
    if (typeof inp.done !== "boolean") {
      throw new Problem("Invalid request. Check your input.", "BAD_REQUEST", 400);
    }
    d.done = inp.done;
  }
  d.manual = true;
  p.deliverables.push(d);
  const hist = recordDeliverableHistory(p, null, d, "deliverable_add", `Added deliverable: ${d.title}`);
  recompute(p);
  const saved = saveProject(req.briefSession.guest, p);
  res.json({
    ...saved,
    last_change: { history_id: hist.id, summary: `Added deliverable “${d.title}”` },
  });
});

api.patch("/projects/:pid/deliverables/:did", (req, res) => {
  const p = loadProject(req, true);
  const d = findById(p.deliverables, req.params.did);
  const beforeDeliv = structuredClone(d);
  const inp = requireObjectBody(req);
  if ("title" in inp) d.title = validateString(inp.title, 180);
  if ("description" in inp) d.description = validateString(inp.description, 4000, true);
  if ("related" in inp) {
    if (inp.related) findById(p.analysis.requirements, inp.related);
    if (inp.related !== d.related) {
      p.analysis.relationships = (p.analysis.relationships || []).filter(
        (e) => !(e.target === d.id && e.type === "delivery"),
      );
    }
    d.related = inp.related;
  }
  if ("status" in inp) {
    if (!["confirmed", "proposed", "pending"].includes(inp.status)) {
      throw new Problem("Invalid request. Check your input.", "BAD_REQUEST", 400);
    }
    d.status = inp.status;
  }
  if ("done" in inp) {
    if (typeof inp.done !== "boolean") {
      throw new Problem("Invalid request. Check your input.", "BAD_REQUEST", 400);
    }
    d.done = inp.done;
  }
  let hist = null;
  if (Object.keys(inp).some((k) => k !== "done")) {
    d.manual = true;
    hist = recordDeliverableHistory(p, beforeDeliv, d, "deliverable_edit", `Updated deliverable: ${d.title}`);
  }
  recompute(p);
  const saved = saveProject(req.briefSession.guest, p);
  res.json({
    ...saved,
    ...(hist ? { last_change: { history_id: hist.id, summary: `Updated deliverable “${d.title}”` } } : {}),
  });
});

api.delete("/projects/:pid/deliverables/:did", (req, res) => {
  const p = loadProject(req, true);
  const d = findById(p.deliverables, req.params.did);
  const beforeDeliv = structuredClone(d);
  p.deliverables = p.deliverables.filter((x) => x.id !== d.id);
  if (!p.hidden_outputs) p.hidden_outputs = [];
  p.hidden_outputs.push(d.id);
  const hist = recordDeliverableHistory(p, beforeDeliv, null, "deliverable_remove", `Removed deliverable: ${d.title}`);
  recompute(p);
  const saved = saveProject(req.briefSession.guest, p);
  res.json({
    ...saved,
    last_change: { history_id: hist.id, summary: `Removed deliverable “${d.title}”` },
  });
});

api.get("/projects/:pid/assistant/suggestions", (req, res) => {
  const p = loadProject(req);
  res.json({ prompts: getAssistantSuggestions(p) });
});

api.post("/projects/:pid/assistant", async (req, res, next) => {
  try {
    const p = loadProject(req);
    const inp = requireObjectBody(req);
    const text = validateString(inp.text, 2000);
    const tab = validateString(inp.tab || "request", 30);
    const result = await helperHybrid(p, text, tab);
    p.assistant.push({
      text,
      answer: result.answer,
      details: result.details || "",
      references: result.references || [],
      proposal_hint: result.proposal_hint || null,
      checked_rev: result.checked_rev ?? p.rev ?? 0,
      topic: Array.isArray(result.topic) ? result.topic : [],
      at: now(),
    });
    res.json(saveProject(req.briefSession.guest, p));
  } catch (err) {
    next(err);
  }
});

api.get("/projects/:pid/export/snapshot", (req, res) => {
  const p = loadProject(req, true);
  if (p.analysis && (!(p.brief || []).length || (typeof p.rev === "number" && p.brief_rev !== p.rev))) {
    buildBrief(p);
  }
  const includeNotes = req.query.include_notes === "1";
  const draftMode = req.query.draft_mode === "generated" ? "generated" : "current";
  const snapshot = buildExportSnapshot(p, { includeNotes, draftMode });
  res.setHeader("X-Brief-Revision", String(p.rev));
  res.setHeader("X-Brief-Sync", snapshot.sync_status.synchronized ? "synced" : "unsynced");
  res.setHeader("X-Brief-Check", snapshot.draft_info?.ready ? "ready" : "draft");
  res.setHeader("X-Brief-Issues", String(snapshot.draft_info?.issue_count ?? 0));
  res.json(snapshot);
});

api.get("/projects/:pid/export/:fmt", async (req, res, next) => {
  try {
    const p = loadProject(req, true);
    const { fmt } = req.params;
    if (fmt !== "pdf" && fmt !== "docx") {
      throw new Problem("We couldn’t find that page or project.", "NOT_FOUND", 404);
    }
    if (p.analysis && (!(p.brief || []).length || (typeof p.rev === "number" && p.brief_rev !== p.rev))) {
      buildBrief(p);
    }
    const notes = req.query.include_notes === "1";
    const draftMode = req.query.draft_mode === "generated" ? "generated" : "current";
    const snapshot = buildExportSnapshot(p, { includeNotes: notes, draftMode });
    const buffer =
      fmt === "pdf" ? await exportPdf(p, notes, draftMode) : await exportDocx(p, notes, draftMode);
    const mime =
      fmt === "pdf"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    res.setHeader("Content-Type", mime);
    res.setHeader("X-Brief-Revision", String(p.rev));
    res.setHeader("X-Brief-Sync", snapshot.sync_status.synchronized ? "synced" : "unsynced");
    res.setHeader("X-Brief-Check", snapshot.draft_info?.ready ? "ready" : "draft");
    res.setHeader("X-Brief-Issues", String(snapshot.draft_info?.issue_count ?? 0));
    res.setHeader("Content-Disposition", `attachment; filename="BriefReady-${p.id.slice(0, 6)}.${fmt}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

api.get("/projects/:pid/:part", (req, res) => {
  const p = loadProject(req, true);
  const { part } = req.params;
  if (part === "requirements" || part === "relationships") {
    return res.json({ [part]: p.analysis[part] });
  }
  if (["questions", "history", "deliverables", "brief"].includes(part)) {
    return res.json({ [part]: p[part] });
  }
  throw new Problem("We couldn’t find that page or project.", "NOT_FOUND", 404);
});

app.use("/api", api);

// --- Page Routes ---
const VALID_TABS = new Set(["request", "review", "relationships", "clarify", "brief"]);

app.get("/", (_req, res) => {
  res.render("landing", { demoPreview: getDemoPreviewData() });
});

app.get("/workspace", (_req, res) => {
  res.render("workspace");
});

app.get("/workspace/:pid", (req, res) => {
  try {
    getProject(req.briefSession.guest, req.params.pid);
    res.render("workspace");
  } catch {
    res.redirect(302, "/workspace");
  }
});

app.get("/workspace/:pid/:tab", (req, res) => {
  try {
    getProject(req.briefSession.guest, req.params.pid);
    if (!VALID_TABS.has(req.params.tab)) {
      return res.redirect(302, `/workspace/${encodeURIComponent(req.params.pid)}/request`);
    }
    res.render("workspace");
  } catch {
    res.redirect(302, "/workspace");
  }
});

// 404 handler — keep JSON 404 for API/assets, redirect unknown page visits gracefully home
app.use((req, res, next) => {
  if (
    req.method === "GET" &&
    !req.path.startsWith("/api/") &&
    !req.path.startsWith("/assets/") &&
    !req.path.startsWith("/static/") &&
    req.accepts("html")
  ) {
    return res.redirect(302, req.path.startsWith("/workspace") ? "/workspace" : "/");
  }
  next(new Problem("We couldn’t find that page or project.", "NOT_FOUND", 404));
});

// Error handler
app.use((err, req, res, _next) => {
  let status = 500;
  let code = "SERVER_ERROR";
  let message = "Something went wrong. Retry in a moment.";
  if (err instanceof Problem) {
    status = err.status;
    code = err.code;
    message = err.message;
  } else if (err?.code === "LIMIT_FILE_SIZE" || err?.type === "entity.too.large") {
    status = 413;
    code = "PAYLOAD_TOO_LARGE";
    message = "Request too large. Use a smaller file or shorter message.";
  } else if (err?.type === "entity.parse.failed") {
    status = 400;
    code = "BAD_REQUEST";
    message = "Invalid request. Check your input.";
  } else {
    console.error("[BriefReady]", err?.message || err);
  }
  if (req.path.startsWith("/api/")) {
    const error = { code, message };
    if (err instanceof Problem && err.details) error.details = err.details;
    return res.status(status).json({ success: false, error });
  }
  res.status(status).render("error", { status, message });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`BriefReady running on http://0.0.0.0:${PORT}`);
});
