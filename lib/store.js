import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { hasExplicitNegation } from "./evidence.js";

export class Problem extends Error {
  constructor(message, code = "INVALID_INPUT", status = 422, details = null) {
    super(message);
    this.message = message;
    this.code = code;
    this.status = status;
    if (details) this.details = details;
  }
}

export function uid() {
  return crypto.randomUUID().replace(/-/g, "");
}

export function now() {
  return new Date().toISOString();
}

export function validateString(v, maxlen = 4000, optional = false) {
  if (typeof v !== "string") {
    throw new Problem(`Enter valid text up to ${maxlen.toLocaleString("en-US")} characters.`, "BAD_REQUEST", 400);
  }
  if (!optional && !v.trim()) {
    throw new Problem(`Enter valid text up to ${maxlen.toLocaleString("en-US")} characters.`, "BAD_REQUEST", 400);
  }
  if (v.length > maxlen) {
    throw new Problem(`Enter valid text up to ${maxlen.toLocaleString("en-US")} characters.`, "BAD_REQUEST", 400);
  }
  for (let i = 0; i < v.length; i++) {
    const code = v.charCodeAt(i);
    if (code < 32 && code !== 10 && code !== 9 && code !== 13) {
      throw new Problem(`Enter valid text up to ${maxlen.toLocaleString("en-US")} characters.`, "BAD_REQUEST", 400);
    }
  }
  return v;
}

export function findById(items, key) {
  const found = (items || []).find((item) => item.id === key);
  if (!found) {
    throw new Problem("Item not found.", "NOT_FOUND", 404);
  }
  return found;
}

// Durable atomic JSON file store (survives server restarts; set DATA_DIR=memory for ephemeral mode).
const DATA_DIR = String(process.env.DATA_DIR || "").trim();
const USE_DISK = DATA_DIR.toLowerCase() !== "memory";
const STORE_ROOT = USE_DISK ? (DATA_DIR || path.join(process.cwd(), ".data")) : "";
const STORE_FILE = USE_DISK ? path.join(STORE_ROOT, "briefready-store.json") : "";
const FILES_DIR = USE_DISK ? path.join(STORE_ROOT, "files") : "";

const sessions = new Map();
const projects = new Map(); // id -> { owner, title, updated, rev, data }
const files = new Map(); // attachmentId -> { buffer, mime, filename }

function safeFileId(id) {
  return String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
}

let storeDirsReady = false;
function ensureStoreDirs() {
  if (!USE_DISK || storeDirsReady) return;
  fs.mkdirSync(FILES_DIR, { recursive: true });
  storeDirsReady = true;
}

let persistSeq = 0;
function persistStore() {
  if (!USE_DISK) return;
  try {
    ensureStoreDirs();
    const payload = {
      version: 1,
      sessions: [...sessions.entries()],
      projects: [...projects.entries()],
      files: [...files.entries()].map(([id, meta]) => [
        id,
        { mime: meta.mime, filename: meta.filename },
      ]),
    };
    const tmp = `${STORE_FILE}.${process.pid}.${Date.now()}.${++persistSeq}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), "utf8");
    fs.renameSync(tmp, STORE_FILE);
  } catch {
    // Keep serving from memory if the filesystem is temporarily read-only.
  }
}

export function reloadStoreFromDisk() {
  if (!USE_DISK || !fs.existsSync(STORE_FILE)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
    sessions.clear();
    projects.clear();
    files.clear();
    for (const [id, sess] of Array.isArray(raw.sessions) ? raw.sessions : []) {
      if (id && sess) sessions.set(id, sess);
    }
    for (const [id, row] of Array.isArray(raw.projects) ? raw.projects : []) {
      if (id && row?.data) projects.set(id, row);
    }
    for (const [id, meta] of Array.isArray(raw.files) ? raw.files : []) {
      const fpath = path.join(FILES_DIR, safeFileId(id));
      if (id && meta && fs.existsSync(fpath)) {
        files.set(id, { buffer: fs.readFileSync(fpath), mime: meta.mime, filename: meta.filename });
      }
    }
    const activeOwners = new Set();
    for (const row of projects.values()) {
      if (row?.owner) activeOwners.add(row.owner);
    }
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const [id, sess] of sessions.entries()) {
      if (!activeOwners.has(sess.guest) && (sess.createdAt || 0) < cutoff) {
        sessions.delete(id);
      }
    }
    return true;
  } catch {
    return false;
  }
}

reloadStoreFromDisk();

export function hasSession(sessionId) {
  return Boolean(sessionId && sessions.has(sessionId));
}

export function getOrCreateSession(sessionId) {
  if (sessionId && sessions.has(sessionId)) {
    return { id: sessionId, session: sessions.get(sessionId), isNew: false };
  }
  const id = uid();
  const session = {
    guest: uid(),
    csrf: crypto.randomBytes(32).toString("hex"),
    provider: "",
    model: "",
    usable: [],
    createdAt: Date.now(),
  };
  sessions.set(id, session);
  persistStore();
  return { id, session, isNew: true };
}

export function listRecentProjects(owner) {
  const out = [];
  for (const row of projects.values()) {
    if (row.owner === owner) {
      out.push({ id: row.data.id, title: row.title, updated: row.updated });
    }
  }
  out.sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
  return out;
}

export function normalizeLegacyProject(raw) {
  const p = structuredClone(raw);
  if (typeof p.title !== "string" || !p.title.trim()) p.title = "Untitled project";
  if (typeof p.rev !== "number" || !Number.isFinite(p.rev)) p.rev = 0;
  p.demo = Boolean(p.demo);
  if (typeof p.user_titled !== "boolean") p.user_titled = false;
  p.sources = Array.isArray(p.sources)
    ? p.sources.map((s) => ({
        ...s,
        id: s.id || uid(),
        kind: s.kind || "message",
        text: typeof s.text === "string" ? s.text : "",
        at: s.at || now(),
        rev: typeof s.rev === "number" ? s.rev : 1,
        versions: Array.isArray(s.versions) ? s.versions : [],
      }))
    : [];
  p.history = Array.isArray(p.history) ? p.history : [];
  p.questions = Array.isArray(p.questions) ? p.questions : [];
  p.changes = Array.isArray(p.changes) ? p.changes : [];
  p.brief = Array.isArray(p.brief) ? p.brief : [];
  p.deliverables = Array.isArray(p.deliverables)
    ? p.deliverables.map((d) => ({
        ...d,
        id: d.id || "d" + uid(),
        status: d.status || "proposed",
        description: typeof d.description === "string" ? d.description : "",
        related: typeof d.related === "string" ? d.related : "",
        done: Boolean(d.done),
      }))
    : [];
  p.assistant = Array.isArray(p.assistant) ? p.assistant : [];
  p.dismissed = Array.isArray(p.dismissed) ? p.dismissed : [];
  p.hidden_outputs = Array.isArray(p.hidden_outputs) ? p.hidden_outputs : [];
  p.memory = p.memory && typeof p.memory === "object" ? p.memory : {};
  p.hints = Array.isArray(p.hints) ? p.hints : [];
  p.dirty = Boolean(p.dirty);
  if (p.analysis && typeof p.analysis === "object") {
    p.analysis.requirements = Array.isArray(p.analysis.requirements)
      ? p.analysis.requirements.map((r) => {
          const evs = Array.isArray(r.evidence) ? r.evidence : [];
          const nextReq = {
            ...r,
            evidence: evs,
            rev: typeof r.rev === "number" ? r.rev : 1,
          };
          if (
            nextReq.status === "excluded" &&
            !nextReq.manual &&
            !nextReq.approved &&
            !nextReq.exclusion_summary &&
            !nextReq.legacy_exclusion_review
          ) {
            const combined = `${nextReq.description || ""} ${evs.map((e) => e?.quote || "").join(" ")}`;
            if (!hasExplicitNegation(combined)) {
              nextReq.legacy_exclusion_review = true;
              nextReq.needs_review = true;
              nextReq.review_reason =
                "Legacy exclusion wording lacks explicit negation. Confirm whether this was ruled out or was a rejected alternative.";
            }
          }
          return nextReq;
        })
      : [];
    p.analysis.relationships = Array.isArray(p.analysis.relationships) ? p.analysis.relationships : [];
    p.analysis.perspectives = Array.isArray(p.analysis.perspectives) ? p.analysis.perspectives : [];
    p.analysis.paragraphs = Array.isArray(p.analysis.paragraphs) ? p.analysis.paragraphs : [];
    p.analysis.areas = p.analysis.areas && typeof p.analysis.areas === "object" ? p.analysis.areas : {};
    if (typeof p.analysis.effective_rev !== "number") p.analysis.effective_rev = p.rev;
  } else {
    p.analysis = null;
  }
  if (typeof p.effective_rev !== "number") p.effective_rev = p.rev;
  if (typeof p.brief_rev !== "number") p.brief_rev = p.rev;
  return p;
}

export function createProject(owner, demo = false) {
  if (listRecentProjects(owner).length >= 60) {
    throw new Problem("Project limit reached. Delete a project to continue.", "UNPROCESSABLE_ENTITY", 422);
  }
  const id = uid();
  const p = {
    id,
    title: "Untitled project",
    user_titled: false,
    rev: 0,
    demo: Boolean(demo),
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
  projects.set(id, {
    owner,
    title: p.title,
    updated: now(),
    rev: 0,
    data: structuredClone(p),
  });
  persistStore();
  return p;
}

export function getProjectRev(owner, pid) {
  const row = projects.get(pid);
  if (!row || row.owner !== owner) return null;
  return row.rev;
}

export function getProject(owner, pid) {
  const row = projects.get(pid);
  if (!row || row.owner !== owner) {
    throw new Problem("We couldn’t find that page or project.", "NOT_FOUND", 404);
  }
  return normalizeLegacyProject(row.data);
}

export function saveProject(owner, p, remove = false) {
  const row = projects.get(p.id);
  const expectedRev = p.rev;
  if (!row || row.owner !== owner || row.rev !== expectedRev) {
    throw new Problem("Project changed in another window. Reload before saving again.", "CONFLICT", 409);
  }
  if (remove) {
    projects.delete(p.id);
    for (const s of p.sources || []) {
      if (s.filename) deleteFile(s.id);
    }
    persistStore();
    return p;
  }
  const next = structuredClone(p);
  next.rev = expectedRev + 1;
  next.effective_rev = next.rev;
  if (next.analysis && typeof next.analysis === "object") {
    next.analysis.effective_rev = next.rev;
  }
  next.brief_rev = next.rev;
  const serialized = JSON.stringify(next);
  if (Buffer.byteLength(serialized, "utf8") > 6_000_000) {
    throw new Problem(
      "Project storage limit reached. Shorten the request or start another project.",
      "UNPROCESSABLE_ENTITY",
      422,
    );
  }
  projects.set(p.id, {
    owner,
    title: next.title,
    updated: now(),
    rev: next.rev,
    data: next,
  });
  persistStore();
  return structuredClone(next);
}

export function storeFile(id, buffer, mime, filename) {
  files.set(id, { buffer, mime, filename });
  if (USE_DISK) {
    try {
      ensureStoreDirs();
      fs.writeFileSync(path.join(FILES_DIR, safeFileId(id)), buffer);
    } catch {
      // Fall back to in-memory copy if write fails.
    }
  }
  persistStore();
}

export function getFile(id) {
  return files.get(id) || null;
}

export function deleteFile(id) {
  files.delete(id);
  if (USE_DISK) {
    try {
      const fpath = path.join(FILES_DIR, safeFileId(id));
      if (fs.existsSync(fpath)) fs.unlinkSync(fpath);
    } catch {
      // Ignore cleanup errors on delete.
    }
  }
  persistStore();
}
