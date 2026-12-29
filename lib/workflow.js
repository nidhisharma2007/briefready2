import { GAPS, analyse, analyseHybrid, buildRolePerspectives, computeReadiness, guides, memory, offline } from "./analysis.js";
import { context, recheckEditedSupport, verify } from "./evidence.js";
import {
  analyseWithGemini,
  assistantWithGemini,
  canTryGemini,
  proposeWithGemini,
} from "./gemini.js";
import {
  buildBrief,
  computeBriefSyncStatus,
  deriveActiveDeliverables,
  detectBriefSectionFactChanges,
  formatExclusionText,
  getConflictBlockedIds,
  getDeliverableSupersededReason,
  getSupportingReqIds,
} from "./proposal.js";
import { Problem, findById, now, uid, validateString } from "./store.js";

const PRIORITIES = { high: 0, medium: 1, low: 2 };

export function refresh(p) {
  const [mem, hints] = memory(p);
  p.memory = mem;
  p.hints = hints;
}

export function addMessage(p, text, kind = "message", meta = {}) {
  validateString(text, 20000);
  const used = (p.sources || [])
    .filter((v) => !v.removed)
    .reduce((acc, v) => acc + (v.text || "").length, 0);
  if (used + text.length > 160000) {
    throw new Problem("Project text limit reached.");
  }
  const s = {
    id: uid(),
    kind,
    text,
    at: now(),
    rev: 1,
    versions: [],
    ...meta,
  };
  p.sources.push(s);
  if (
    !s.reply &&
    !["suggestion", "assistant_question", "assistant", "approval", "editor decision", "interpretation"].includes(kind)
  ) {
    p.dirty = true;
    refresh(p);
  }
  return s;
}

function computeAffectedIds(p, reqId) {
  const affected = new Set([reqId]);
  const a = p.analysis || {};
  for (const edge of a.relationships || []) {
    if (edge.source === reqId) affected.add(edge.target);
    if (edge.target === reqId) affected.add(edge.source);
  }
  for (const d of p.deliverables || []) {
    if (getSupportingReqIds(d).includes(reqId)) affected.add(d.id);
  }
  return [...affected];
}

function diffRequirementFields(oldReq, newReq) {
  if (!oldReq) return ["created"];
  const keys = ["title", "description", "status", "area", "priority", "polarity", "conditions", "normalized"];
  return keys.filter((k) => JSON.stringify(oldReq[k]) !== JSON.stringify(newReq[k]));
}

function addHistory(p, oldReq, newReq, reason, action, meta = {}) {
  const statusMap = {
    approval: "approved",
    reject: "rejected",
    restore: "restored",
    undo: "undone",
    redo: "redone",
    conflict: "conflict_flagged",
    analysis: "updated",
    edit: "edited",
    deliverable_add: "added",
    deliverable_remove: "removed",
    deliverable_edit: "edited",
    question_status: "updated",
    brief_edit: "edited",
  };
  const entry = {
    id: uid(),
    requirement: newReq.id,
    requirement_title: newReq.title || oldReq?.title || newReq.id,
    before: oldReq ? structuredClone(oldReq) : null,
    after: structuredClone(newReq),
    at: now(),
    reason,
    type: action,
    decision_status: meta.decision_status || statusMap[action] || "recorded",
    changed_fields: meta.changed_fields || diffRequirementFields(oldReq, newReq),
    affected: meta.affected || computeAffectedIds(p, newReq.id),
    restored_from: meta.restored_from || null,
    source: meta.source || newReq.evidence || [],
    ...(meta.proposal_id ? { proposal_id: meta.proposal_id } : {}),
    ...(meta.question_id ? { question_id: meta.question_id } : {}),
    ...(meta.entity ? { entity: meta.entity } : {}),
    ...(meta.undone_entry ? { undone_entry: meta.undone_entry } : {}),
    ...(meta.redone_entry ? { redone_entry: meta.redone_entry } : {}),
    ...(meta.side_snapshots ? { side_snapshots: meta.side_snapshots } : {}),
    ...(meta.resolution ? { resolution: meta.resolution } : {}),
    ...(meta.summary ? { summary: meta.summary } : {}),
  };
  p.history.unshift(entry);
  return entry;
}

function readableSourceLabel(p, sourceId) {
  if (!sourceId) return "Client reply";
  const src = (p.sources || []).find((s) => s.id === sourceId);
  if (!src) return "Client reply";
  if (src.original_name || src.filename) return src.original_name || src.filename;
  if (src.kind === "editor decision") return "Editor decision";
  if (src.kind === "approval") return "Approved client reply";
  return src.reply ? "Client reply" : src.kind || "Project source";
}

function appendQuestionHistory(p, q, event, data = {}) {
  if (!q) return null;
  if (!Array.isArray(q.history)) q.history = [];
  const req = q.related ? (p.analysis?.requirements || []).find((r) => r.id === q.related) : null;
  const entry = {
    id: uid(),
    at: now(),
    event,
    question_text: data.question_text ?? q.text ?? "",
    answer_text: data.answer_text ?? "",
    source_id: data.source_id || "",
    source_label: data.source_label || readableSourceLabel(p, data.source_id),
    linked_req_id: q.related || "",
    linked_req_title: req?.title || data.linked_req_title || "",
    interpretation: data.interpretation || "",
    previous_value: data.previous_value ?? (req?.description || "Not specified"),
    proposed_value: data.proposed_value ?? "",
    user_edit: data.user_edit ?? "",
    decision: data.decision || event,
    proposal_id: data.proposal_id || "",
    history_id: data.history_id || "",
  };
  q.history.push(entry);
  return entry;
}

function normScopePart(val) {
  return String(val || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function isSpecificCondition(val) {
  const s = normScopePart(val);
  return Boolean(s) && !/^(?:exclusive constraint|optional|nice to have)/.test(s);
}

function sameScope(a, b) {
  const pa = normScopePart(a?.phase);
  const pb = normScopePart(b?.phase);
  if (pa !== pb) return false;
  const ra = normScopePart(a?.role);
  const rb = normScopePart(b?.role);
  if (ra !== rb) return false;
  const ca = isSpecificCondition(a?.conditions) ? normScopePart(a.conditions) : "";
  const cb = isSpecificCondition(b?.conditions) ? normScopePart(b.conditions) : "";
  if (ca && cb && ca !== cb) return false;
  return true;
}

function evidencePairKey(ev) {
  if (!ev || !ev.source) return "";
  return `${ev.source}\0${String(ev.quote || "").trim()}`;
}

function collectSupersededEvidence(p, reqId) {
  const superseded = new Set();
  for (const h of p.history || []) {
    if (!h) continue;
    const touchesReq =
      h.requirement === reqId ||
      h.side_snapshots?.a?.id === reqId ||
      h.side_snapshots?.b?.id === reqId;
    if (!touchesReq) continue;
    if (["approval", "edit", "conflict_resolution", "reject"].includes(h.type)) {
      for (const ev of h.before?.evidence || []) {
        const k = evidencePairKey(ev);
        if (k) superseded.add(k);
      }
      if (h.side_snapshots?.a?.id === reqId) {
        for (const ev of h.side_snapshots.a.evidence || []) {
          const k = evidencePairKey(ev);
          if (k) superseded.add(k);
        }
      }
      if (h.side_snapshots?.b?.id === reqId) {
        for (const ev of h.side_snapshots.b.evidence || []) {
          const k = evidencePairKey(ev);
          if (k) superseded.add(k);
        }
      }
    }
  }
  for (const ch of p.changes || []) {
    if (ch.decision === "rejected" && ch.related === reqId && ch.evidence) {
      const k = evidencePairKey(ch.evidence);
      if (k) superseded.add(k);
    }
  }
  return superseded;
}

function isProtectedDecision(p, old) {
  if (!old) return false;
  if (old.manual || old.approved || old.status === "rejected" || old.kept) return true;
  return (p.history || []).some(
    (h) => h.requirement === old.id && ["approval", "edit", "restore", "conflict_resolution"].includes(h.type),
  );
}

function applyAnalysis(p, a) {
  if (!p.user_titled && p.title === "Untitled project") {
    p.title = a.title.slice(0, 100);
  }
  const prev = {};
  for (const r of (p.analysis && p.analysis.requirements) || []) prev[r.id] = r;

  const aliases = {};
  const activeIds = new Set((p.sources || []).filter((s) => !s.removed).map((s) => s.id));
  const ctx = context(p);
  const pendingConflicts = [];
  const coreAreas = new Set(["timeline", "budget", "audience", "scope", "objectives", "constraints", "responsibilities"]);

  for (const old of Object.values(prev)) {
    // Resolved/rejected conflict containers and superseded losing alternatives must never swallow active confirmed records on reanalysis.
    if (old.sides && (old.status === "rejected" || old.status === "resolved")) continue;
    if (old.status === "superseded" && old.superseded_reason) {
      if (!a.requirements.some((x) => x.id === old.id)) a.requirements.push(old);
      continue;
    }
    const protectedItem = isProtectedDecision(p, old);
    if (!protectedItem) continue;
    const hasMissingSource = (old.evidence || []).some((e) => !activeIds.has(e.source));
    if (hasMissingSource && !old.manual && !old.approved) continue;

    const refs = new Set((old.evidence || []).map((e) => e.source));
    const refPairs = new Set((old.evidence || []).map(evidencePairKey).filter(Boolean));
    for (const s of ctx) {
      if (s.origin && refs.has(s.origin)) refs.add(s.id);
    }
    const supersededPairs = collectSupersededEvidence(p, old.id);
    const oldQuoteNorm = String(old.original_wording || "").trim();
    const isAlreadyKnownQuote = (e) => {
      if (!e || !e.quote) return true;
      const pk = evidencePairKey(e);
      if (refPairs.has(pk) || supersededPairs.has(pk)) return true;
      if (oldQuoteNorm && String(e.quote).trim() === oldQuoteNorm) return true;
      return false;
    };

    const duplicateIds = new Set();
    const contradicting = [];
    for (const r of a.requirements) {
      const sameId = r.id === old.id;
      const scopeMatch = sameScope(old, r);
      const sameAreaTitle = scopeMatch && r.area === old.area && r.title === old.title;
      const sameSourceCore =
        scopeMatch &&
        r.area === old.area &&
        (r.evidence || []).some((e) => refs.has(e.source) || refPairs.has(evidencePairKey(e)) || supersededPairs.has(evidencePairKey(e))) &&
        (r.title === old.title || coreAreas.has(r.area));
      if (sameId || (r.status !== "conflicting" && ((sameAreaTitle && r.status === "missing") || sameSourceCore))) {
        const hasFreshEvidence = (r.evidence || []).some((e) => !isAlreadyKnownQuote(e));
        const statusConflict =
          hasFreshEvidence &&
          ((old.status === "confirmed" && r.status === "excluded") ||
            (old.status === "excluded" && r.status === "confirmed") ||
            (old.status === "rejected" && r.status === "confirmed"));
        const contentConflict =
          !statusConflict &&
          r.status !== "missing" &&
          coreAreas.has(old.area) &&
          hasFreshEvidence;
        if (statusConflict || contentConflict) {
          contradicting.push(r);
        } else {
          aliases[r.id] = old.id;
          duplicateIds.add(r.id);
        }
      } else if (
        scopeMatch &&
        r.status !== "missing" &&
        r.status !== "conflicting" &&
        (sameAreaTitle || (r.area === old.area && ["budget", "timeline"].includes(old.area)))
      ) {
        const hasFreshEvidence = (r.evidence || []).some((e) => !isAlreadyKnownQuote(e));
        const isOpposite =
          (old.status === "confirmed" && r.status === "excluded") ||
          (old.status === "excluded" && r.status === "confirmed") ||
          (old.status === "rejected" && r.status === "confirmed");
        if (!hasFreshEvidence && (r.evidence || []).length) {
          aliases[r.id] = old.id;
          duplicateIds.add(r.id);
        } else if ((isOpposite || hasFreshEvidence) && r.description !== old.description) {
          contradicting.push(r);
        }
      }
    }
    a.requirements = [...a.requirements.filter((r) => !duplicateIds.has(r.id)), old];
    for (const c of contradicting) {
      if ((c.evidence || []).length) {
        pendingConflicts.push({ old, incoming: c });
      }
    }
  }

  // Drop reanalysis conflicts that merely pit a protected approved/edited decision against
  // its own already-superseded historical evidence (no genuinely fresh evidence added).
  const droppedConflictIds = new Set();
  const protectedAllIds = new Set();
  const knownSupersededOrActive = new Set();
  for (const old of Object.values(prev)) {
    if (!isProtectedDecision(p, old)) continue;
    protectedAllIds.add(old.id);
    for (const ev of old.evidence || []) {
      const k = evidencePairKey(ev);
      if (k) knownSupersededOrActive.add(k);
    }
    for (const k of collectSupersededEvidence(p, old.id)) {
      knownSupersededOrActive.add(k);
    }
  }
  // Also include evidence from superseded conflict sides that were already resolved.
  for (const h of p.history || []) {
    if (h.type === "conflict_resolution" && h.decision_status === "resolved") {
      for (const snap of [h.before, h.side_snapshots?.a, h.side_snapshots?.b]) {
        if (!snap) continue;
        for (const ev of snap.evidence || []) {
          const k = evidencePairKey(ev);
          if (k) knownSupersededOrActive.add(k);
        }
      }
    }
  }
  // Map derived approval/interpretation sources (which reference an approved reply via origin)
  // so re-analysing an approved reply quote does not create a bogus self-conflict.
  for (const s of ctx) {
    if (!s.origin) continue;
    for (const key of [...knownSupersededOrActive]) {
      if (key.startsWith(`${s.origin}\0`)) {
        knownSupersededOrActive.add(`${s.id}\0${key.slice(s.origin.length + 1)}`);
      }
    }
  }
  if (knownSupersededOrActive.size > 0) {
    a.requirements = a.requirements.filter((r) => {
      if (r.status !== "conflicting" || isProtectedDecision(p, prev[r.id])) return true;
      const evs = (r.evidence || []).filter((e) => e && e.quote);
      if (!evs.length) return true;
      const hasFresh = evs.some((e) => !knownSupersededOrActive.has(evidencePairKey(e)));
      if (!hasFresh) {
        droppedConflictIds.add(r.id);
        return false;
      }
      return true;
    });
    if (droppedConflictIds.size > 0) {
      a.relationships = (a.relationships || []).filter(
        (e) => !droppedConflictIds.has(e.source) && !droppedConflictIds.has(e.target) && !droppedConflictIds.has(e.conflict_id),
      );
    }
  }

  for (const { old, incoming } of pendingConflicts) {
    const newEv = incoming.evidence[0];
    const alreadyPending = (p.changes || []).some(
      (ch) =>
        ch.decision === "pending" &&
        ch.related === old.id &&
        ch.evidence?.source === newEv.source &&
        ch.evidence?.quote === newEv.quote,
    );
    if (!alreadyPending) {
      p.changes.push({
        id: uid(),
        related: old.id,
        title: incoming.title || old.title,
        area: old.area,
        description: incoming.description,
        status: incoming.status,
        reason: "New evidence conflicts with an earlier approved or edited decision. Your previous choice was kept.",
        impact: incoming.impact || old.impact || "Review before changing the approved decision.",
        evidence: newEv,
        before: structuredClone(old),
        decision: "pending",
      });
      addHistory(
        p,
        old,
        old,
        "Reanalysis found conflicting evidence; kept approved/edited choice and opened a proposal.",
        "conflict",
        { decision_status: "conflict_flagged" },
      );
    }
  }

  for (const group of [...(a.perspectives || []), ...(a.paragraphs || [])]) {
    group.related = (group.related || []).map((x) => aliases[x] || x);
  }
  for (const d of a.deliverables || []) {
    d.related = aliases[d.related] || d.related;
    if (Array.isArray(d.related_reqs)) {
      d.related_reqs = [...new Set(d.related_reqs.map((x) => aliases[x] || x).filter(Boolean))];
    }
  }
  for (const edge of a.relationships || []) {
    edge.source = aliases[edge.source] || edge.source;
    edge.target = aliases[edge.target] || edge.target;
  }
  a.relationships = (a.relationships || []).filter((e) => e.source !== e.target);

  for (const r of a.requirements) {
    const old = prev[r.id];
    if (old) {
      if (!r.original_wording && old.original_wording) {
        r.original_wording = old.original_wording;
      }
      if (JSON.stringify({ ...old, rev: 0 }) !== JSON.stringify({ ...r, rev: 0 })) {
        r.rev = (old.rev || 1) + 1;
        addHistory(p, old, r, "New analysis", "analysis");
      } else {
        r.rev = old.rev || 1;
      }
    } else if (typeof r.rev !== "number") {
      r.rev = 1;
    }
  }

  const incomingOutputs = a.deliverables || [];
  delete a.deliverables;
  p.analysis = a;
  p.dirty = false;

  const previous = {};
  const previousByRelTitle = {};
  for (const d of p.deliverables || []) {
    previous[d.id] = d;
    if (d.title) {
      const key = `${d.related || ""}\0${d.title.toLowerCase().trim()}`;
      previousByRelTitle[key] = d;
    }
  }
  const hidden = new Set(p.hidden_outputs || []);
  const reconciled = [];
  const usedIds = new Set();
  const usedRelTitles = new Set();
  const activeReqIds = new Set(
    (a.requirements || [])
      .filter((r) => r.status !== "rejected" && r.status !== "excluded")
      .map((r) => r.id),
  );
  for (const incoming of incomingOutputs) {
    if (hidden.has(incoming.id)) continue;
    const suppIds = getSupportingReqIds(incoming);
    if (suppIds.length && suppIds.every((id) => !activeReqIds.has(id))) continue;
    const normTitle = String(incoming.title || "").toLowerCase().trim();
    const relTitleKey = `${incoming.related || ""}\0${normTitle}`;
    if (!normTitle || usedRelTitles.has(relTitleKey)) continue;
    const dupByTitle = reconciled.find((x) => !x.manual && String(x.title || "").toLowerCase().trim() === normTitle);
    if (dupByTitle) {
      const merged = [...new Set([...getSupportingReqIds(dupByTitle), ...suppIds])];
      dupByTitle.related_reqs = merged;
      usedRelTitles.add(relTitleKey);
      continue;
    }
    usedRelTitles.add(relTitleKey);
    const prevMatch =
      previous[incoming.id] ||
      previousByRelTitle[relTitleKey] ||
      Object.values(previous).find((x) => !usedIds.has(x.id) && String(x.title || "").toLowerCase().trim() === normTitle);
    if (prevMatch) {
      usedIds.add(prevMatch.id);
      const mergedReqs = [...new Set([...getSupportingReqIds(incoming), ...(prevMatch.manual ? getSupportingReqIds(prevMatch) : [])])];
      reconciled.push({
        ...incoming,
        id: prevMatch.id,
        done: Boolean(prevMatch.done),
        related_reqs: mergedReqs.length ? mergedReqs : getSupportingReqIds(incoming),
        ...(prevMatch.manual
          ? {
              manual: true,
              title: prevMatch.title,
              description: prevMatch.description,
              ...(prevMatch.needs_review ? { needs_review: true, review_reason: prevMatch.review_reason } : {}),
            }
          : {}),
      });
    } else {
      usedIds.add(incoming.id);
      reconciled.push({
        ...incoming,
        related_reqs: getSupportingReqIds(incoming),
        done: false,
      });
    }
  }
  for (const d of Object.values(previous)) {
    const normTitle = String(d.title || "").toLowerCase().trim();
    const relTitleKey = `${d.related || ""}\0${normTitle}`;
    const keepItem = Boolean(d.manual || d.done);
    if (keepItem && !usedIds.has(d.id) && !reconciled.some((x) => x.id === d.id) && !usedRelTitles.has(relTitleKey)) {
      usedIds.add(d.id);
      usedRelTitles.add(relTitleKey);
      reconciled.push(d);
    }
  }
  p.deliverables = reconciled;
  recompute(p);
}

export function projectAnalysis(p) {
  const a = analyse(p);
  if (!a.engine_mode) a.engine_mode = "local";
  applyAnalysis(p, a);
}

export async function projectAnalysisHybrid(p, opts = {}) {
  const startRev = p.rev;
  const latestRevFn = typeof opts.getLatestRev === "function" ? opts.getLatestRev : () => p.rev;
  const a = await analyseHybrid(p, { canTryGemini, analyseWithGemini });
  if (p.rev !== startRev || latestRevFn() !== startRev) {
    // A newer edit landed while the AI call was in flight; never overwrite it.
    return { skipped_stale: true };
  }
  if (!a.engine_mode) {
    a.engine_mode = /^Gemini\b/i.test(String(a.engine || "")) ? "gemini" : "local";
  }
  applyAnalysis(p, a);
  return { skipped_stale: false, engine_mode: a.engine_mode };
}

function reconcileDeliverables(p) {
  const a = p.analysis || {};
  const reqs = a.requirements || [];
  const reqMap = new Map(reqs.map((r) => [r.id, r]));
  const blockedIds = getConflictBlockedIds(a);

  for (const d of p.deliverables || []) {
    if (!d) continue;
    const suppIds = getSupportingReqIds(d);
    if (suppIds.length && (!Array.isArray(d.related_reqs) || !d.related_reqs.length)) {
      d.related_reqs = suppIds;
    }
    if (typeof d.done !== "boolean") d.done = Boolean(d.done);

    const linkedReqs = suppIds.map((id) => reqMap.get(id)).filter(Boolean);
    const hasBlocked = suppIds.some((id) => {
      const r = reqMap.get(id);
      return blockedIds.has(id) || r?.status === "conflicting";
    });
    const deadReason = getDeliverableSupersededReason(p, d);

    if (d.manual) {
      // Never delete manually created items or lose user edits/completion state.
      delete d.superseded;
      delete d.superseded_reason;
      if (hasBlocked) {
        d.status = "blocked";
        d.scope_status = "blocked";
        d.needs_review = true;
        d.review_reason = "Linked requirement is blocked by an active conflict.";
      } else if (suppIds.length && (deadReason || linkedReqs.length === 0)) {
        d.status = "pending";
        d.scope_status = "pending";
        d.needs_review = true;
        d.review_reason = deadReason || "Supporting requirement is no longer active. Review this manual commitment.";
      } else if (suppIds.length && linkedReqs.every((r) => r.status === "confirmed")) {
        delete d.needs_review;
        delete d.review_reason;
        if (!d.scope_status || d.scope_status === "blocked") d.status = d.status === "blocked" ? "confirmed" : d.status || "confirmed";
        d.scope_status = d.status || "confirmed";
      } else {
        if (d.needs_review && !suppIds.length) {
          delete d.needs_review;
          delete d.review_reason;
        }
        if (!d.status || d.status === "blocked") d.status = suppIds.length ? "pending" : "confirmed";
        d.scope_status = d.status;
      }
      continue;
    }

    // Generated deliverables: evaluate all supporting requirements cleanly.
    delete d.needs_review;
    delete d.review_reason;
    if (hasBlocked) {
      delete d.superseded;
      delete d.superseded_reason;
      d.status = "blocked";
      d.scope_status = "blocked";
    } else if (deadReason) {
      d.superseded = true;
      d.superseded_reason = deadReason;
      d.scope_status = "superseded";
      if (!d.status || d.status === "blocked") d.status = "pending";
    } else if (suppIds.length && linkedReqs.length === suppIds.length && linkedReqs.every((r) => r.status === "confirmed")) {
      delete d.superseded;
      delete d.superseded_reason;
      d.status = "confirmed";
      d.scope_status = "confirmed";
    } else if (linkedReqs.some((r) => r.status === "unclear" || r.status === "missing")) {
      delete d.superseded;
      delete d.superseded_reason;
      d.status = "pending";
      d.scope_status = "pending";
    } else if (linkedReqs.some((r) => r.status === "inferred")) {
      delete d.superseded;
      delete d.superseded_reason;
      d.status = "proposed";
      d.scope_status = "proposed";
    } else if (linkedReqs.some((r) => r.status === "excluded" || r.status === "rejected")) {
      // Conflict or prerequisite resolved partially: never leave a stale "blocked" badge behind!
      delete d.superseded;
      delete d.superseded_reason;
      d.status = "pending";
      d.scope_status = "pending";
      d.needs_review = true;
      d.review_reason = "A linked prerequisite was excluded or rejected; confirm whether this deliverable still applies.";
    } else {
      delete d.superseded;
      delete d.superseded_reason;
      if (d.status === "blocked") d.status = "proposed";
      d.scope_status = d.status || "proposed";
    }
  }
}

function quickScopePair(r) {
  const raw = `${r?.phase || ""} ${r?.role || ""} ${r?.description || ""} ${r?.conditions || ""}`;
  const cleaned = raw
    .replace(/\b(?:the\s+)?(?:owner|manager|co-?founder|founder|ceo|cto|client|boss|director|stakeholder|partner|lead|team)\s+(?:says?|said|states?|stated|claims?|reports?|wants?|prefers?|asked|told|mentioned|thinks?|suggests?|insists?|notes?|confirmed|says that)\b/gi, " ")
    .replace(/\baccording to (?:the\s+)?(?:owner|manager|co-?founder|founder|ceo|cto|client|boss|director|stakeholder|partner|lead)\b/gi, " ")
    .toLowerCase();
  const phaseM = /\b(phase\s*\d+|mvp|v\d+(?:\.\d+)?|first release|initial launch|later phase|post[- ]launch|next release)\b/i.exec(cleaned);
  const roleM = /\b(admin|staff|employee|customer|guest|visitor|member|client|buyer|seller|vendor|manager|doctor|patient|teacher|student|parent|driver|rider|tenant|landlord|host|owner)s?\b/i.exec(cleaned);
  const periodM = /\b(per\s+month|monthly|\/mo|per\s+year|annual(?:ly)?|yearly|\/yr|one[- ]time|upfront|per\s+week|weekly|daily)\b/i.exec(cleaned);
  const wpM = /\b(?:for\s+(?:the\s+)?)?(ui\/ux|design|ux|ui|development|dev|build|backend|frontend|testing|qa|marketing|seo|content|copywriting|hosting|maintenance|support|retainer|branding|logo)\b(?:\s+(?:fee|fees|cost|costs|budget|package|charge|charges|retainer|price|pricing|is|:|₹|rs\.?|inr|\$|€|£))?/i.exec(cleaned);
  let wp = "";
  if (wpM) {
    const token = wpM[1].toLowerCase().trim();
    if (/^(?:ui\/ux|ui|ux|design)$/.test(token)) wp = "design";
    else if (/^(?:dev|development|build)$/.test(token)) wp = "development";
    else if (/^(?:qa|testing)$/.test(token)) wp = "testing";
    else if (/^(?:content|copywriting)$/.test(token)) wp = "content";
    else if (/^(?:branding|logo)$/.test(token)) wp = "branding";
    else if (token === "retainer") wp = "support";
    else wp = token;
  }
  let period = "";
  if (periodM) {
    const pt = periodM[1].toLowerCase().replace(/\s+/g, " ").trim();
    if (/month|\/mo/.test(pt)) period = "monthly";
    else if (/year|annual|\/yr/.test(pt)) period = "yearly";
    else if (/week/.test(pt)) period = "weekly";
    else if (/one[- ]time|upfront/.test(pt)) period = "one-time";
    else period = pt;
  }
  return {
    phase: phaseM ? phaseM[1].replace(/\s+/g, " ").trim() : "",
    role: roleM ? roleM[1].replace(/s$/, "") : "",
    work_package: wp,
    time_period: period,
  };
}

function quickContextsDiffer(a, b, conflict = null) {
  const ca = quickScopePair(a);
  const cb = quickScopePair(b);
  if (ca.phase && cb.phase && ca.phase !== cb.phase) return true;
  if (ca.time_period && cb.time_period && ca.time_period !== cb.time_period) return true;
  if (ca.work_package && cb.work_package && ca.work_package !== cb.work_package) return true;
  if (ca.role && cb.role && ca.role !== cb.role) {
    // Guest vs customer on the same checkout flow is an access policy contradiction, not separate role scopes.
    const pairRoles = new Set([ca.role, cb.role]);
    const txt = `${conflict?.title || ""} ${a?.description || ""} ${b?.description || ""}`;
    if (
      pairRoles.has("guest") &&
      (pairRoles.has("customer") || pairRoles.has("buyer") || pairRoles.has("member")) &&
      /\bcheck\s?-?out\b|\baccount\b|\blogin\b|\bsign[- ]?in\b/i.test(txt)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function quickBudgetKey(text) {
  const s = String(text || "").replace(/,/g, "");
  const m = /(?:([$₹€£])\s?|(?:rs\.?|inr|usd|eur|gbp)\s?)(\d+(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|lac|crore|crores|million)?/i.exec(s);
  if (!m) return "";
  let val = Number(m[2]);
  if (!Number.isFinite(val) || val <= 0) return "";
  const unit = (m[3] || "").toLowerCase();
  if (unit === "k" || unit === "thousand") val *= 1000;
  else if (unit === "lakh" || unit === "lakhs" || unit === "lac") val *= 100000;
  else if (unit === "crore" || unit === "crores") val *= 10000000;
  else if (unit === "million") val *= 1000000;
  const sym = /\$|usd/i.test(m[1] || m[0]) ? "$" : /€|eur/i.test(m[1] || m[0]) ? "€" : /£|gbp/i.test(m[1] || m[0]) ? "£" : "₹";
  return `${sym}${Math.round(val)}`;
}

function reconcileConflicts(p) {
  const a = p.analysis || {};
  const reqs = a.requirements || [];
  const reqById = new Map(reqs.map((r) => [r.id, r]));
  const isInactive = (r) => !r || ["rejected", "superseded", "resolved"].includes(r.status);

  // 1. Auto-resolve stale active conflicts whose sides were rejected/superseded, separated by phase/role, or aligned on edit.
  for (const c of reqs) {
    if (c.status !== "conflicting") continue;
    const sa = c.sides?.a?.id ? reqById.get(c.sides.a.id) : null;
    const sb = c.sides?.b?.id ? reqById.get(c.sides.b.id) : null;
    if (!sa && !sb) continue;
    let resolveReason = "";
    if (isInactive(sa) || isInactive(sb)) {
      resolveReason = "One side of this conflict was rejected or superseded.";
    } else if (sa && sb && quickContextsDiffer(sa, sb, c)) {
      resolveReason = "Requirements now apply to different phases or roles.";
    } else if (sa && sb && sa.area === "budget" && sb.area === "budget") {
      const ba = quickBudgetKey(sa.description);
      const bb = quickBudgetKey(sb.description);
      if (ba && bb && ba === bb) {
        resolveReason = `Both budget statements now agree (${ba}).`;
      }
    } else if (
      sa &&
      sb &&
      sa.status === sb.status &&
      sa.title.toLowerCase() === sb.title.toLowerCase() &&
      String(sa.description || "").trim().toLowerCase() === String(sb.description || "").trim().toLowerCase()
    ) {
      resolveReason = "Both requirements now share the same status and wording.";
    }
    if (resolveReason) {
      c.status = "resolved";
      c.conflict_status = "resolved";
      c.resolved_conflict = true;
      c.resolved_reason = resolveReason;
      c.resolved_at = now();
      a.relationships = (a.relationships || []).filter(
        (e) => !(e.type === "conflict" && (e.conflict_id === c.id || e.source === c.id || e.target === c.id)),
      );
    }
  }

  // 2. Detect newly introduced contradictions created by manual edits (never reopen resolved/ignored pairs with same revisions).
  const activeConfirmed = reqs.filter((r) => r.status === "confirmed");
  const activeExcluded = reqs.filter((r) => r.status === "excluded");
  const hasExistingConflict = (idA, idB, allowSkipResolved = true) =>
    reqs.some((c) => {
      if (c.status !== "conflicting" && !(allowSkipResolved && (c.status === "resolved" || c.status === "ignored"))) {
        return false;
      }
      const pair = [c.sides?.a?.id, c.sides?.b?.id];
      const match = (pair[0] === idA && pair[1] === idB) || (pair[0] === idB && pair[1] === idA);
      if (!match) return false;
      if (c.status === "conflicting") return true;
      const ra = reqById.get(idA);
      const rb = reqById.get(idB);
      // Keep resolved/ignored conflicts closed unless an underlying requirement was edited after resolution.
      return (c.side_revs?.a === (ra?.rev || 1) && c.side_revs?.b === (rb?.rev || 1));
    });

  const addFreshConflict = (ra, rb, title, why) => {
    const cid = "rc_" + uid().slice(0, 10);
    reqs.push({
      id: cid,
      title,
      area: ra.area,
      status: "conflicting",
      conflict_kind: "verified_contradiction",
      conflict_status: "unresolved",
      newer_side: "unknown",
      a_approved: Boolean(ra.approved || ra.manual_confirmed),
      b_approved: Boolean(rb.approved || rb.manual_confirmed),
      description: `${ra.description} / ${rb.description}`,
      reason: why,
      incompatibility: why,
      question: `Should we keep “${ra.title}” as active, exclude it, or separate by phase/role?`,
      impact: "The choice changes scope, budget, or delivery.",
      priority: "high",
      category: ra.area,
      origin: "recheck",
      rev: 1,
      evidence: [...(ra.evidence || []).slice(0, 1), ...(rb.evidence || []).slice(0, 1)],
      sides: {
        a: { id: ra.id, title: ra.title, description: ra.description, status: ra.status, phase: ra.phase || "", role: ra.role || "", approved: Boolean(ra.approved || ra.manual_confirmed), evidence: ra.evidence || [] },
        b: { id: rb.id, title: rb.title, description: rb.description, status: rb.status, phase: rb.phase || "", role: rb.role || "", approved: Boolean(rb.approved || rb.manual_confirmed), evidence: rb.evidence || [] },
      },
      side_revs: { a: ra.rev || 1, b: rb.rev || 1 },
      affected_ids: [ra.id, rb.id],
    });
    if (!Array.isArray(a.relationships)) a.relationships = [];
    a.relationships.push({
      source: ra.id,
      target: rb.id,
      type: "conflict",
      reason: why,
      status: "confirmed",
      conflict_id: cid,
      conflict_kind: "verified_contradiction",
      evidence: [...(ra.evidence || []).slice(0, 1), ...(rb.evidence || []).slice(0, 1)],
    });
  };

  // Manual edit collisions: confirmed vs excluded same title in same scope
  for (const ex of activeExcluded) {
    for (const cf of activeConfirmed) {
      if (cf.title.toLowerCase() !== ex.title.toLowerCase() || cf.area !== ex.area) continue;
      if (quickContextsDiffer(cf, ex)) continue;
      if (hasExistingConflict(cf.id, ex.id)) continue;
      if (!cf.manual && !ex.manual) continue;
      addFreshConflict(cf, ex, cf.title, `“${cf.title}” is both confirmed and excluded in the same scope.`);
    }
  }
  // Manual edit collisions: two active confirmed budget requirements with different amounts in same scope
  const budgets = activeConfirmed.filter((r) => r.area === "budget" && r.polarity !== "optional");
  for (let i = 0; i < budgets.length; i++) {
    for (let j = i + 1; j < budgets.length; j++) {
      const ba = budgets[i];
      const bb = budgets[j];
      if (!ba.manual && !bb.manual) continue;
      if (quickContextsDiffer(ba, bb)) continue;
      const va = quickBudgetKey(ba.description);
      const vb = quickBudgetKey(bb.description);
      if (va && vb && va !== vb && !hasExistingConflict(ba.id, bb.id)) {
        addFreshConflict(ba, bb, "Different budget targets", `Budget statements disagree (${va} vs ${vb}) in the same scope.`);
      }
    }
  }
}

export function recompute(p) {
  const a = p.analysis;
  reconcileConflicts(p);
  const reqs = a.requirements || [];
  reconcileDeliverables(p);
  const activeDeliverables = deriveActiveDeliverables(p);
  const nodes = new Set(
    [...reqs.filter((r) => !["rejected", "superseded", "resolved"].includes(r.status)), ...activeDeliverables].map((r) => r.id),
  );
  a.relationships = (a.relationships || []).filter((e) => nodes.has(e.source) && nodes.has(e.target));
  for (const d of activeDeliverables) {
    for (const rid of getSupportingReqIds(d)) {
      if (nodes.has(rid) && !a.relationships.some((e) => e.target === d.id && e.source === rid)) {
        a.relationships.push({
          source: rid,
          target: d.id,
          type: "delivery",
          reason: "This checklist item is linked to the requirement. Changes may affect delivery.",
          status: "inferred",
          evidence: [],
        });
      }
    }
  }

  // Keep adaptive role perspectives project-specific and aligned with active requirements.
  const reqMap = new Map(reqs.map((r) => [r.id, r]));
  const blockedIds = getConflictBlockedIds(a);
  const existingPersp = Array.isArray(a.perspectives) ? a.perspectives : [];
  const hasStalePersp = existingPersp.some((role) => {
    const linked = (role.related || []).map((rid) => reqMap.get(rid));
    if (!linked.length || linked.some((r) => !r || r.status === "rejected")) return true;
    const findingText = String(role.finding || "");
    if (/active conflict/i.test(findingText) && linked.every((r) => r.status !== "conflicting")) return true;
    return false;
  });
  const isLocal = !a.engine || a.engine === "Local rules";
  if (isLocal || !existingPersp.length || hasStalePersp) {
    const activeText = (p.sources || []).filter((s) => !s.removed).map((s) => s.text || "").join(" ");
    const rolesForProject = guides(activeText || reqs.map((r) => `${r.title} ${r.description}`).join(" "));
    const rebuilt = buildRolePerspectives(reqs, rolesForProject, activeText, a.domain || "");
    if (rebuilt.length) a.perspectives = rebuilt;
  } else {
    for (const role of existingPersp) {
      const linkedReqs = (role.related || []).map((rid) => reqMap.get(rid)).filter(Boolean);
      const activeManual = linkedReqs.find(
        (r) => r.status !== "rejected" && !blockedIds.has(r.id) && (r.manual || r.approved),
      );
      if (activeManual) {
        role.finding = activeManual.description;
      }
    }
  }

  const asked = {};
  for (const q of p.questions || []) {
    if (q && q.related && !asked[q.related]) asked[q.related] = q;
  }
  const seenRelated = new Set();
  const questions = [];
  for (const r of reqs) {
    if (seenRelated.has(r.id)) continue;
    if (["missing", "unclear", "conflicting", "inferred"].includes(r.status)) {
      seenRelated.add(r.id);
      const base = r.question || `Could you clarify ${r.title}?`;
      const q = asked[r.id] ? { ...asked[r.id] } : { id: uid(), related: r.id, text: base, status: "open" };
      q.priority = r.priority;
      q.reason = r.reason || r.impact || r.description;
      q.original = base;
      if (q.status === "manually_closed" && q.closure_type === "manual_closed") {
        q.resolved = true;
      } else if (q.status === "partial") {
        q.resolved = false;
      } else if (q.status === "removed") {
        q.resolved = false;
      } else if (q.resolved) {
        q.status = "open";
        q.resolved = false;
        delete q.closure_type;
      }
      questions.push(q);
    } else if (asked[r.id] && (r.status === "confirmed" || r.status === "excluded")) {
      seenRelated.add(r.id);
      const prev = asked[r.id];
      questions.push({
        ...prev,
        status: "answered",
        resolved: true,
        closure_type: prev.closure_type === "manual_closed" ? "evidence" : prev.closure_type || "evidence",
      });
    }
  }
  p.questions = rankAndEnrichQuestions(p, questions);

  const readiness = computeReadiness(p);
  a.readiness = readiness;
  a.areas = readiness.area_map;
  a.score = readiness.score;
  if (typeof p.rev === "number") a.effective_rev = p.rev;
  refresh(p);
  buildBrief(p);
}

const Q_NEG_RE = /\b(?:no|not|never|without|exclude[sd]?|excluding|do not|don['’]?t|avoid|nahi|nhi|mat)\b|नहीं|मत/gi;
const Q_ALT_RE = /\b(?:or|vs\.?|versus|either|ya)\b|या/gi;
const Q_COND_RE = /\b(?:only if|unless|if|when|until|except|subject to|agar|jab tak)\b|अगर|यदि|जब तक/gi;

export function preservesQuestionMeaning(original, candidate) {
  const orig = String(original || "").trim();
  const cand = String(candidate || "").trim();
  if (!orig || !cand) return false;
  const nums = (s) => (String(s || "").replace(/,/g, "").match(/[₹€£$]?\d+(?:\.\d+)?%?/g) || []).sort();
  if (JSON.stringify(nums(orig)) !== JSON.stringify(nums(cand))) return false;
  const origNegs = (orig.match(Q_NEG_RE) || []).length;
  const candNegs = (cand.match(Q_NEG_RE) || []).length;
  if (origNegs > 0 && candNegs === 0) return false;
  const origAlts = (orig.match(Q_ALT_RE) || []).length;
  const candAlts = (cand.match(Q_ALT_RE) || []).length;
  if (origAlts > 0 && candAlts === 0) return false;
  const origConds = (orig.match(Q_COND_RE) || []).length;
  const candConds = (cand.match(Q_COND_RE) || []).length;
  if (origConds > 0 && candConds === 0) return false;
  return true;
}

export function simplifyQuestionSafely(qText, req = {}, action = "simplify") {
  const orig = String(qText || "").trim();
  if (!orig) {
    return req?.title ? `What should we confirm about ${req.title.toLowerCase()}?` : "What should we confirm here?";
  }
  if (action === "regenerate") {
    const title = String(req?.title || "").trim();
    const fallback = title ? `What should we agree on for ${title.toLowerCase()}?` : orig;
    return preservesQuestionMeaning(orig, fallback) ? fallback : orig;
  }
  // Tighten verbose lead-ins while keeping every number, exclusion, alternative, and condition intact.
  let simplified = orig
    .replace(/^(?:could you (?:please )?(?:clarify|confirm|let us know|share|tell us)(?: whether)?|can you (?:please )?(?:clarify|confirm|let us know|share|tell us)(?: whether)?|would you (?:please )?(?:confirm|clarify)|please (?:clarify|confirm|let us know|share)(?: whether)?|in order to proceed,? (?:could you )?(?:please )?(?:confirm|clarify)(?: whether)?)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!simplified) simplified = orig;
  if (simplified !== orig) {
    simplified = simplified[0].toUpperCase() + simplified.slice(1);
    if (!/[?।]$/.test(simplified)) simplified += "?";
  }
  if (!preservesQuestionMeaning(orig, simplified)) {
    return orig;
  }
  return simplified;
}

function buildQuestionAnswerChoices(p, req, qText) {
  if (!req) return [];
  const choices = [];
  if (req.status === "conflicting" && req.sides?.a && req.sides?.b) {
    const aDesc = String(req.sides.a.description || req.sides.a.title || "").slice(0, 72);
    const bDesc = String(req.sides.b.description || req.sides.b.title || "").slice(0, 72);
    if (aDesc) choices.push(`Keep Option A: ${aDesc}`);
    if (bDesc) choices.push(`Keep Option B: ${bDesc}`);
    choices.push("Keep both for different phases or user roles");
    return choices;
  }
  const area = req.area || "";
  if (area === "budget") {
    return [
      "Fixed budget (replace with exact amount & currency)",
      "Flexible / open budget",
      "Will confirm after scope is finalized",
    ];
  }
  if (area === "timeline") {
    return [
      "Target launch date: (replace with exact date)",
      "No fixed deadline — flexible schedule",
      "Phased launch (Phase 1 first)",
    ];
  }
  if (req.id === "gap_access" || /sign in|login|account/i.test(qText || "")) {
    return [
      "No login needed — public guest access only",
      "Login required for all users",
      "Guest browsing with login for checkout or account features",
    ];
  }
  if (req.status === "inferred") {
    return [
      `Yes, include ${req.title.toLowerCase()}`,
      `No, exclude ${req.title.toLowerCase()}`,
      "Keep as optional for a later phase",
    ];
  }
  return [];
}

function rankAndEnrichQuestions(p, questions) {
  const a = p.analysis || {};
  const reqs = a.requirements || [];
  const reqMap = new Map(reqs.map((r) => [r.id, r]));
  const rels = a.relationships || [];
  const delivs = deriveActiveDeliverables(p);
  const blockedIds = getConflictBlockedIds(a);

  const scored = questions.map((q) => {
    const req = q.related ? reqMap.get(q.related) : null;
    const basePriority = PRIORITIES[q.priority] ?? 2;
    let score = (2 - basePriority) * 30;
    const tags = [];
    if (req?.status === "conflicting") {
      score += 50;
      tags.push("Blocks conflict");
    } else if (req && blockedIds.has(req.id)) {
      score += 35;
      tags.push("Linked to conflict");
    }
    const downstreamReqs = req ? rels.filter((e) => e.source === req.id && e.type !== "conflict").length : 0;
    const linkedDelivs = req ? delivs.filter((d) => getSupportingReqIds(d).includes(req.id)).length : 0;
    if (linkedDelivs > 0) {
      score += Math.min(25, linkedDelivs * 12);
      tags.push(linkedDelivs === 1 ? "Blocks delivery" : `Blocks ${linkedDelivs} deliverables`);
    }
    if (downstreamReqs > 0) {
      score += Math.min(20, downstreamReqs * 8);
      tags.push(`${downstreamReqs} dependent item${downstreamReqs === 1 ? "" : "s"}`);
    }
    if (req?.area === "budget") {
      score += 18;
      tags.push("Affects budget");
    } else if (req?.area === "timeline") {
      score += 16;
      tags.push("Affects timeline");
    } else if (req?.area === "scope" || req?.area === "features" || req?.area === "functional") {
      score += 10;
      tags.push("Major functionality");
    }
    const enriched = {
      ...q,
      rank_score: score,
      impact_tags: [...new Set(tags)].slice(0, 4),
      answer_choices: buildQuestionAnswerChoices(p, req, q.text || ""),
    };
    return enriched;
  });

  return scored.sort((x, y) => {
    const priDiff = (PRIORITIES[x.priority] ?? 2) - (PRIORITIES[y.priority] ?? 2);
    if (y.rank_score !== x.rank_score) return y.rank_score - x.rank_score;
    return priDiff;
  });
}

export function reopenAllQuestions(p) {
  let reopened = 0;
  for (const q of p.questions || []) {
    if (q.status === "answered" || q.status === "manually_closed") {
      updateQuestionStatus(p, q, { status: "open" });
      reopened++;
    }
  }
  if (reopened > 0) {
    buildBrief(p);
  }
  return reopened;
}

const BARE_AFFIRMATION = /^(?:yes|yep|yeah|yup|ok|okay|sure|fine|agreed|confirmed|confirm|go ahead|haan|ha|han|theek hai|thik hai|sahi hai|ji|ji haan|हाँ|हां|ठीक है|सही है|जी|जी हाँ)[.!?।]*$/i;
const BARE_NEGATION = /^(?:no|nope|nah|not needed|don'?t need|do not need|skip|exclude|not required|remove|cancel|nahi|nhi|nahin|mat|zarurat nahi|jarurat nahi|nahi chahiye|नहीं|मत|जरूरत नहीं|नहीं चाहिए)[.!?।]*$/i;
const DEVANAGARI_DIGITS_WF = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9" };
const HINDI_MONTH_MAP = [
  [/जनवरी/g, "January"],
  [/फ़रवरी|फरवरी/g, "February"],
  [/मार्च/g, "March"],
  [/अप्रैल/g, "April"],
  [/मई/g, "May"],
  [/जून/g, "June"],
  [/जुलाई/g, "July"],
  [/अगस्त/g, "August"],
  [/सितंबर|सितम्बर/g, "September"],
  [/अक्टूबर/g, "October"],
  [/नवंबर|नवम्बर/g, "November"],
  [/दिसंबर|दिसम्बर/g, "December"],
];

function normalizeInlineText(raw) {
  let s = String(raw || "")
    .replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS_WF[ch] || ch)
    .replace(/रुपये|रुपए|रु\.?/g, "₹")
    .replace(/\s+/g, " ")
    .trim();
  for (const [re, eng] of HINDI_MONTH_MAP) s = s.replace(re, eng);
  return s;
}

const PURE_UNCERTAIN_RE =
  /^(?:(?:i(?:'m| am)?\s+)?(?:not\s+sur[e]?|unsure|undecided|don'?t\s+know|dont\s+know|no\s+idea|still\s+thinking|still\s+deciding|pending|tbd|tba|to\s+be\s+decided|to\s+be\s+confirmed|depends|will\s+confirm(?:\s+later)?|wil\s+confirm(?:\s+later)?|need\s+to\s+check|let\s+me\s+check|i'?ll\s+check|i\s+will\s+check|need\s+to\s+ask|have\s+to\s+check|may\s*be|mayb|perhaps|probably|not\s+decided(?:\s+yet)?|haven'?t\s+decided|decide\s+later|deside\s+later|decdie\s+later|later|we'?ll\s+see|we\s+will\s+see|will\s+decide\s+later|not\s+sure\s+yet|can'?t\s+say|cant\s+say|shayad|sayad|pata\s+nahi|pta\s+nahi|malum\s+nahi|maloom\s+nahi|baad\s+mei?n|bad\s+me|abhi\s+nahi|abhi\s+pata\s+nahi|abhi\s+confirm\s+nahi|confirm\s+nahi|soch\s+ke\s+bata(?:unga|ungi|enge|ta|ti)?|soch\s+kar\s+bata(?:unga|ungi|enge|ta|ti)?|dekh\s+ke\s+bata(?:unga|ungi|enge|ta|ti)?|tay\s+nahi|pakka\s+nahi|शायद|पता\s+नहीं|मालूम\s+नहीं|बाद\s+में|अभी\s+नहीं|अभी\s+पता\s+नहीं|तय\s+नहीं|कन्फर्म\s+नहीं|सोच\s*कर\s+बता(?:ऊँगा|ऊंगा|ऊंगी|एंगे)|सोचके\s+बता(?:ऊँगा|ऊंगा|ऊंगी|एंगे)|पक्का\s+नहीं)(?:\s+(?:yet|later|for\s+now|abhi|right\s+now|honestly|really|right\s+away|please|bhai|sir|ji))?[.!?,;।]*\s*)+$/i;

const DEFERRAL_CLAUSE_RE =
  /\b(?:will|we'?ll|i'?ll|shall|going\s+to|plan\s+to|need\s+to|have\s+to|let\s+me|let\s+us)\s+(?:confirm|decide|share|send|check|finalize|finalise|tell|update|get\s+back|provide|choose|ask)\b|\b(?:confirm|decide|share|send|check|finalize|finalise|provide|tell)\s+(?:it\s+|this\s+|that\s+|the\s+[\w-]+\s+)?(?:later|soon|shortly|tomorrow|next\s+week|afterwards|once\s+ready)\b|\b(?:not\s+(?:yet\s+)?(?:decided|final(?:ized|ised)?|confirmed|fixed|sure|ready|available|known|clear|settled)|yet\s+to\s+(?:decide|confirm|finalize|finalise|share)|to\s+be\s+(?:decided|confirmed|finalized|shared|provided)|tbd|tba|pending|still\s+(?:deciding|checking|thinking|working\s+on)|haven'?t\s+(?:decided|finalized|confirmed)|don'?t\s+have\s+it|dont\s+have\s+it)\b|\b(?:abhi\s+(?:[\w-]+\s+){0,3}(?:final|confirm|decide|tay|pakka|pata|ready|available|fix|tayaar)\s+(?:nahi|nhi|nahin)|baad\s+mei?n?\s+(?:[\w-]+\s+){0,3}(?:bata(?:unga|ungi|enge|ta|ti)?|confirm|decide|denge|dunga|bhejenge|bhejunga)|bad\s+me(?:i?n)?\s+(?:bata|confirm|decide|denge|bhej)|abhi\s+nahi\s+(?:pata|tay|final|confirm)|pata\s+nahi|maloo?m\s+nahi|soch\s+(?:ke|kar)\s+bata|dekh\s+(?:ke|kar)\s+bata|tay\s+nahi|pakka\s+nahi)\b|(?:अभी\s*(?:[\u0900-\u097F]+\s*){0,3}(?:तय|फाइनल|कन्फर्म|कनफर्म|पक्का|निश्चित|पता|मालूम|तैयार)\s*नहीं|बाद\s*में\s*(?:[\u0900-\u097F]+\s*){0,3}(?:बता(?:एंगे|ऊँगा|ऊंगा|ऊंगी|ते|ती)?|कन्फर्म|तय|भेजेंगे|देंगे|देखेंगे)|सोच\s*कर\s*बता(?:एंगे|ऊँगा|ऊंगा|ऊंगी)?|तय\s*नहीं\s*है|पक्का\s*नहीं\s*है|कन्फर्म\s*नहीं\s*है|निश्चित\s*नहीं\s*है)/i;

const HEDGE_MARKER_RE =
  /\b(?:maybe|mayb|may be|not sure|not sur|unsure|probably|perhaps|might|tentative|roughly|approx(?:imately)?|around|about|decide later|deside later|will confirm|wil confirm|need to confirm|need to check|let me check|to be confirmed|tbd|tba|depends on|for now|partly|partially|not final(?:ized|ised)?|yet to decide|still checking|shayad|sayad|lagbhag|aas\s*paas|aaspaas|abhi confirm nahi|abhi final nahi|confirm nahi|pakka nahi|baad mei?n|baad me)\b|शायद|लगभग|आसपास|पक्का नहीं|अभी तय नहीं|अभी फाइनल नहीं|तय नहीं है|कन्फर्म नहीं|बाद में|तय नहीं/i;

const CONCRETE_DATE_RE =
  /\b(?:\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*\d{4})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:\s*,?\s*\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d+\s*(?:days?|weeks?|months?|yrs?|years?|din|hafte|hafton|mahine|mahinon))\b|\d+\s*(?:दिन|हफ्ते|हफ़्ते|महीने|महीनों|साल)/i;

const CONCRETE_MONEY_RE =
  /(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:k|lakh|lac|cr|crore))?|\b\d[\d,]*(?:\.\d+)?\s*(?:k|lakh|lac|cr|crore|rupees?|dollars?|bucks?)\b/i;

const PHONE_CANDIDATE_RE = /(?:\+?\d[\d\s\-()]{6,18}\d)/g;
const ORDER_ID_RE = /\b(?:ord|order|inv|invoice|ref|ticket|id|sku)[-_#:\s]*\d[\d-]*\b/gi;
const OPTIONAL_GREETING_RE = /\b(?:greeting|welcome\s+message|pre[- ]?filled(?:\s+message|\s+text|\s+greeting)?|intro\s+message|default\s+message|salutation|संदेश|ग्रीटिंग|अभिवादन)\b/i;
const WHATSAPP_REMOVAL_RE = /\b(?:remove|drop|exclude|without|no|skip|cancel|disable|don'?t\s+(?:need|want|include)|do\s+not\s+(?:need|want|include))\s+(?:the\s+|a\s+|any\s+)?whatsapp\b|\bwhatsapp\s+(?:is\s+)?(?:not\s+(?:needed|required)|removed|excluded|cancelled|nahi\s+chahiye|nhi\s+chahiye|mat\s+lagao|hata\s+do|हटा\s*दो|नहीं\s+चाहिए)\b/i;
const EXISTING_NUMBER_REF_RE = /\b(?:same|existing|current|listed|verified|provided|above|contact|office|business|main|store|shop)\s+(?:phone\s+|mobile\s+|whatsapp\s+|contact\s+)?(?:number|no\.?|num)\b|\b(?:use\s+(?:the\s+)?(?:existing|verified|same|contact|above)\s+(?:one|number|no\.?))\b|\b(?:same\s+as\s+(?:the\s+)?(?:contact|phone|footer|header|website|business)(?:\s+number)?)\b|(?:वही\s+नंबर|मौजूदा\s+नंबर|पहले\s+वाला\s+नंबर)/i;

const QUESTION_ASPECTS = [
  { key: "budget", label: "the budget", re: /\b(?:budget|bujet|cost|price|pricing|fee|fees|amount|spend|investment|₹|rs\.?|inr|\$)\b|बजट|लागत|कीमत|पैसा|रुपये/i, valueRe: CONCRETE_MONEY_RE },
  { key: "timeline", label: "the target date or timeline", re: /\b(?:timeline|timline|deadline|deadlne|dedline|launch|date|when|deliver|delivery|schedule|weeks?|months?|days?)\b|समयसीमा|तारीख|कब|लॉन्च|डिलीवरी/i, valueRe: CONCRETE_DATE_RE },
  { key: "pages", label: "the page count", re: /\b(?:how many pages?|page count|pages?|screens?)\b|कितने पेज|पेज/i, valueRe: /\b\d+\s*(?:pages?|screens?|पेज)\b/i },
  { key: "roles", label: "the user roles", re: /\b(?:roles?|who will use|who needs access|permissions?|admins?|staff)\b|रोल|भूमिका|कौन इस्तेमाल/i, valueRe: /\b(?:admins?|staff|users?|customers?|patients?|doctors?|students?|teachers?|vendors?|managers?|receptionists?|parents?|guests?|editors?|owners?|teams?)\b/i },
  { key: "language", label: "the required language(s)", re: /\b(?:languages?|bilingual|english|hindi|hinglish)\b|भाषा|हिंदी|अंग्रेजी/i, valueRe: /\b(?:english|hindi|hinglish|marathi|tamil|telugu|bengali|gujarati|punjabi|kannada|malayalam|urdu|spanish|french|german|arabic)\b|हिंदी|अंग्रेजी|मराठी|तमिल|बंगाली/i },
];

function extractUsablePhoneNumber(text) {
  const norm = normalizeInlineText(text);
  // Strip known non-phone tokens (dates, currency amounts, order IDs) before searching for phone numbers.
  const scrubbed = norm
    .replace(new RegExp(CONCRETE_DATE_RE.source, "gi"), " ")
    .replace(new RegExp(CONCRETE_MONEY_RE.source, "gi"), " ")
    .replace(ORDER_ID_RE, " ")
    .replace(/\b(?:rs\.?|inr|usd|eur|gbp|₹|\$|€|£)\s*\d[\d,.]*/gi, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  const matches = scrubbed.match(PHONE_CANDIDATE_RE) || [];
  for (const m of matches) {
    const cleaned = m.trim();
    const digits = cleaned.replace(/\D/g, "");
    // Must have 7..15 digits, not all same digit, not preceded/followed by letters like order IDs
    if (digits.length < 7 || digits.length > 15) continue;
    if (/^(\d)\1+$/.test(digits)) continue;
    // Reject obvious comma-grouped numbers without + or spaces/dashes typical of phone numbers
    if (/^\d{1,3}(?:,\d{3})+$/.test(cleaned)) continue;
    // Reject pure YYYYMMDD date-like 8-digit tokens starting with 19/20
    if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(digits)) continue;
    return cleaned;
  }
  return "";
}

function findExistingVerifiedPhone(contextReqs = [], sources = []) {
  for (const r of contextReqs || []) {
    if (!r || !["confirmed", "approved"].includes(r.status)) continue;
    const found = extractUsablePhoneNumber(r.description || "");
    if (found) return found;
  }
  for (const s of sources || []) {
    if (!s || s.removed) continue;
    const found = extractUsablePhoneNumber(s.text || "");
    if (found) return found;
  }
  return "";
}

function splitAnswerClauses(text) {
  return normalizeInlineText(text)
    .split(/(?:;\s*|\n+|,\s*(?=(?:and|but|however|though|while|greeting|welcome|pre[- ]?filled|number|whatsapp|we|i|abhi|baad|bad|अभी|बाद|लेकिन|पर|मगर)\b)|\s+\b(?:but|however|while|though|lekin|par|magar)\b\s+|(?<=[.!?।])\s+(?=\S))/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

function detectRequiredFieldSpec(q = {}, req = null) {
  const qText = String(q?.text || "");
  const rTitle = String(req?.title || "");
  const rDesc = String(req?.description || "");
  const combined = `${qText} ${rTitle}`.toLowerCase();

  if (/whatsapp/.test(combined) && /\b(?:number|phone|no\.?|mobile|destination|contact|नंबर)\b/.test(combined)) {
    return {
      requested_field: req?.title || "WhatsApp destination number",
      required_value_type: "whatsapp_number",
      optional_details: OPTIONAL_GREETING_RE.test(`${qText} ${rTitle} ${rDesc}`) ? ["optional pre-filled greeting"] : [],
      missing_explanation: "A usable WhatsApp destination phone number (or unambiguous reference to an existing verified number) is still required.",
    };
  }
  if ((req?.area === "budget" || /\b(?:budget|cost|price|pricing|fee|fees|amount)\b|बजट|लागत|कीमत/.test(combined)) && !/\b(?:and|&)\b.*\b(?:date|timeline|launch|deadline)\b/i.test(qText)) {
    return {
      requested_field: req?.title || "Budget",
      required_value_type: "money",
      optional_details: [],
      missing_explanation: "A concrete budget amount, range, or explicit confirmation that there is no fixed budget limit is still required.",
    };
  }
  if ((req?.area === "timeline" || /\b(?:timeline|deadline|launch\s+date|target\s+date|delivery\s+date|when\s+should|when\s+do|तारीख|समयसीमा)\b/.test(combined)) && !/\b(?:and|&)\b.*\b(?:budget|cost|price|amount)\b/i.test(qText)) {
    return {
      requested_field: req?.title || "Timeline",
      required_value_type: "date",
      optional_details: [],
      missing_explanation: "A concrete target date or delivery window is still required.",
    };
  }
  if (/\b(?:how many pages?|page count|number of pages|कितने पेज)\b/.test(combined)) {
    return {
      requested_field: req?.title || "Page count",
      required_value_type: "page_count",
      optional_details: [],
      missing_explanation: "A specific page or screen count is still required.",
    };
  }
  if (/^(?:should|do|does|can|will|is|are)\b/i.test(qText.trim()) && !/\b(?:which|what|who|when|where|how many|how much|list|specify)\b/i.test(qText)) {
    return {
      requested_field: req?.title || qText.slice(0, 80),
      required_value_type: "binary",
      optional_details: [],
      missing_explanation: "A clear yes/no decision is still required.",
    };
  }
  return {
    requested_field: req?.title || qText.slice(0, 80) || "this question",
    required_value_type: "general",
    optional_details: [],
    missing_explanation: `A concrete answer for "${req?.title || qText.slice(0, 80) || "this question"}" is still required.`,
  };
}

export function evaluateAnswerDecision(text, q = {}, req = null, context = {}) {
  const raw = String(text || "").trim();
  if (!raw) {
    throw new Problem("Enter an answer before saving.", "EMPTY_ANSWER", 422);
  }
  const norm = normalizeInlineText(raw);
  const spec = detectRequiredFieldSpec(q, req);
  const contextReqs = context.requirements || [];
  const contextSources = context.sources || [];
  const existingEvidence = Array.isArray(req?.evidence) ? req.evidence : [];
  const clauses = splitAnswerClauses(norm);
  const targetTitle = req?.title || q?.text || "this question";

  const base = {
    requested_field: spec.requested_field,
    required_value_type: spec.required_value_type,
    optional_details: spec.optional_details,
    existing_evidence: existingEvidence,
    supplied_value: "",
    remaining_decision: "",
    missing_explanation: spec.missing_explanation,
    clauses: [],
  };

  // 1. WhatsApp removal is a separate scope-change proposal, NOT a missing-number deferral.
  if (spec.required_value_type === "whatsapp_number" && WHATSAPP_REMOVAL_RE.test(norm)) {
    return {
      ...base,
      answer_state: "scope_change",
      kind: "scope_change",
      reply_classification: "changes_requirement",
      supplied_value: "Remove WhatsApp integration",
      remaining_decision: "Approve scope change to remove WhatsApp",
      note: "This reply proposes removing WhatsApp instead of supplying a number. Review and approve as a scope change.",
      follow_up: "",
    };
  }

  // 2. Analyze clauses individually so "Use +91 98765 43210 now, greeting later" settles the required number only.
  const clauseResults = clauses.map((c) => {
    const isDeferral = PURE_UNCERTAIN_RE.test(c) || DEFERRAL_CLAUSE_RE.test(c);
    const isOptionalOnly = OPTIONAL_GREETING_RE.test(c) && !extractUsablePhoneNumber(c) && !/\bwhatsapp\s+number\b/i.test(c);
    const isOptionalDeferral = isOptionalOnly && (isDeferral || /\b(?:later|soon|tbd|tba|pending|baad|bad\s+me|बाद)\b/i.test(c));
    const phone = extractUsablePhoneNumber(c);
    const hasMoney = CONCRETE_MONEY_RE.test(c);
    const hasDate = CONCRETE_DATE_RE.test(c);
    const hasPage = /\b\d+\s*(?:pages?|screens?|पेज)\b/i.test(c);
    return { text: c, isDeferral: isDeferral || isOptionalDeferral, isOptionalOnly, phone, hasMoney, hasDate, hasPage };
  });
  base.clauses = clauseResults;

  // 3. Field-specific validation: WhatsApp destination number
  if (spec.required_value_type === "whatsapp_number") {
    const nonDeferralPhone = clauseResults.find((cr) => cr.phone && !cr.isDeferral)?.phone || "";
    const anyPhone = clauseResults.find((cr) => cr.phone)?.phone || "";
    const refsExisting = EXISTING_NUMBER_REF_RE.test(norm) && !clauseResults.every((cr) => cr.isDeferral);
    const verifiedExisting = refsExisting ? findExistingVerifiedPhone(contextReqs, contextSources) : "";
    const deferredOptional = clauseResults.some((cr) => cr.isOptionalOnly && cr.isDeferral);

    if (nonDeferralPhone || (verifiedExisting && refsExisting)) {
      const val = nonDeferralPhone || verifiedExisting;
      return {
        ...base,
        answer_state: "confirmed",
        kind: "clear",
        reply_classification: deferredOptional ? "clearly_answers" : "clearly_answers",
        supplied_value: val,
        remaining_decision: deferredOptional ? "Optional pre-filled greeting remains pending." : "",
        note: deferredOptional
          ? `Usable WhatsApp number (${val}) supplied. Optional greeting remains pending and does not block this field.`
          : "",
        follow_up: "",
      };
    }
    if (clauseResults.every((cr) => cr.isDeferral || cr.isOptionalOnly)) {
      return {
        ...base,
        answer_state: "uncertain",
        kind: "uncertain",
        reply_classification: "does_not_answer",
        remaining_decision: spec.requested_field,
        note: `No WhatsApp destination number was provided yet (deferred or undecided). ${spec.missing_explanation}`,
        follow_up: `Please share the WhatsApp destination phone number (for example +91 98765 43210) or confirm an existing verified number to use. The optional greeting can be decided separately.`,
      };
    }
    if (anyPhone && DEFERRAL_CLAUSE_RE.test(norm)) {
      return {
        ...base,
        answer_state: "partial",
        kind: "partial",
        reply_classification: "partially_answers",
        remaining_decision: `Confirm whether ${anyPhone} is the final WhatsApp number`,
        note: `Saved tentative number (${anyPhone}), but the reply indicates it is not final yet.`,
        follow_up: `Can you confirm whether ${anyPhone} is the final WhatsApp destination number?`,
      };
    }
    // Check if the reply supplied a wrong value type (date, budget, order ID, or bare yes/no, or ambiguous reference without existing verified number)
    const wrongRefNote = refsExisting && !verifiedExisting
      ? "Referenced an existing number, but no verified phone number exists in this project yet."
      : CONCRETE_DATE_RE.test(norm)
        ? "This reply supplied a date, not a phone number."
        : CONCRETE_MONEY_RE.test(norm)
          ? "This reply supplied a budget amount, not a phone number."
          : /\b(?:ord|order|inv|invoice|ref|ticket|sku)[-_#:\s]*\d/i.test(norm)
            ? "This reply supplied an order or reference ID, not a phone number."
            : "This reply does not contain a usable WhatsApp phone number.";
    return {
      ...base,
      answer_state: "does_not_answer",
      kind: "does_not_answer",
      reply_classification: "does_not_answer",
      remaining_decision: spec.requested_field,
      note: `${wrongRefNote} ${spec.missing_explanation}`,
      follow_up: `Please provide a usable WhatsApp phone number (e.g. +91 98765 43210) for "${targetTitle}". Dates, budgets, order IDs, or deferrals cannot resolve this field.`,
    };
  }

  // 4. Whole-string uncertainty or all-deferral clauses (English, Hindi, Hinglish)
  const nonDeferralClauses = clauseResults.filter((cr) => !cr.isDeferral);
  if (PURE_UNCERTAIN_RE.test(norm) || nonDeferralClauses.length === 0) {
    return {
      ...base,
      answer_state: "uncertain",
      kind: "uncertain",
      reply_classification: "does_not_answer",
      remaining_decision: spec.requested_field,
      note: "This response defers or leaves the decision undecided, so the question stays open.",
      follow_up: `Whenever you're ready, share a concrete answer for "${targetTitle}" — for example a specific value, scope choice, or confirmed decision.`,
    };
  }

  // 5. Partial/tentative check for non-number questions (when some clauses hedge or defer)
  const hasHedge = HEDGE_MARKER_RE.test(norm) || clauseResults.some((cr) => cr.isDeferral);
  const hasMoney = CONCRETE_MONEY_RE.test(norm);
  const hasDate = CONCRETE_DATE_RE.test(norm);
  const hasDecisionPlusBut = /^(?:yes|yeah|haan|ha|ok|okay|sure|no|nahi|हाँ|नहीं)\b.*\b(?:but|however|though|except|only if|need to|will confirm|par|lekin|magar|लेकिन|पर|मगर)\b/i.test(norm);
  const hasApproxTime = /\b(?:next\s+(?:month|week|year|quarter)|this\s+(?:month|week|year)|early|late|mid|sometime|soon|end of|start of|agla|agle)\b/i.test(norm) && !/\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{4}-\d{2}-\d{2}/i.test(norm);

  if (hasHedge || hasDecisionPlusBut || (hasApproxTime && (spec.required_value_type === "date" || req?.area === "timeline" || /when|date|deadline|launch|तारीख|कब/i.test(q?.text || "")))) {
    // If all non-deferral text lacks ANY concrete value matching the requested type, classify as uncertain/deferral!
    const hasTypedValue =
      (spec.required_value_type === "money" && hasMoney) ||
      (spec.required_value_type === "date" && (hasDate || hasApproxTime)) ||
      (spec.required_value_type === "page_count" && /\b\d+\s*(?:pages?|screens?|पेज)\b/i.test(norm)) ||
      (spec.required_value_type === "general" && nonDeferralClauses.some((cr) => cr.text.length >= 6 && !cr.isOptionalOnly));
    if (!hasTypedValue && !hasDecisionPlusBut && clauseResults.some((cr) => cr.isDeferral)) {
      return {
        ...base,
        answer_state: "uncertain",
        kind: "uncertain",
        reply_classification: "does_not_answer",
        remaining_decision: spec.requested_field,
        note: "This response defers the decision without supplying the requested detail, so the question stays open.",
        follow_up: `Please confirm a concrete value for "${targetTitle}" when ready.`,
      };
    }
    let followUp = `Thanks for the update. Which exact detail can we confirm now for "${targetTitle}"?`;
    if (hasMoney) {
      followUp = `We noted your tentative budget detail ("${raw}"). Can you confirm the exact approved amount and currency?`;
    } else if (hasDate || hasApproxTime) {
      followUp = `We noted your rough timing ("${raw}"). Can you confirm an exact target date or delivery window?`;
    } else if (hasDecisionPlusBut) {
      followUp = `We saved your initial answer ("${raw}"). Please confirm the remaining open condition before we update the brief.`;
    }
    return {
      ...base,
      answer_state: "partial",
      kind: "partial",
      reply_classification: "partially_answers",
      remaining_decision: spec.requested_field,
      note: "Useful detail saved, but it is tentative or conditional. The question remains partially answered.",
      follow_up: followUp,
    };
  }

  // 6. Check multi-aspect questions
  const qText = String(q?.text || "");
  const asksMultiple = /\band\b|&|\?|और/i.test(qText);
  if (asksMultiple) {
    const askedAspects = QUESTION_ASPECTS.filter((a) => a.re.test(qText));
    if (askedAspects.length >= 2) {
      const answered = askedAspects.filter((a) => a.valueRe.test(norm));
      const missing = askedAspects.filter((a) => !a.valueRe.test(norm));
      if (answered.length >= 1 && missing.length >= 1) {
        return {
          ...base,
          answer_state: "partial",
          kind: "partial",
          reply_classification: "partially_answers",
          supplied_value: answered.map((a) => a.label).join(", "),
          remaining_decision: missing.map((a) => a.label).join(", "),
          note: `Saved ${answered.map((a) => a.label).join(" and ")}; ${missing.map((a) => a.label).join(" and ")} is still needed.`,
          follow_up: `Thanks — we noted ${answered.map((a) => a.label).join(" and ")}. Can you also confirm ${missing[0].label}?`,
        };
      }
    }
  }

  // 7. Typed question mismatch checks (budget / timeline / pages)
  const qArea = req?.area || "";
  if (qArea === "budget" && !hasMoney && !BARE_AFFIRMATION.test(norm) && !BARE_NEGATION.test(norm) && !/\b(?:budget|cost|price|pricing|fee|spend|unlimited|free|no limit|flexible|fixed|same|₹|\$|rs\.?|inr|usd|eur|gbp|बजट|लागत|कीमत)\b/i.test(norm)) {
    return {
      ...base,
      answer_state: "does_not_answer",
      kind: "does_not_answer",
      reply_classification: "does_not_answer",
      remaining_decision: spec.requested_field,
      note: "This reply does not provide a budget amount or limit, so the budget question remains open.",
      follow_up: `We saved your note, but it does not answer the budget question for "${targetTitle}". Share an amount, range, or confirm whether the budget is open.`,
    };
  }
  if (qArea === "timeline" && !hasDate && !hasApproxTime && !BARE_AFFIRMATION.test(norm) && !BARE_NEGATION.test(norm) && !/\b(?:timeline|deadline|launch|date|due|week|month|day|year|flexible|open|urgent|asap|no deadline|तारीख|समयसीमा|डिलीवरी)\b/i.test(norm)) {
    return {
      ...base,
      answer_state: "does_not_answer",
      kind: "does_not_answer",
      reply_classification: "does_not_answer",
      remaining_decision: spec.requested_field,
      note: "This reply does not provide a timeline or launch date, so the timeline question remains open.",
      follow_up: `We saved your note, but it does not answer the timing question for "${targetTitle}". Share a target date, duration, or say if the date is flexible.`,
    };
  }
  if (spec.required_value_type === "page_count" && !/\b\d+\s*(?:pages?|screens?|पेज)\b/i.test(norm) && !/^\d+$/.test(norm)) {
    return {
      ...base,
      answer_state: "does_not_answer",
      kind: "does_not_answer",
      reply_classification: "does_not_answer",
      remaining_decision: spec.requested_field,
      note: "This reply does not provide a page count, so the question remains open.",
      follow_up: `Please specify the number of pages or screens for "${targetTitle}".`,
    };
  }

  return {
    ...base,
    answer_state: "confirmed",
    kind: "clear",
    reply_classification: "clearly_answers",
    supplied_value: raw,
    note: "",
    follow_up: "",
  };
}

export function classifyQuestionAnswer(text, q = {}, req = null, context = {}) {
  const decision = evaluateAnswerDecision(text, q, req, context);
  return {
    kind: decision.kind === "scope_change" ? "clear" : decision.kind,
    answer_state: decision.answer_state,
    reply_classification: decision.reply_classification,
    supplied_value: decision.supplied_value,
    remaining_decision: decision.remaining_decision,
    requested_field: decision.requested_field,
    required_value_type: decision.required_value_type,
    note: decision.note,
    follow_up: decision.follow_up,
  };
}

function buildDirectInlineChange(q, req, source, context = {}) {
  const raw = String(source.text || "").trim();
  const norm = normalizeInlineText(raw);
  const evalRes = evaluateAnswerDecision(raw, q, req, context);
  const area = req?.area || (CONCRETE_MONEY_RE.test(norm) ? "budget" : CONCRETE_DATE_RE.test(norm) ? "timeline" : "scope");
  const title = req?.title || (area === "budget" ? "Budget" : area === "timeline" ? "Timeline" : "Clarified requirement");
  const evidence = { source: source.id, quote: raw, verification: "exact" };
  const impact = (GAPS[area] || ["", "", "Review scope, dependencies and delivery effort."])[2];

  // Scope change proposal (e.g., explicitly removing WhatsApp)
  if (evalRes.kind === "scope_change") {
    return {
      related: req?.parent_id || (req ? req.id : ""),
      question_id: q.id,
      title: req?.parent_id ? "WhatsApp integration" : title,
      area: req?.area || "features",
      description: raw,
      status: "excluded",
      polarity: "excluded",
      change_kind: "exclusion",
      reply_classification: "changes_requirement",
      reason: evalRes.note || "Client requested removing this feature — requires approval as a scope change.",
      impact,
      evidence,
    };
  }

  // NEVER create a confirmed proposal from a deferral, uncertain reply, or wrong value type!
  if (evalRes.kind === "uncertain" || evalRes.kind === "does_not_answer" || evalRes.kind === "partial") {
    return null;
  }

  if (BARE_AFFIRMATION.test(norm) && req && evalRes.required_value_type === "binary") {
    return {
      related: req.id,
      question_id: q.id,
      title: req.title,
      area: req.area,
      description: req.description || req.title,
      status: "confirmed",
      reason: "The client answered this question affirmatively.",
      impact,
      evidence,
    };
  }
  if (BARE_NEGATION.test(norm) && req && evalRes.required_value_type === "binary") {
    return {
      related: req.id,
      question_id: q.id,
      title: req.title,
      area: req.area,
      description: `Exclude: ${req.title}. ${req.description || ""}`.trim(),
      status: "excluded",
      polarity: "negative",
      reason: "The client declined or excluded this item.",
      impact,
      evidence,
    };
  }
  if (evalRes.required_value_type === "whatsapp_number" && evalRes.supplied_value) {
    const desc = evalRes.remaining_decision
      ? `WhatsApp destination number: ${evalRes.supplied_value}. (${evalRes.remaining_decision})`
      : `WhatsApp destination number: ${evalRes.supplied_value}.`;
    return {
      related: req ? req.id : "",
      question_id: q.id,
      title,
      area: req?.area || "features",
      description: desc,
      status: "confirmed",
      ...(evalRes.remaining_decision ? { conditions: evalRes.remaining_decision } : {}),
      reason: evalRes.note || "The client supplied a usable WhatsApp destination number.",
      impact,
      evidence,
    };
  }
  if (area === "timeline" && CONCRETE_DATE_RE.test(norm)) {
    const cleanDate = norm.replace(/[.!?।]+$/, "").trim();
    const desc = /target|launch|deadline|complete|deliver|by\b/i.test(cleanDate)
      ? cleanDate
      : `Target timeline: ${cleanDate}.`;
    return {
      related: req ? req.id : "",
      question_id: q.id,
      title,
      area: req?.area || "timeline",
      description: desc,
      status: "confirmed",
      reason: "The client supplied a specific date or timeline for this question.",
      impact,
      evidence,
    };
  }
  if (area === "budget" && CONCRETE_MONEY_RE.test(norm)) {
    const cleanAmt = norm.replace(/[.!?।]+$/, "").trim();
    const desc = /budget|cost|price|fee|amount|phase|₹|\$|rs\.?|inr/i.test(cleanAmt)
      ? (cleanAmt.toLowerCase().includes("budget") || cleanAmt.toLowerCase().includes("phase") ? cleanAmt : `Budget: ${cleanAmt}.`)
      : `Budget: ${cleanAmt}.`;
    return {
      related: req ? req.id : "",
      question_id: q.id,
      title,
      area: req?.area || "budget",
      description: desc,
      status: "confirmed",
      reason: "The client supplied a budget amount for this question.",
      impact,
      evidence,
    };
  }
  if (norm.length >= 2) {
    return {
      related: req ? req.id : "",
      question_id: q.id,
      title,
      area,
      description: raw,
      status: "confirmed",
      reason: "The client provided a direct answer to this clarification question.",
      impact,
      evidence,
    };
  }
  return null;
}

function guardAmbiguousAffirmation(p, sources) {
  const openQuestions = (p.questions || []).filter((q) => q.status === "open" || q.status === "partial");
  if (openQuestions.length <= 1) return;
  const hasScopedQuestion = sources.some((s) => Boolean(s.question || s.hint));
  if (hasScopedQuestion) return;
  const combined = sources.map((s) => (s.text || "").trim()).filter(Boolean).join(" ").trim();
  if (combined && BARE_AFFIRMATION.test(combined)) {
    throw new Problem(
      `This reply (“${combined}”) is ambiguous across ${openQuestions.length} open questions. Choose which question it answers before applying.`,
      "AMBIGUOUS_REPLY",
      422,
      {
        candidates: openQuestions.map((q) => ({ id: q.id, text: q.text, related: q.related })),
      },
    );
  }
}

function computeAffectedBriefSections(p, relatedId, area, isConflict) {
  const sections = new Set();
  const areaToSec = {
    objectives: "objectives",
    audience: "audience",
    scope: "scope",
    functional: "functional",
    features: "features",
    quality: "quality",
    technical: "technical",
    dependencies: "dependencies",
    constraints: "constraints",
    responsibilities: "responsibilities",
    budget: "budget",
    timeline: "timeline",
    deliverables: "deliverables",
    acceptance: "acceptance",
  };
  if (areaToSec[area]) sections.add(areaToSec[area]);
  sections.add("instruction");
  if (isConflict) sections.add("conflicts");
  if (relatedId && (p.deliverables || []).some((d) => getSupportingReqIds(d).includes(relatedId))) {
    sections.add("deliverables");
  }
  return [...sections];
}

function classifyReplyAgainstRequirement(req, proposed, linkedQuestion, linkedReq, context = {}) {
  const evalText = proposed?.evidence?.quote || proposed?.description || "";
  if (linkedQuestion && req && req.id === linkedReq?.id && evalText.trim()) {
    const ev = evaluateAnswerDecision(evalText, linkedQuestion, req || linkedReq, context);
    if (ev.kind === "uncertain" || ev.kind === "does_not_answer") {
      return {
        reply_classification: "does_not_answer",
        conflict: false,
        conflict_reason: "",
        answer_state: ev.answer_state,
        missing_explanation: ev.note || ev.missing_explanation,
        follow_up: ev.follow_up || "",
      };
    }
    if (ev.kind === "partial") {
      return {
        reply_classification: "partially_answers",
        conflict: false,
        conflict_reason: "",
        answer_state: ev.answer_state,
        missing_explanation: ev.note || ev.missing_explanation,
        follow_up: ev.follow_up || "",
      };
    }
    if (ev.kind === "scope_change") {
      return {
        reply_classification: "changes_requirement",
        conflict: true,
        conflict_reason: ev.note || "Client requested removing an included feature.",
        answer_state: "scope_change",
      };
    }
  }
  if (!req) {
    return {
      reply_classification: proposed.status === "unclear" ? "partially_answers" : "new_requirement",
      conflict: false,
      conflict_reason: "",
    };
  }
  const reqIsSettled = req.status === "confirmed" || req.status === "excluded";
  const reqIsApproved = Boolean(req.approved || req.manual || req.manual_confirmed);
  const statusFlip =
    (req.status === "confirmed" && proposed.status === "excluded") ||
    (req.status === "excluded" && proposed.status === "confirmed");
  const budgetDisagree =
    req.area === "budget" &&
    req.status === "confirmed" &&
    proposed.status === "confirmed" &&
    !quickContextsDiffer(req, proposed) &&
    Boolean(quickBudgetKey(req.description) && quickBudgetKey(proposed.description)) &&
    quickBudgetKey(req.description) !== quickBudgetKey(proposed.description);
  const timelineDisagree =
    req.area === "timeline" &&
    req.status === "confirmed" &&
    proposed.status === "confirmed" &&
    !quickContextsDiffer(req, proposed) &&
    CONCRETE_DATE_RE.test(req.description || "") &&
    CONCRETE_DATE_RE.test(proposed.description || "") &&
    normalizeInlineText(req.description).toLowerCase() !== normalizeInlineText(proposed.description).toLowerCase();

  if (reqIsSettled && (statusFlip || ((budgetDisagree || timelineDisagree) && reqIsApproved))) {
    const why = statusFlip
      ? `Contradicts existing ${req.status} requirement “${req.title}” (${req.description}).`
      : budgetDisagree
        ? `Contradicts approved budget (${quickBudgetKey(req.description)} vs ${quickBudgetKey(proposed.description)}).`
        : `Contradicts approved timeline (“${req.description}” vs “${proposed.description}”).`;
    return { reply_classification: "contradicts_decision", conflict: true, conflict_reason: why };
  }
  if (proposed.status === "unclear" || proposed.conditions === "Flexible timeline") {
    const isDef = DEFERRAL_CLAUSE_RE.test(evalText) || PURE_UNCERTAIN_RE.test(evalText);
    return { reply_classification: isDef ? "does_not_answer" : "partially_answers", conflict: false, conflict_reason: "" };
  }
  if (linkedQuestion && req.id === linkedReq?.id) {
    return { reply_classification: "clearly_answers", conflict: false, conflict_reason: "" };
  }
  if (reqIsSettled && (budgetDisagree || timelineDisagree || req.description !== proposed.description)) {
    return { reply_classification: "changes_requirement", conflict: false, conflict_reason: "" };
  }
  return { reply_classification: "clearly_answers", conflict: false, conflict_reason: "" };
}

export function proposals(p, sources) {
  if (!sources.length) {
    throw new Problem("Add a client reply or attach a file.");
  }
  guardAmbiguousAffirmation(p, sources);
  const reqs = p.analysis.requirements || [];
  const openReq = reqs.filter((r) => ["missing", "unclear", "conflicting", "inferred"].includes(r.status));
  const changes = [];
  const linkedSource = sources.find((s) => s.question);
  const linkedQuestion = linkedSource ? (p.questions || []).find((q) => q.id === linkedSource.question) : null;
  const linkedReq = linkedQuestion?.related ? reqs.find((r) => r.id === linkedQuestion.related) || null : null;
  const rawExtracted = offline(sources, false).requirements || [];
  const extracted = [];
  for (const r of rawExtracted) {
    if (r.area === "responsibilities" && r.status === "confirmed") {
      const assetList = [...new Set((String(r.description || "").toLowerCase().match(/\b(?:photos?|images?|copy|text|content|videos?|branding|logo|hosting|domain|approvals?)\b/g) || []).map((t) => {
        if (t.startsWith("photo") || t.startsWith("image")) return "photos";
        if (t === "copy" || t === "text" || t === "content") return "copy";
        if (t.startsWith("video")) return "videos";
        if (t.startsWith("approval")) return "approvals";
        return t;
      }))];
      if (assetList.length >= 2) {
        for (const asset of assetList) {
          extracted.push({
            ...r,
            title: `Responsibilities — ${asset}`,
            description: `${r.description} (${asset} ownership)`,
          });
        }
        continue;
      }
    }
    extracted.push(r);
  }

  for (const r of extracted) {
    if (r.status === "conflicting" || !r.evidence?.length) continue;
    const matches = [...openReq, ...reqs].filter((x) => x.area === r.area);
    let related = null;
    const isLinkedImplDetail =
      linkedReq &&
      linkedReq.origin === "implementation_detail" &&
      extracted.length === 1 &&
      (r.area === linkedReq.area ||
        (r.title && linkedReq.parent_id && reqs.some((pr) => pr.id === linkedReq.parent_id && pr.title === r.title)) ||
        /whatsapp/i.test(`${r.title} ${r.description}`) && /whatsapp/i.test(`${linkedReq.title} ${linkedReq.description}`) ||
        /contact\s+form/i.test(`${r.title} ${r.description}`) && /contact\s+form/i.test(`${linkedReq.title} ${linkedReq.description}`));
    const canMatchLinked =
      linkedReq &&
      (r.area === linkedReq.area ||
        isLinkedImplDetail ||
        (extracted.length === 1 && !["features", "technical", "budget", "timeline"].includes(r.area)));
    if (canMatchLinked) {
      related = linkedReq;
    } else {
      related = matches.find((x) => x.title === r.title) || null;
      if (!related && matches.length && !["features", "scope", "quality"].includes(r.area)) {
        related = matches[0];
      }
    }
    // If this reply selects one side of an active conflicting requirement (same area, unambiguous amount/date/relative choice), link directly to the conflict so Clarify and Review share one resolution operation.
    const activeConflict = reqs.find(
      (x) =>
        x.status === "conflicting" &&
        x.area === r.area &&
        x.sides?.a?.id &&
        x.sides?.b?.id &&
        !quickContextsDiffer(x.sides.a, x.sides.b, x),
    );
    let conflictMatch = null;
    if (activeConflict && r.area === "budget" && r.status === "confirmed") {
      const kA = quickBudgetKey(activeConflict.sides.a.description);
      const kB = quickBudgetKey(activeConflict.sides.b.description);
      const kR = quickBudgetKey(r.description);
      const currA = kA ? kA[0] : "";
      const currB = kB ? kB[0] : "";
      const numA = kA ? Number(kA.slice(1)) : NaN;
      const numB = kB ? Number(kB.slice(1)) : NaN;
      if (kA && kB && currA === currB && Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
        if (kR && kR === kA) {
          conflictMatch = { conflict: activeConflict, action: "keep_a", value: kA, other: kB };
        } else if (kR && kR === kB) {
          conflictMatch = { conflict: activeConflict, action: "keep_b", value: kB, other: kA };
        } else if (/\b(?:smaller|lower|lesser|cheaper|minimum)\b/i.test(r.description || "")) {
          conflictMatch = numA < numB
            ? { conflict: activeConflict, action: "keep_a", value: kA, other: kB }
            : { conflict: activeConflict, action: "keep_b", value: kB, other: kA };
        } else if (/\b(?:larger|higher|bigger|greater|maximum)\b/i.test(r.description || "")) {
          conflictMatch = numA > numB
            ? { conflict: activeConflict, action: "keep_a", value: kA, other: kB }
            : { conflict: activeConflict, action: "keep_b", value: kB, other: kA };
        }
      }
    }
    if (conflictMatch) {
      const { conflict: cf, action: cfAction } = conflictMatch;
      const winnerSide = cfAction === "keep_a" ? cf.sides.a : cf.sides.b;
      const loserSide = cfAction === "keep_a" ? cf.sides.b : cf.sides.a;
      const matchedQId = linkedQuestion && linkedQuestion.related === cf.id ? linkedQuestion.id : "";
      changes.push({
        related: cf.id,
        conflict_id: cf.id,
        conflict_action: cfAction,
        ...(matchedQId ? { question_id: matchedQId } : {}),
        title: cf.title,
        area: cf.area,
        description: winnerSide.description || r.description,
        status: "confirmed",
        reply_classification: "clearly_answers",
        conflict: true,
        affected_sections: computeAffectedBriefSections(p, cf.id, cf.area, true),
        reason: `Selects ${winnerSide.description} and marks ${loserSide.description} as superseded.`,
        impact: `Resolves only the ${cf.area} conflict. Other unresolved decisions remain open.`,
        evidence: r.evidence[0],
      });
      continue;
    }

    const existingReq = related ? findById(reqs, related.id) : null;
    const qId =
      linkedQuestion && existingReq && existingReq.id === linkedReq?.id
        ? linkedQuestion.id
        : "";
    const targetArea = existingReq && qId ? existingReq.area : r.area;
    const targetTitle = existingReq && qId ? existingReq.title : r.title;
    const evalCtx = { requirements: reqs, sources: p.sources || [] };
    const cls = classifyReplyAgainstRequirement(existingReq, r, linkedQuestion, linkedReq, evalCtx);
    const affectedSections = computeAffectedBriefSections(p, existingReq?.id || "", targetArea, cls.conflict);
    const isUnansweredReply = cls.reply_classification === "does_not_answer";
    const isPartialReply = cls.reply_classification === "partially_answers";
    const safeStatus = isUnansweredReply
      ? "unclear"
      : isPartialReply && r.status === "confirmed"
        ? "unclear"
        : r.status;
    changes.push({
      related: related ? related.id : "",
      ...(qId ? { question_id: qId } : {}),
      title: targetTitle,
      area: targetArea,
      description: r.description,
      status: safeStatus,
      ...(r.normalized && !isUnansweredReply ? { normalized: r.normalized } : {}),
      ...(r.polarity ? { polarity: r.polarity } : {}),
      ...(r.conditions ? { conditions: r.conditions } : {}),
      ...(r.change_kind ? { change_kind: r.change_kind } : {}),
      ...(cls.answer_state ? { answer_state: cls.answer_state } : {}),
      ...(cls.missing_explanation ? { missing_explanation: cls.missing_explanation } : {}),
      reply_classification: cls.reply_classification,
      ...(cls.conflict ? { conflict: true } : {}),
      affected_sections: affectedSections,
      reason: cls.conflict
        ? cls.conflict_reason
        : isUnansweredReply
          ? cls.missing_explanation || "This reply does not supply the requested value yet; saved as pending while keeping the question open."
          : qId
            ? isPartialReply
              ? cls.missing_explanation || "The client partially answered this question; additional detail is still needed."
              : "The client provided a direct answer to this clarification question."
            : cls.reply_classification === "new_requirement"
              ? `The client introduced a new ${targetArea} requirement.`
              : `The client supplied an updated detail about ${targetArea}.`,
      impact: isUnansweredReply
        ? "Pending only — will not confirm the requirement, create a deliverable, or change agreed scope."
        : (GAPS[targetArea] || ["", "", "Review scope, dependencies and delivery effort."])[2],
      evidence: r.evidence[0],
    });
  }
  if (!changes.length && linkedQuestion && linkedSource) {
    const evalCtx = { requirements: reqs, sources: p.sources || [] };
    const direct = buildDirectInlineChange(linkedQuestion, linkedReq, linkedSource, evalCtx);
    if (direct) {
      const cls = classifyReplyAgainstRequirement(linkedReq, direct, linkedQuestion, linkedReq, evalCtx);
      direct.reply_classification = cls.reply_classification;
      if (cls.reply_classification === "does_not_answer") {
        direct.status = "unclear";
        direct.reason = cls.missing_explanation || direct.reason;
      }
      if (cls.conflict) {
        direct.conflict = true;
        direct.reason = cls.conflict_reason;
      }
      direct.affected_sections = computeAffectedBriefSections(p, linkedReq?.id || "", direct.area, cls.conflict);
      changes.push(direct);
    } else {
      // Save non-committal/deferral inline reply in question history as pending without creating a confirmed proposal!
      const evalRes = evaluateAnswerDecision(linkedSource.text, linkedQuestion, linkedReq, evalCtx);
      if (!Array.isArray(linkedQuestion.responses)) linkedQuestion.responses = [];
      const resp = {
        id: uid(),
        source_id: linkedSource.id,
        text: String(linkedSource.text || "").trim(),
        at: now(),
        kind: evalRes.kind,
        note: evalRes.note,
        follow_up: evalRes.follow_up,
        decision: "unresolved",
      };
      linkedSource.submitted = true;
      linkedQuestion.responses.push(resp);
      linkedQuestion.follow_up = evalRes.follow_up;
      linkedQuestion.resolved = false;
      if (evalRes.kind === "partial") linkedQuestion.status = "partial";
      else if (linkedQuestion.status === "answered" || linkedQuestion.status === "manually_closed") {
        linkedQuestion.status = "open";
        delete linkedQuestion.closure_type;
      }
      appendQuestionHistory(p, linkedQuestion, evalRes.kind, {
        answer_text: resp.text,
        source_id: linkedSource.id,
        interpretation: evalRes.note,
        decision: evalRes.kind === "partial" ? "partial" : "unresolved",
      });
      return [];
    }
  }
  if (!changes.length) {
    throw new Problem("No supported changes found. Add more detail.");
  }
  return commitProposals(p, sources, changes, reqs);
}

function commitProposals(p, sources, changes, reqs) {
  const created = [];
  for (const c of changes) {
    const e = verify(c.evidence, sources);
    if (!e) {
      throw new Problem("A reply quotation could not be verified. Please retry.");
    }
    if (e.visual) c.status = "inferred";
    const old = c.related ? findById(reqs, c.related) : null;
    const dupPending = (p.changes || []).find(
      (ex) =>
        ex.decision === "pending" &&
        (ex.related || "") === (c.related || "") &&
        ex.area === c.area &&
        ex.title === c.title &&
        ex.status === c.status &&
        ex.evidence?.source === e.source &&
        String(ex.evidence?.quote || "").trim() === String(e.quote || "").trim(),
    );
    if (dupPending) {
      created.push(dupPending);
      continue;
    }
    c.evidence = e;
    c.id = uid();
    c.before = old ? structuredClone(old) : null;
    c.decision = "pending";
    p.changes.push(c);
    created.push(c);
  }
  for (const s of sources) s.submitted = true;
  return created;
}

export async function proposalsHybrid(p, sources) {
  if (!sources.length) {
    throw new Problem("Add a client reply or attach a file.");
  }
  guardAmbiguousAffirmation(p, sources);
  const reqs = p.analysis.requirements || [];
  const linkedSource = sources.find((s) => s.question);
  const linkedQuestion = linkedSource ? (p.questions || []).find((q) => q.id === linkedSource.question) : null;
  const linkedReq = linkedQuestion?.related ? reqs.find((r) => r.id === linkedQuestion.related) || null : null;
  const evalCtx = { requirements: reqs, sources: p.sources || [] };
  if (canTryGemini(p)) {
    const aiResult = await proposeWithGemini(sources, reqs, p.questions || [], p.title);
    if (aiResult.ok && aiResult.changes.length) {
      const validChanges = [];
      for (const c of aiResult.changes) {
        const e = verify(c.evidence, sources);
        if (!e) continue;
        const relatedExists = c.related && reqs.some((r) => r.id === c.related);
        const fallbackRelated = !relatedExists && linkedQuestion?.related && reqs.some((r) => r.id === linkedQuestion.related)
          ? linkedQuestion.related
          : "";
        const targetId = relatedExists ? c.related : fallbackRelated;
        const targetReq = targetId ? reqs.find((r) => r.id === targetId) || null : null;
        const candidate = {
          ...c,
          related: targetId,
          ...(linkedQuestion ? { question_id: linkedQuestion.id } : {}),
          evidence: e,
        };
        // Authoritative post-validation: Gemini output can NEVER turn a deferral or missing value into a confirmed fact.
        const cls = classifyReplyAgainstRequirement(targetReq, candidate, linkedQuestion, linkedReq, evalCtx);
        candidate.reply_classification = cls.reply_classification;
        if (cls.answer_state) candidate.answer_state = cls.answer_state;
        if (cls.missing_explanation) candidate.missing_explanation = cls.missing_explanation;
        if (cls.conflict) candidate.conflict = true;
        if (cls.reply_classification === "does_not_answer" && candidate.status === "confirmed") {
          candidate.status = "unclear";
          candidate.reason = cls.missing_explanation || candidate.reason;
        } else if (cls.reply_classification === "partially_answers" && candidate.status === "confirmed") {
          candidate.status = "unclear";
          candidate.reason = cls.missing_explanation || candidate.reason;
        }
        validChanges.push(candidate);
      }
      if (validChanges.length) {
        return commitProposals(p, sources, validChanges, reqs);
      }
    }
  }
  return proposals(p, sources);
}

export function submitQuestionAnswer(p, q, rawText) {
  const reqs = p.analysis?.requirements || [];
  const req = q.related ? reqs.find((r) => r.id === q.related) || null : null;
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) {
    throw new Problem("Enter an answer before saving.", "EMPTY_ANSWER", 422);
  }
  const evalCtx = { requirements: reqs, sources: p.sources || [] };
  const decision = evaluateAnswerDecision(trimmed, q, req, evalCtx);
  const source = addMessage(p, trimmed, "client reply", {
    reply: true,
    question: q.id,
    related_req: q.related || "",
    inline_answer: true,
  });
  if (!Array.isArray(q.responses)) q.responses = [];
  const resp = {
    id: uid(),
    source_id: source.id,
    text: trimmed,
    at: now(),
    kind: decision.kind,
    answer_state: decision.answer_state,
    reply_classification: decision.reply_classification,
    remaining_decision: decision.remaining_decision || "",
    note: decision.note,
    follow_up: decision.follow_up,
    decision: decision.kind === "clear" || decision.kind === "scope_change" ? "pending" : "unresolved",
  };
  if (decision.kind === "uncertain" || decision.kind === "does_not_answer") {
    source.submitted = true;
    q.responses.push(resp);
    q.follow_up = decision.follow_up;
    q.resolved = false;
    appendQuestionHistory(p, q, decision.kind, {
      answer_text: trimmed,
      source_id: source.id,
      interpretation: decision.note,
      decision: "unresolved",
    });
    if (q.status === "manually_closed" || q.status === "answered") {
      q.status = q.responses.some((r) => r.kind === "partial") ? "partial" : "open";
      delete q.closure_type;
      delete q.manual_closed_at;
      delete q.manual_close_reason;
    }
    return {
      kind: decision.kind,
      answer_state: decision.answer_state,
      reply_classification: "does_not_answer",
      status: q.status,
      remaining_decision: decision.remaining_decision,
      missing_explanation: decision.note,
      follow_up: q.follow_up,
      proposal_created: false,
      response: resp,
      proposals: [],
    };
  }
  if (decision.kind === "partial") {
    source.submitted = true;
    q.responses.push(resp);
    q.status = "partial";
    q.follow_up = decision.follow_up;
    q.resolved = false;
    appendQuestionHistory(p, q, "partial", {
      answer_text: trimmed,
      source_id: source.id,
      interpretation: decision.note,
      decision: "partial",
    });
    delete q.closure_type;
    delete q.manual_closed_at;
    delete q.manual_close_reason;
    return {
      kind: "partial",
      answer_state: "partial",
      reply_classification: "partially_answers",
      status: q.status,
      remaining_decision: decision.remaining_decision,
      missing_explanation: decision.note,
      follow_up: q.follow_up,
      proposal_created: false,
      response: resp,
      proposals: [],
    };
  }
  const created = proposals(p, [source]);
  const primaryCls = created[0]?.reply_classification || decision.reply_classification || "clearly_answers";
  const allUnanswered = created.length === 0 || created.every((c) => c.reply_classification === "does_not_answer");
  resp.proposal_id = created[0]?.id || "";
  resp.reply_classification = primaryCls;
  if (Array.isArray(q.history)) {
    for (const prev of q.history) {
      if (prev.decision === "pending") {
        prev.decision = "superseded";
      }
    }
  }
  q.responses.push(resp);
  q.last_proposal_id = resp.proposal_id;
  q.last_decision = allUnanswered ? "unresolved" : "pending";
  if (!allUnanswered) delete q.follow_up;
  appendQuestionHistory(p, q, allUnanswered ? "uncertain" : "proposed", {
    answer_text: trimmed,
    source_id: source.id,
    interpretation: created[0]?.reason || decision.note || "Proposed update awaiting approval.",
    previous_value: created[0]?.before?.status === "missing" ? "Not provided" : (created[0]?.before?.description || (req?.status === "missing" ? "Not provided" : req?.description) || "Not provided"),
    proposed_value: created[0]?.description || trimmed,
    decision: allUnanswered ? "unresolved" : "pending",
    proposal_id: resp.proposal_id,
  });
  // Saving an inline answer never resolves the question or modifies approved facts until accepted.
  if (q.status === "manually_closed" || q.status === "answered") {
    q.status = q.responses.some((r) => r.kind === "partial") ? "partial" : "open";
    q.resolved = false;
    delete q.closure_type;
  }
  return {
    kind: allUnanswered ? "uncertain" : decision.kind === "scope_change" ? "scope_change" : "clear",
    answer_state: allUnanswered ? "uncertain" : decision.answer_state,
    reply_classification: allUnanswered ? "does_not_answer" : primaryCls,
    status: q.status,
    remaining_decision: decision.remaining_decision || "",
    follow_up: allUnanswered ? (q.follow_up || decision.follow_up) : "",
    proposal_created: created.length > 0 && !allUnanswered,
    response: resp,
    proposals: created,
  };
}

export async function submitQuestionAnswerHybrid(p, q, rawText) {
  const reqs = p.analysis?.requirements || [];
  const req = q.related ? reqs.find((r) => r.id === q.related) || null : null;
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) {
    throw new Problem("Enter an answer before saving.", "EMPTY_ANSWER", 422);
  }
  const evalCtx = { requirements: reqs, sources: p.sources || [] };
  const decision = evaluateAnswerDecision(trimmed, q, req, evalCtx);
  if (decision.kind !== "clear" && decision.kind !== "scope_change") {
    return submitQuestionAnswer(p, q, rawText);
  }
  const source = addMessage(p, trimmed, "client reply", {
    reply: true,
    question: q.id,
    related_req: q.related || "",
    inline_answer: true,
  });
  const created = await proposalsHybrid(p, [source]);
  const primaryCls = created[0]?.reply_classification || decision.reply_classification || "clearly_answers";
  const allUnanswered = created.length === 0 || created.every((c) => c.reply_classification === "does_not_answer");
  if (!Array.isArray(q.responses)) q.responses = [];
  if (Array.isArray(q.history)) {
    for (const prev of q.history) {
      if (prev.decision === "pending") prev.decision = "superseded";
    }
  }
  const resp = {
    id: uid(),
    source_id: source.id,
    text: trimmed,
    at: now(),
    kind: allUnanswered ? "uncertain" : decision.kind,
    answer_state: allUnanswered ? "uncertain" : decision.answer_state,
    reply_classification: allUnanswered ? "does_not_answer" : primaryCls,
    note: allUnanswered ? (created[0]?.reason || decision.note) : decision.note || "",
    follow_up: allUnanswered ? decision.follow_up : "",
    decision: allUnanswered ? "unresolved" : "pending",
    proposal_id: created[0]?.id || "",
  };
  q.responses.push(resp);
  q.last_proposal_id = resp.proposal_id;
  q.last_decision = allUnanswered ? "unresolved" : "pending";
  if (!allUnanswered) delete q.follow_up;
  appendQuestionHistory(p, q, allUnanswered ? "uncertain" : "proposed", {
    answer_text: trimmed,
    source_id: source.id,
    interpretation: created[0]?.reason || decision.note || "Proposed update awaiting approval.",
    previous_value: created[0]?.before?.status === "missing" ? "Not provided" : (created[0]?.before?.description || (req?.status === "missing" ? "Not provided" : req?.description) || "Not provided"),
    proposed_value: created[0]?.description || trimmed,
    decision: allUnanswered ? "unresolved" : "pending",
    proposal_id: resp.proposal_id,
  });
  if (q.status === "manually_closed" || q.status === "answered") {
    q.status = q.responses.some((r) => r.kind === "partial") ? "partial" : "open";
    q.resolved = false;
    delete q.closure_type;
  }
  return {
    kind: allUnanswered ? "uncertain" : decision.kind === "scope_change" ? "scope_change" : "clear",
    answer_state: allUnanswered ? "uncertain" : decision.answer_state,
    reply_classification: allUnanswered ? "does_not_answer" : primaryCls,
    status: q.status,
    remaining_decision: decision.remaining_decision || "",
    follow_up: allUnanswered ? decision.follow_up : "",
    proposal_created: created.length > 0 && !allUnanswered,
    response: resp,
    proposals: created,
  };
}

export function updateQuestionStatus(p, q, inp = {}) {
  const target = inp.status;
  if (!["open", "answered", "removed"].includes(target)) {
    throw new Problem("Invalid request. Check your input.", "BAD_REQUEST", 400);
  }
  const req = q.related ? (p.analysis?.requirements || []).find((r) => r.id === q.related) || null : null;
  let hasApprovedEvidence =
    Boolean(req && ["confirmed", "excluded"].includes(req.status) && ((req.evidence || []).length > 0 || req.approved));
  if (hasApprovedEvidence && req && req.status === "confirmed") {
    const spec = detectRequiredFieldSpec(q, req);
    if (spec.required_value_type === "whatsapp_number" && !extractUsablePhoneNumber(req.description || "")) {
      hasApprovedEvidence = false;
    } else if (PURE_UNCERTAIN_RE.test(normalizeInlineText(req.description || "")) || DEFERRAL_CLAUSE_RE.test(normalizeInlineText(req.description || ""))) {
      hasApprovedEvidence = false;
    }
  }
  const beforeQ = {
    id: `question:${q.id}`,
    title: req?.title || q.text,
    status: q.status,
    closure_type: q.closure_type || "",
    resolved: Boolean(q.resolved),
    manual_close_reason: q.manual_close_reason || "",
  };

  if (target === "answered") {
    if (hasApprovedEvidence) {
      q.status = "answered";
      q.closure_type = "evidence";
      q.resolved = true;
      const h = addHistory(
        p,
        beforeQ,
        { ...beforeQ, status: q.status, closure_type: q.closure_type, resolved: true },
        `Marked question answered with approved evidence: ${req.title}`,
        "question_status",
        { entity: "question", question_id: q.id, decision_status: "answered" },
      );
      appendQuestionHistory(p, q, "accepted", {
        interpretation: "Closed using approved requirement evidence.",
        decision: "answered",
        history_id: h.id,
      });
      return h;
    }
    if (inp.confirm_manual !== true) {
      throw new Problem(
        "This question does not have an approved client answer yet. Confirm manual closure to mark it closed without confirming the linked requirement or raising readiness.",
        "CONFIRMATION_REQUIRED",
        422,
        { requires_confirmation: true, question_id: q.id },
      );
    }
    q.status = "manually_closed";
    q.closure_type = "manual_closed";
    q.resolved = true;
    q.manual_closed_at = now();
    q.manual_close_reason = String(inp.reason || "").trim() || "Manually closed without client evidence";
    const h = addHistory(
      p,
      beforeQ,
      { ...beforeQ, status: q.status, closure_type: q.closure_type, resolved: true, manual_close_reason: q.manual_close_reason },
      `Manually closed question without evidence: ${q.manual_close_reason}`,
      "question_status",
      { entity: "question", question_id: q.id, decision_status: "manually_closed" },
    );
    appendQuestionHistory(p, q, "manually_closed", {
      interpretation: q.manual_close_reason,
      decision: "manually_closed",
      source_label: "Editor decision",
      history_id: h.id,
    });
    return h;
  }
  if (target === "open") {
    const hasPartial = Array.isArray(q.responses) && q.responses.some((r) => r.kind === "partial");
    q.status = hasPartial && !inp.reset_partial ? "partial" : "open";
    q.resolved = false;
    delete q.closure_type;
    delete q.manual_closed_at;
    delete q.manual_close_reason;
    const h = addHistory(
      p,
      beforeQ,
      { ...beforeQ, status: q.status, closure_type: "", resolved: false, manual_close_reason: "" },
      `Reopened question: ${req?.title || q.text.slice(0, 80)}`,
      "question_status",
      { entity: "question", question_id: q.id, decision_status: "reopened" },
    );
    appendQuestionHistory(p, q, "reopened", {
      interpretation: "Reopened for further clarification. Previous answer history preserved.",
      decision: "reopened",
      source_label: "Editor decision",
      history_id: h.id,
    });
    return h;
  }
  if (target === "removed") {
    q.status = "removed";
    q.resolved = false;
    const h = addHistory(
      p,
      beforeQ,
      { ...beforeQ, status: "removed", resolved: false },
      `Removed question: ${req?.title || q.text.slice(0, 80)}`,
      "question_status",
      { entity: "question", question_id: q.id, decision_status: "removed" },
    );
    appendQuestionHistory(p, q, "removed", {
      interpretation: String(inp.reason || "").trim() || "Removed from open questions.",
      decision: "removed",
      source_label: "Editor decision",
      history_id: h.id,
    });
    return h;
  }
  return null;
}

export function decide(p, c, approve, data = {}) {
  if (c.decision !== "pending") {
    throw new Problem("Already reviewed.");
  }
  if (!approve) {
    c.decision = "rejected";
    c.decided_at = now();
    c.decided_by = validateString(data.actor || "editor", 80);
    const old = c.related ? (p.analysis.requirements || []).find((x) => x.id === c.related) : null;
    const h = old
      ? addHistory(p, old, old, `Rejected proposed reply update: ${c.title}`, "reject", {
          decision_status: "rejected",
          proposal_id: c.id,
          question_id: c.question_id || "",
          decided_at: c.decided_at,
          decided_by: c.decided_by,
        })
      : null;
    for (const q of p.questions || []) {
      if (q.id === c.question_id || q.last_proposal_id === c.id) {
        q.last_decision = "rejected";
        for (const resp of q.responses || []) {
          if (resp.proposal_id === c.id) resp.decision = "rejected";
        }
        appendQuestionHistory(p, q, "rejected", {
          answer_text: c.evidence?.quote || "",
          source_id: c.evidence?.source || "",
          interpretation: c.reason || "Proposal rejected during review.",
          previous_value: c.before?.description || old?.description || "Not specified",
          proposed_value: c.description,
          decision: "rejected",
          proposal_id: c.id,
          history_id: h?.id || "",
        });
      }
    }
    return h;
  }
  const reqs = p.analysis.requirements || [];
  // Route conflict-selecting Clarify proposals through the exact same validated operation as Review!
  if (c.conflict_id && c.conflict_action) {
    const cf = findById(reqs, c.conflict_id);
    if (!cf || cf.status !== "conflicting") {
      throw new Problem(
        "This conflict changed or was already resolved since the proposal was created. Refresh and compare before approving.",
        "CONFLICT",
        409,
        { stale: true, proposal_id: c.id, requirement_id: c.conflict_id },
      );
    }
    const text = validateString(data.description !== undefined ? data.description : c.description);
    const decidedAt = now();
    const decidedBy = validateString(data.actor || "editor", 80);
    const useCustom = data.description !== undefined && text !== c.description;
    const res = executeConflictResolution(
      p,
      cf,
      useCustom
        ? { action: "custom", resolution_text: text, reason: c.reason || "Approved via Clarify", actor: decidedBy }
        : { action: c.conflict_action, reason: c.reason || "Approved via Clarify", actor: decidedBy },
      false,
    );
    c.decision = "approved";
    c.decided_at = decidedAt;
    c.decided_by = decidedBy;
    const h = res?.history || p.history?.[p.history.length - 1] || null;
    if (h) {
      h.proposal_id = c.id;
      h.question_id = c.question_id || "";
    }
    return h;
  }
  const old = c.related ? findById(reqs, c.related) : null;
  const sameSourceRestricted = Boolean(old && old.scope_restricted_source && old.scope_restricted_source === c.evidence?.source);
  if (JSON.stringify(old) !== JSON.stringify(c.before) && !sameSourceRestricted) {
    throw new Problem(
      "The requirement changed since this proposal was created. Compare the latest version before approving.",
      "CONFLICT",
      409,
      {
        stale: true,
        proposal_id: c.id,
        requirement_id: old?.id || "",
        expected_before: c.before ? structuredClone(c.before) : null,
        current: old ? structuredClone(old) : null,
        proposed: {
          title: c.title,
          area: c.area,
          status: c.status,
          description: c.description,
        },
      },
    );
  }
  const beforeSnap = old ? structuredClone(old) : null;
  const text = validateString(data.description !== undefined ? data.description : c.description);
  const effectiveStatus = c.status;
  // Revalidate on approval and manual edit: reject invalid confirmed transitions (even from old clients).
  if (effectiveStatus === "confirmed") {
    const linkedQ = c.question_id
      ? (p.questions || []).find((q) => q.id === c.question_id) || null
      : (p.questions || []).find((q) => q.related && old && q.related === old.id) || null;
    if (c.reply_classification === "does_not_answer") {
      throw new Problem(
        "This proposal does not supply the missing value yet and cannot be confirmed. Edit it with the actual value or keep it pending.",
        "INVALID_CONFIRMATION",
        422,
      );
    }
    if (linkedQ || (old && /whatsapp/i.test(old.title || "") && /number/i.test(old.title || ""))) {
      const check = evaluateAnswerDecision(text, linkedQ || { text: old?.title || c.title }, old || { title: c.title, area: c.area }, {
        requirements: reqs,
        sources: p.sources || [],
      });
      if (check.kind === "uncertain" || check.kind === "does_not_answer") {
        throw new Problem(
          `Cannot confirm "${c.title}": ${check.note || check.missing_explanation}`,
          "INVALID_CONFIRMATION",
          422,
          { missing_explanation: check.missing_explanation, answer_state: check.answer_state },
        );
      }
    } else if (PURE_UNCERTAIN_RE.test(normalizeInlineText(text)) || DEFERRAL_CLAUSE_RE.test(normalizeInlineText(text))) {
      throw new Problem(
        `Cannot confirm "${c.title}" from a deferral or undecided statement. Provide the actual decision first.`,
        "INVALID_CONFIRMATION",
        422,
      );
    }
  }
  const evidence = c.evidence;
  const source = findById(p.sources, evidence.source);
  if (!evidence.visual) {
    addMessage(p, evidence.quote, "approval", {
      origin: source.id,
      attachment_id: evidence.attachment_id || null,
    });
  } else {
    addMessage(p, text, "interpretation", { origin: source.id });
  }
  const decidedAt = now();
  const decidedBy = validateString(data.actor || "editor", 80);
  c.decided_at = decidedAt;
  c.decided_by = decidedBy;
  const newReq = {
    ...(old ? structuredClone(old) : {}),
    id: old ? old.id : "r" + uid(),
    area: c.area,
    title: c.title,
    description: text,
    evidence: [evidence],
    original_wording: evidence.quote || old?.original_wording || "",
    status: c.status,
    reason: c.reason,
    impact: c.impact,
    priority: "high",
    question: "",
    manual: true,
    approved: true,
    approved_at: decidedAt,
    approved_by: decidedBy,
    origin: old?.origin || "reply_approval",
    rev: (old?.rev || 0) + 1,
  };
  if (c.normalized && text === c.description) {
    newReq.normalized = c.normalized;
  } else {
    delete newReq.normalized;
  }
  if (c.polarity) newReq.polarity = c.polarity;
  if (c.conditions) newReq.conditions = c.conditions;
  else delete newReq.conditions;
  if (c.change_kind) newReq.change_kind = c.change_kind;
  else delete newReq.change_kind;
  if (text !== c.description) {
    newReq.edit_support = recheckEditedSupport(newReq, p.sources);
    const note = addMessage(p, text, "editor decision");
    const verifiedNote = verify({ source: note.id, quote: text }, [note]);
    if (verifiedNote) newReq.evidence.push(verifiedNote);
  } else {
    newReq.verification_status = evidence.verification || "exact";
  }
  const deliverableSnapshots = (p.deliverables || []).map((d) => structuredClone(d));
  if (old) {
    for (const k of Object.keys(old)) {
      if (!(k in newReq)) delete old[k];
    }
    Object.assign(old, newReq);
  } else {
    reqs.push(newReq);
  }
  const scopeEffects = analyzeDecisionScopeEffects(text, c.status);
  const hasScopeRestriction =
    scopeEffects.enquiriesOnly ||
    scopeEffects.excludesPayment ||
    scopeEffects.excludesCheckout ||
    scopeEffects.excludesBooking ||
    scopeEffects.excludesOrdering;
  let extraSnapshots = [];
  if (hasScopeRestriction) {
    const res = applyScopeRestrictionsToProject(p, text, c.reason || "Approved client reply update", {
      source_id: newReq.id,
      origin_source: evidence.source,
      status: c.status,
      skip_ids: new Set([newReq.id]),
    });
    extraSnapshots = res.extraSnapshots;
  }
  const histEntry = addHistory(p, beforeSnap, newReq, c.reason, "approval", {
    decision_status: "approved",
    proposal_id: c.id,
    question_id: c.question_id || "",
    summary: `${newReq.title} updated${c.conflict ? " (conflict override)" : ""}`,
    ...(c.conflict ? { conflict_override: true } : {}),
    ...(extraSnapshots.length || hasScopeRestriction
      ? {
          side_snapshots: {
            extra_snapshots: extraSnapshots,
            deliverable_snapshots: deliverableSnapshots,
          },
        }
      : {}),
  });
  for (const role of p.analysis.perspectives || []) {
    if ((role.related || []).includes(newReq.id)) {
      role.finding = newReq.description;
    }
  }
  for (const edge of p.analysis.relationships || []) {
    if (edge.source === newReq.id || edge.target === newReq.id) {
      edge.status = "inferred";
      edge.evidence = [];
      edge.reason = `Review this connection in light of the approved ${newReq.area} change. It may affect delivery.`;
    }
  }
  c.decision = "approved";
  c.applied = text;
  c.applied_req_id = newReq.id;
  c.applied_history_id = histEntry.id;
  for (const q of p.questions || []) {
    if (q.id === c.question_id || q.last_proposal_id === c.id || (q.related && q.related === newReq.id)) {
      q.last_decision = "approved";
      q.answered_by_proposal = c.id;
      if (["confirmed", "excluded"].includes(newReq.status)) {
        q.closure_type = "evidence";
        q.status = "answered";
        q.resolved = true;
        delete q.follow_up;
        delete q.manual_closed_at;
        delete q.manual_close_reason;
      }
      for (const resp of q.responses || []) {
        if (resp.proposal_id === c.id) resp.decision = "approved";
      }
      appendQuestionHistory(p, q, "accepted", {
        answer_text: evidence?.quote || "",
        source_id: evidence?.source || "",
        interpretation: c.reason || "Approved client reply update.",
        previous_value: beforeSnap?.description || "Not specified",
        proposed_value: c.description,
        user_edit: text !== c.description ? text : "",
        decision: "accepted",
        proposal_id: c.id,
        history_id: histEntry.id,
      });
    }
  }
  if (c.area === "deliverables" && ["confirmed", "excluded"].includes(newReq.status) && c.reply_classification !== "does_not_answer") {
    const existingDeliv = (p.deliverables || []).find((d) => d.related === newReq.id && d.status !== "rejected");
    const st = c.status === "confirmed" ? "confirmed" : "proposed";
    if (existingDeliv) {
      existingDeliv.title = c.title;
      existingDeliv.description = text;
      existingDeliv.status = st;
      existingDeliv.scope_status = st;
      existingDeliv.related_reqs = [...new Set([...getSupportingReqIds(existingDeliv), newReq.id])];
      existingDeliv.manual = true;
    } else {
      p.deliverables.push({
        id: "d" + uid(),
        title: c.title,
        description: text,
        related: newReq.id,
        related_reqs: [newReq.id],
        status: st,
        scope_status: st,
        manual: true,
        done: false,
      });
    }
  }
  recompute(p);
  return histEntry;
}

export function editRequirement(p, r, data = {}) {
  const old = structuredClone(r);
  let action = "edit";
  let meta = {};
  if (data.restore) {
    const entryIndex = (p.history || []).findIndex((h) => h.id === data.restore);
    if (entryIndex === -1) {
      throw new Problem("Item not found.", "NOT_FOUND", 404);
    }
    const entry = p.history[entryIndex];
    if (entry.requirement !== r.id || !entry.before) {
      throw new Problem("No earlier version.");
    }
    const linkedIds = new Set(computeAffectedIds(p, r.id));
    // p.history is newest-first; items at index < entryIndex happened AFTER the target entry.
    const laterDependents = p.history
      .slice(0, entryIndex)
      .filter((h) => {
        if (h.type === "analysis" && h.changed_fields?.length === 0) return false;
        return h.requirement === r.id || linkedIds.has(h.requirement);
      })
      .map((h) => ({
        id: h.id,
        requirement: h.requirement,
        title: h.requirement_title || h.after?.title || h.requirement,
        type: h.type,
        at: h.at,
        reason: h.reason,
        decision_status: h.decision_status || "edited",
      }));
    if (laterDependents.length > 0 && data.confirm_overwrite !== true) {
      throw new Problem(
        "Later edits depend on this requirement. Review the impact and confirm before restoring.",
        "DEPENDENTS_CONFLICT",
        409,
        { dependents: laterDependents },
      );
    }
    const preservedOriginal = r.original_wording;
    for (const k of Object.keys(r)) delete r[k];
    Object.assign(r, structuredClone(entry.before));
    if (!r.original_wording && preservedOriginal) r.original_wording = preservedOriginal;
    r.rev = (old.rev || 1) + 1;

    // Reopen conflict sides, mutated sibling requirements, deliverables, edges, and remove any custom resolution item when undoing
    if (entry.side_snapshots) {
      const reqs = p.analysis?.requirements || [];
      const toRestore = [
        entry.side_snapshots.a,
        entry.side_snapshots.b,
        ...(Array.isArray(entry.side_snapshots.extra_snapshots) ? entry.side_snapshots.extra_snapshots : []),
      ];
      for (const snap of toRestore) {
        if (!snap?.id) continue;
        const target = reqs.find((x) => x.id === snap.id);
        if (target) {
          for (const k of Object.keys(target)) delete target[k];
          Object.assign(target, structuredClone(snap));
        } else {
          reqs.push(structuredClone(snap));
        }
      }
      if (entry.side_snapshots.created_id) {
        p.analysis.requirements = reqs.filter((x) => x.id !== entry.side_snapshots.created_id);
      }
      if (Array.isArray(entry.side_snapshots.deliverable_snapshots)) {
        p.deliverables = entry.side_snapshots.deliverable_snapshots.map((d) => structuredClone(d));
      }
      if (Array.isArray(entry.side_snapshots.conflict_edges)) {
        const rels = p.analysis.relationships || [];
        const keys = new Set(rels.map((e) => `${e.source}|${e.target}|${e.type}`));
        for (const ce of entry.side_snapshots.conflict_edges) {
          const k = `${ce.source}|${ce.target}|${ce.type}`;
          if (!keys.has(k)) {
            rels.push(structuredClone(ce));
            keys.add(k);
          }
        }
        p.analysis.relationships = rels;
      }
    }

    action = "restore";
    meta = {
      decision_status: entry.type === "conflict_resolution" ? "conflict_reopened" : "restored",
      restored_from: entry.id,
      ...(entry.side_snapshots ? { reopened_conflict: r.id } : {}),
    };
  } else {
    for (const key of ["title", "description"]) {
      if (key in data) {
        r[key] = validateString(data[key], key === "title" ? 180 : 4000);
      }
    }
    if ("status" in data) {
      if (r.status !== "inferred" || !["confirmed", "inferred", "rejected"].includes(data.status)) {
        throw new Problem("Invalid assumption status.");
      }
      r.status = data.status;
      if (r.status === "inferred") r.kept = true;
      if (r.status === "confirmed") {
        r.approved = true;
        r.manual_confirmed = true;
        r.verification_status = "manual_confirmed";
        delete r.rejected_reason;
      }
      if (r.status === "rejected") {
        r.approved = true;
        r.rejected_reason = validateString(data.reason || "Rejected during review", 500);
      }
    }
    const textChanged =
      ("title" in data && r.title !== old.title) ||
      ("description" in data && r.description !== old.description);
    if ("description" in data && r.description !== old.description) {
      delete r.normalized;
    }
    if (textChanged) {
      r.edit_support = recheckEditedSupport(r, p.sources);
    }
    r.manual = true;
    r.rev = (old.rev || 1) + 1;
    if (!r.original_wording && old.original_wording) r.original_wording = old.original_wording;
    meta = {
      decision_status:
        data.status === "confirmed"
          ? "manual_confirmed"
          : data.status === "rejected"
            ? "rejected"
            : "edited",
    };
  }
  const defaultReason =
    data.status === "confirmed"
      ? "Manually confirmed during review"
      : data.status === "rejected"
        ? "Rejected during review"
        : "Updated in review";
  const histEntry = addHistory(p, old, r, validateString(data.reason || defaultReason, 500), action, meta);
  recompute(p);
  return histEntry;
}

export function getAssistantSuggestions(p) {
  if (!p?.analysis) {
    return [
      "Summarize what I have added so far",
      "What information is still missing?",
    ];
  }
  const reqs = p.analysis.requirements || [];
  const prompts = ["Summarize this project", "What information is missing?"];
  if (p.analysis.readiness?.blocked) {
    prompts.push("Why is readiness capped?");
  }
  if (reqs.some((r) => r.status === "conflicting")) {
    prompts.push("Explain active conflicts");
  }
  if ((p.changes || []).some((c) => c.decision === "pending")) {
    prompts.push("What proposals are pending review?");
  }
  if (reqs.some((r) => r.status === "excluded")) {
    prompts.push("What is excluded from scope?");
  }
  if (reqs.some((r) => r.status === "confirmed")) {
    prompts.push("Show confirmed scope with proof");
  }
  if ((p.analysis.relationships || []).length) {
    prompts.push("What are the key dependencies and impacts?");
  }
  if ((p.history || []).length) {
    prompts.push("What changed recently?");
  }
  prompts.push("Give me a developer handover summary");
  prompts.push("List open client questions");
  return [...new Set(prompts)].slice(0, 6);
}

function isChangeRequestPrompt(text) {
  const s = String(text || "").trim();
  // Never treat clear read-only questions as mutation requests
  if (/^\s*(?:what|which|who|where|when|why|how|show|list|summarize|summarise|explain|give me|tell me|check|is|are|did|does|do|kya|kaun|kab|kitna|kitne|kahan|batao|dikhao)\b/i.test(s) && !/\b(?:change|update|set|add|remove|delete|exclude|kar\s+do|hata\s+do|badha\s+do)\s+(?:it|the|this|that|budget|deadline|timeline|login|payment)\s+to\b/i.test(s)) {
    return false;
  }
  if (/^\s*(?:please\s+|can you\s+|could you\s+|kindly\s+|we decided to\s+|let'?s\s+)?(?:change|update|set|add|remove|delete|modify|replace|increase|decrease|mark|approve|reject|resolve|exclude|drop|make|move)\b/i.test(s)) {
    return true;
  }
  // Hindi / Hinglish mutation commands (e.g. "budget 50k kar do", "login hata do", "deadline badha do")
  if (/\b(?:kar\s*do|kardo|kar\s*dijiye|hata\s*do|hatado|badha\s*do|ghata\s*do|jod\s*do|band\s*kar\s*do|replace\s*karo|change\s*karo|update\s*karo|delete\s*karo|remove\s*karo|add\s*karo)\b/i.test(s)) {
    return true;
  }
  if (/(?:कर\s*दो|कर\s*दीजिए|हटा\s*दो|बढ़ा\s*दो|घटा\s*दो|जोड़\s*दो|बदल\s*दो|बंद\s*कर\s*दो)/.test(s)) {
    return true;
  }
  return false;
}

export function helperDetailed(p, text) {
  const q = String(text || "").trim();
  const ql = q.toLowerCase();
  const checked_rev = typeof p?.rev === "number" ? p.rev : 0;
  const suggested_prompts = getAssistantSuggestions(p);
  const references = [];
  const detailsLines = [];
  const topicIds = [];

  const pushReqRef = (r) => {
    if (!r) return;
    if (r.id && !topicIds.includes(r.id)) topicIds.push(r.id);
    const ev = (r.evidence || [])[0];
    references.push({
      kind: ev ? "evidence" : "requirement",
      label: r.title,
      req_id: r.id,
      ...(ev ? { source: ev.source, quote: ev.quote || "", line: ev.line, paragraph: ev.paragraph } : {}),
    });
  };
  const wrap = (res) => ({
    ...res,
    checked_rev,
    topic: topicIds.slice(0, 6),
    suggested_prompts,
  });

  if (isChangeRequestPrompt(q)) {
    return wrap({
      answer:
        "I am read-only and cannot modify the project directly. Submit this change as a client reply or proposal so you can review the evidence and approve it safely.",
      details: `No requirements, budgets, deadlines, or brief sections were changed (checked rev v${checked_rev}).`,
      references: [],
      proposal_hint: {
        label: "Open Client clarification",
        suggested_text: q,
        target_tab: "clarify",
      },
    });
  }

  const a = p.analysis || { requirements: [], relationships: [] };
  if (!p.analysis) {
    const activeMsgs = (p.sources || []).filter((s) => !s.removed && (s.text || "").trim());
    const hintText = (p.hints || []).map((x) => `• ${x.text}`).join("\n");
    return wrap({
      answer: activeMsgs.length
        ? `This project has ${activeMsgs.length} source note(s) and has not been analysed yet. Run Analyse Project to extract requirements, gaps, and conflicts.`
        : "No project messages have been added yet. Add the client request first so I can answer using real project facts.",
      details: hintText || "Insufficient evidence to report budgets, deadlines, or confirmed scope.",
      references: activeMsgs.slice(0, 4).map((s, i) => ({
        kind: "evidence",
        label: s.original_name || s.filename || `Source ${i + 1}`,
        source: s.id,
        quote: (s.text || "").slice(0, 120),
      })),
      proposal_hint: null,
    });
  }

  const reqs = a.requirements || [];
  const reqMap = new Map(reqs.map((r) => [r.id, r]));
  const blockedIds = getConflictBlockedIds(a);
  const confirmed = reqs.filter((r) => r.status === "confirmed" && !blockedIds.has(r.id));
  const excluded = reqs.filter((r) => r.status === "excluded" && !blockedIds.has(r.id));
  const rejected = reqs.filter((r) => r.status === "rejected" && !r.resolved_conflict);
  const missing = reqs.filter((r) => r.status === "missing");
  const unclear = reqs.filter((r) => r.status === "unclear");
  const inferred = reqs.filter((r) => r.status === "inferred");
  const conflicts = reqs.filter((r) => r.status === "conflicting");
  const pendingProposals = (p.changes || []).filter((c) => c.decision === "pending");
  const openQs = (p.questions || []).filter((x) => x.status === "open" || x.status === "partial");
  const manuallyClosedQs = (p.questions || []).filter((x) => x.status === "manually_closed");
  const recentHistory = (p.history || []).slice(0, 8);

  const clientFacts = confirmed.filter((r) => !r.manual_confirmed && (r.evidence || []).length);
  const userDecisions = confirmed.filter((r) => r.manual_confirmed || r.approved || r.resolved_conflict);

  const formatReqState = (r) => {
    const tag = blockedIds.has(r.id)
      ? "Blocked by conflict"
      : r.status === "confirmed"
        ? r.manual_confirmed || !(r.evidence || []).length
          ? "User decision (confirmed)"
          : "Client fact (confirmed)"
        : r.status === "excluded"
          ? "Excluded"
          : r.status === "conflicting"
            ? "Active conflict"
            : r.status === "inferred"
              ? "AI inference (unconfirmed)"
              : r.status === "missing"
                ? "Missing"
                : r.status === "rejected"
                  ? "Superseded / rejected"
                  : "Unclear";
    const quote = r.evidence?.[0]?.quote ? ` — “${r.evidence[0].quote}”` : "";
    return `• [${tag}] ${r.title}: ${r.normalized || r.description}${quote}`;
  };

  // Follow-up resolution grounded in the CURRENT revision of the previously discussed topic
  const isFollowUp =
    /\b(?:it|that|this|those|them)\b/i.test(ql) &&
    /\b(?:source|proof|evidence|quote|confirmed|approved|who decided|why|still|current|status|where.*from)\b/i.test(ql);
  if (isFollowUp && Array.isArray(p.assistant) && p.assistant.length > 0) {
    const prevTurn = p.assistant[p.assistant.length - 1];
    const prevIds = [
      ...(Array.isArray(prevTurn.topic) ? prevTurn.topic : []),
      ...(prevTurn.references || []).map((ref) => ref.req_id).filter(Boolean),
    ].filter((id, idx, arr) => id && arr.indexOf(id) === idx);
    const liveReqs = prevIds.map((id) => reqMap.get(id)).filter(Boolean);
    if (liveReqs.length) {
      liveReqs.slice(0, 6).forEach(pushReqRef);
      const staleNote =
        typeof prevTurn.checked_rev === "number" && prevTurn.checked_rev !== checked_rev
          ? `Re-checked live project revision v${checked_rev} (previous answer was at v${prevTurn.checked_rev}).`
          : `Checked live project revision v${checked_rev}.`;
      return wrap({
        answer: `Current status for ${liveReqs.slice(0, 2).map((r) => `“${r.title}”`).join(" and ")}: ${liveReqs.slice(0, 2).map((r) => (blockedIds.has(r.id) ? "blocked by conflict" : r.status)).join(", ")}.`,
        details: `${staleNote}\n${liveReqs.slice(0, 6).map(formatReqState).join("\n")}`,
        references: references.slice(0, 6),
        proposal_hint: null,
      });
    }
  }

  // Readiness / score / cap intent
  if (/\b(?:readiness|ready|redy|score|cap|capped|percent|percentage|tayari|taiyari)\b|तैयारी|रेडीनेस/.test(ql)) {
    const rd = a.readiness || computeReadiness(p);
    for (const b of (rd.blockers || []).slice(0, 4)) {
      if (b.req_id && reqMap.has(b.req_id)) pushReqRef(reqMap.get(b.req_id));
      else if (b.question_id) references.push({ kind: "question", label: b.title, q_id: b.question_id });
    }
    if (rd.cap_reason) detailsLines.push(`Cap: ${rd.cap_reason}`);
    for (const d of rd.deductions || []) {
      detailsLines.push(`• ${d.label}: ${d.points === 0 ? "0 pts (informational)" : `${d.points} pts`} — ${d.reason}`);
    }
    if (rd.next_action) detailsLines.push(`Recommended next step: ${rd.next_action.label}`);
    return wrap({
      answer: `Current readiness is ${rd.score}% (rev v${checked_rev}). ${rd.summary}`,
      details: detailsLines.join("\n") || "All relevant project areas are defined.",
      references: references.slice(0, 6),
      proposal_hint: null,
    });
  }

  // Conflict / blocker intent
  if (/conflict|contradict|disagree|\b(?:rok|blocked|takrav|takraav|atka)\b|विवाद|टकराव|रोक/.test(ql)) {
    conflicts.slice(0, 8).forEach(pushReqRef);
    const resolvedConflicts = reqs.filter((r) => r.resolved_conflict);
    for (const c of conflicts) {
      detailsLines.push(`• [Active] ${c.title} (${c.conflict_kind === "possible_dependency" ? "possible dependency" : "verified contradiction"}): ${c.incompatibility || c.description}`);
    }
    for (const rc of resolvedConflicts.slice(0, 3)) {
      detailsLines.push(`• [Historical / Resolved] ${rc.title}: ${rc.resolution?.label || "Resolved"}`);
    }
    return wrap({
      answer: conflicts.length
        ? `${conflicts.length} active conflict(s) need resolution (not yet confirmed): ${conflicts.map((c) => c.title).join("; ")}.`
        : resolvedConflicts.length
          ? `There are no active conflicts. ${resolvedConflicts.length} earlier conflict(s) have already been resolved.`
          : "There are no active conflicts in this project.",
      details: detailsLines.join("\n") || "All checked claims are currently compatible or scoped separately.",
      references: references.slice(0, 8),
      proposal_hint: null,
    });
  }

  // Pending proposals vs current approved commitments intent
  if (/\b(?:pending|proposal|proposals|awaiting|unapproved)\b|लंबित/.test(ql)) {
    for (const c of pendingProposals.slice(0, 8)) {
      detailsLines.push(`• [Pending — NOT applied yet] ${c.title}: ${c.description} (${c.status})`);
      if (c.evidence?.source) {
        references.push({ kind: "evidence", label: c.title, source: c.evidence.source, quote: c.evidence.quote || "", req_id: c.related || "" });
      } else if (c.related && reqMap.has(c.related)) {
        pushReqRef(reqMap.get(c.related));
      }
    }
    if (confirmed.length) {
      detailsLines.push(`Current approved commitments (${confirmed.length}): ${confirmed.slice(0, 6).map((r) => r.title).join(", ")}.`);
    }
    return wrap({
      answer: pendingProposals.length
        ? `${pendingProposals.length} pending proposal(s) await your review. They are NOT part of the approved scope yet.`
        : `No pending proposals are awaiting review. ${confirmed.length} commitment(s) are currently confirmed.`,
      details: detailsLines.join("\n"),
      references: references.slice(0, 8),
      proposal_hint: null,
    });
  }

  // Recent approved changes / history intent
  if (/recent|changed|history|approved|undo|redo|update|बदला|हिस्ट्री|चेंज/.test(ql)) {
    const interesting = recentHistory.filter((h) => h.decision_status !== "updated" || h.changed_fields?.length);
    for (const h of interesting.slice(0, 6)) {
      const stateTag = h.undone ? "undone / historical" : h.decision_status || h.type;
      detailsLines.push(`• [${stateTag}] ${h.requirement_title || h.requirement}: ${h.reason}`);
      if (reqMap.has(h.requirement)) references.push({ kind: "requirement", label: h.requirement_title || h.requirement, req_id: h.requirement });
    }
    if (pendingProposals.length) {
      detailsLines.push(`Separate from history: ${pendingProposals.length} pending proposal(s) still awaiting approval.`);
    }
    return wrap({
      answer: interesting.length
        ? `Recent history (${interesting.length} entries, rev v${checked_rev}): ${interesting.slice(0, 3).map((h) => `${h.requirement_title || h.requirement} [${h.undone ? "undone" : h.decision_status || h.type}]`).join(", ")}.`
        : "No manual edits, approvals, or conflict resolutions have been recorded yet.",
      details: detailsLines.join("\n"),
      references: references.slice(0, 6),
      proposal_hint: null,
    });
  }

  // Exclusions intent
  if (/exclu|out of scope|not included|nahi chahiye|nhi chahiye|nahi banan|nhi banan|nahi rakhn|\bbahar\b|\bbahr\b|नहीं चाहिए|नहीं बनाना|हटाया|बाहर/.test(ql)) {
    for (const r of excluded.slice(0, 10)) {
      detailsLines.push(formatReqState(r));
      pushReqRef(r);
    }
    if (rejected.length) {
      detailsLines.push(`Note (historical / rejected assumptions, separate from active exclusions): ${rejected.slice(0, 4).map((r) => r.title).join(", ")}.`);
    }
    return wrap({
      answer: excluded.length
        ? `${excluded.length} active exclusion(s) recorded: ${excluded.map((r) => r.title).join(", ")}.`
        : "No active exclusions are recorded in the current project scope.",
      details: detailsLines.join("\n") || "Insufficient evidence to claim any feature is excluded.",
      references: references.slice(0, 8),
      proposal_hint: null,
    });
  }

  // Direct budget / timeline / deadline / audience factual queries (BEFORE generic dependencies!)
  const isBudgetAsk =
    /\b(?:budget|bujet|buget|budgt|cost|price|amount|rupee|kharch|kharcha|paisa|paise|lagat|fees?)\b|बजट|कीमत|खर्च|लागत|पैसे/.test(ql);
  const isTimelineAsk =
    /\b(?:deadline|deadlin|dedline|timeline|timelin|launch|due date|when|kab\s*tak|tarikh|tareekh|samay)\b|डेडलाइन|समय\s*सीमा|तारीख|अंतिम\s*तिथि|कब/.test(ql);
  const isAudienceAsk =
    /\b(?:audience|who is this for|target users?|kiske liye|kaun use|kon use|grahak)\b|ऑडियंस|किसके लिए|ग्राहक/.test(ql);
  const isDependAsk = /depend|impact|deliverable|link|graph|relationship|prereq|निर्भर/.test(ql);

  if (
    (isBudgetAsk || isTimelineAsk || isAudienceAsk) &&
    !/handover|conflict/.test(ql)
  ) {
    const checkArea = (areaKey, label) => {
      const areaReqs = reqs.filter((r) => r.area === areaKey && r.status !== "rejected");
      const conf = areaReqs.filter((r) => r.status === "confirmed" && !blockedIds.has(r.id));
      const cnf = areaReqs.filter((r) => r.status === "conflicting" || blockedIds.has(r.id));
      const inf = areaReqs.filter((r) => r.status === "inferred");
      const open = areaReqs.filter((r) => ["missing", "unclear", "inferred"].includes(r.status));
      const pend = pendingProposals.filter((c) => c.area === areaKey || (c.related && areaReqs.some((r) => r.id === c.related)));

      [...conf, ...cnf, ...open].slice(0, 6).forEach(pushReqRef);
      for (const r of [...conf, ...cnf, ...open]) detailsLines.push(formatReqState(r));
      for (const c of pend) {
        detailsLines.push(`• [Pending proposal — NOT approved yet] ${c.title}: ${c.description}`);
      }
      if (isDependAsk) {
        const names = {};
        for (const x of [...reqs, ...(p.deliverables || [])]) names[x.id] = x.title;
        const areaIds = new Set(areaReqs.map((r) => r.id));
        const relatedRels = (a.relationships || []).filter((e) => areaIds.has(e.source) || areaIds.has(e.target));
        for (const e of relatedRels.slice(0, 5)) {
          detailsLines.push(`• Dependency: ${names[e.source] || e.source} → ${names[e.target] || e.target} (${e.type}, ${e.status})`);
        }
      }
      if (conf.length && !cnf.length) {
        const factKind = conf.every((r) => r.manual_confirmed || !(r.evidence || []).length)
          ? "user decision"
          : "evidenced commitment";
        const notes = [];
        if (inf.length) notes.push(`${inf.length} unconfirmed assumption(s) also noted`);
        if (pend.length) notes.push(`${pend.length} pending proposal(s) awaiting review`);
        return wrap({
          answer: `Confirmed ${label} (${factKind}, rev v${checked_rev}): ${conf.map((r) => r.normalized || r.description).join(" · ")}.${notes.length ? ` (${notes.join("; ")}.)` : ""}`,
          details: detailsLines.join("\n"),
          references: references.slice(0, 6),
          proposal_hint: null,
        });
      }
      if (cnf.length) {
        return wrap({
          answer: `No single ${label} is confirmed yet — there is an active conflict requiring resolution before finalizing.`,
          details: detailsLines.join("\n"),
          references: references.slice(0, 6),
          proposal_hint: null,
        });
      }
      if (open.length || pend.length) {
        return wrap({
          answer: `Insufficient approved evidence: ${label} is not confirmed yet (${open.length ? `${open.length} open item(s)` : ""}${open.length && pend.length ? ", " : ""}${pend.length ? `${pend.length} pending proposal(s)` : ""}).`,
          details: detailsLines.join("\n"),
          references: references.slice(0, 6),
          proposal_hint: null,
        });
      }
      return wrap({
        answer: `Insufficient evidence: no ${label} is recorded in the current project.`,
        details: "Add the client's answer in Client clarification to confirm this detail.",
        references: [],
        proposal_hint: null,
      });
    };

    if (isBudgetAsk) return checkArea("budget", "budget");
    if (isTimelineAsk) return checkArea("timeline", "timeline");
    return checkArea("audience", "audience");
  }

  // Dependencies / impacts intent (no longer captures "deadline"!)
  if (isDependAsk) {
    const names = {};
    for (const x of [...reqs, ...(p.deliverables || [])]) names[x.id] = x.title;
    const rels = a.relationships || [];
    for (const e of rels.slice(0, 10)) {
      detailsLines.push(`• ${names[e.source] || e.source} → ${names[e.target] || e.target} (${e.type}, ${e.status}): ${e.reason}`);
      if (reqMap.has(e.source)) pushReqRef(reqMap.get(e.source));
    }
    return wrap({
      answer: rels.length
        ? `Found ${rels.length} tracked connection(s) across requirements and deliverables.`
        : "No dependencies have been identified yet. Check scope and delivery dates with the client.",
      details: detailsLines.join("\n"),
      references: references.slice(0, 6),
      proposal_hint: null,
    });
  }

  // Developer handover summary
  if (/handover|developer|build|dev summary|technical|हैंडओवर|डेवलपर/.test(ql)) {
    const instr = (p.brief || []).find((s) => s.id === "instruction")?.text || "";
    const delivs = deriveActiveDeliverables(p);
    const rd = a.readiness || computeReadiness(p);
    detailsLines.push(`Readiness: ${rd.score}%${rd.capped ? ` (capped at ${rd.cap_limit}% — ${rd.active_conflicts} active conflict(s))` : ""}`);
    detailsLines.push(instr ? `Instruction: ${instr}` : "Instruction: Not generated yet.");
    detailsLines.push(`Confirmed (${confirmed.length}): ${confirmed.map((r) => r.title).join(", ") || "None"}`);
    detailsLines.push(`Exclusions (${excluded.length}): ${excluded.map((r) => r.title).join(", ") || "None"}`);
    detailsLines.push(`Deliverables (${delivs.length}): ${delivs.map((d) => `${d.done ? "[x]" : "[ ]"} ${d.title}`).join(", ") || "None"}`);
    detailsLines.push(`Open / unapproved: ${conflicts.length} conflict(s), ${pendingProposals.length} pending proposal(s), ${missing.length} missing, ${unclear.length} unclear, ${inferred.length} AI assumption(s).`);
    confirmed.slice(0, 4).forEach(pushReqRef);
    return wrap({
      answer: `Developer handover for “${p.title}” (rev v${checked_rev}, ${rd.score}% ready): ${confirmed.length} confirmed item(s), ${excluded.length} exclusion(s), ${delivs.length} active deliverable(s), and ${conflicts.length} active conflict(s).`,
      details: detailsLines.join("\n"),
      references: references.slice(0, 6),
      proposal_hint: null,
    });
  }

  // Confirmed scope with proof
  if (/confirm|proof|evidence|fact|agreed|scope|source|quote|सबूत|प्रमाण/.test(ql) && !/missing|gap|question|handover|summar/.test(ql)) {
    for (const r of confirmed.slice(0, 10)) {
      detailsLines.push(formatReqState(r));
      pushReqRef(r);
    }
    for (const r of excluded.slice(0, 5)) {
      detailsLines.push(formatReqState(r));
      pushReqRef(r);
    }
    if (pendingProposals.length) {
      detailsLines.push(`Separate from confirmed scope: ${pendingProposals.length} pending proposal(s) awaiting approval.`);
    }
    return wrap({
      answer: confirmed.length
        ? `${clientFacts.length} client-evidenced fact(s), ${userDecisions.length} manual confirmation(s), and ${excluded.length} exclusion(s) (rev v${checked_rev}).`
        : "Insufficient evidence: no confirmed requirements are recorded yet.",
      details: detailsLines.join("\n"),
      references: references.slice(0, 8),
      proposal_hint: null,
    });
  }

  // Client questions intent
  if (/question|ask client|clarif|\bsawal\b|\bprashn\b|सवाल|प्रश्न/.test(ql)) {
    for (const x of openQs.slice(0, 10)) {
      detailsLines.push(`• [${x.priority}${x.status === "partial" ? " · partial" : ""}] ${x.text}`);
      references.push({ kind: "question", label: x.text.slice(0, 70), q_id: x.id });
      if (x.related && !topicIds.includes(x.related)) topicIds.push(x.related);
    }
    for (const mq of manuallyClosedQs.slice(0, 4)) {
      detailsLines.push(`• [Manually closed — still lacks evidence] ${mq.text}`);
      references.push({ kind: "question", label: mq.text.slice(0, 70), q_id: mq.id });
    }
    return wrap({
      answer: openQs.length
        ? `${openQs.length} open clarification question(s) are ready for the client${manuallyClosedQs.length ? ` (${manuallyClosedQs.length} manually closed without evidence)` : ""}.`
        : manuallyClosedQs.length
          ? `No open questions remain, though ${manuallyClosedQs.length} question(s) were manually closed without client evidence.`
          : "No open client questions remain.",
      details: detailsLines.join("\n"),
      references: references.slice(0, 6),
      proposal_hint: null,
    });
  }

  // Missing / unclear / assumptions intent
  if (/missing|gap|unclear|unknown|assum|\bopen\b|कमी|अधूरा/.test(ql)) {
    const open = [...conflicts, ...missing, ...unclear, ...inferred];
    for (const r of open.slice(0, 12)) {
      const label = r.status === "inferred" ? "AI inference" : r.status === "conflicting" ? "Conflict" : r.status === "missing" ? "Unknown / missing" : "Unclear";
      detailsLines.push(`• [${label}] ${r.title}: ${r.question || r.reason || r.description}`);
      pushReqRef(r);
    }
    if (manuallyClosedQs.length) {
      detailsLines.push(`Note: ${manuallyClosedQs.length} question(s) were manually closed without evidence and remain unconfirmed.`);
    }
    return wrap({
      answer: open.length
        ? `${missing.length} missing, ${unclear.length} unclear, ${inferred.length} assumption(s), and ${conflicts.length} active conflict(s).`
        : "No missing details or open assumptions are currently flagged.",
      details: detailsLines.join("\n"),
      references: references.slice(0, 8),
      proposal_hint: null,
    });
  }

  // Grounded plain-language simpler brief explanation & general summary
  const isSimpleBriefAsk =
    /\b(?:simpl(?:e|er|ify)|plain\s+language|easy\s+to\s+understand|explain\s+(?:the\s+|this\s+)?brief)\b/i.test(ql);
  const isSummaryAsk =
    isSimpleBriefAsk || /\b(?:summar|overview|brief me|what is this project|tell me about|about this project)\b|सारांश/.test(ql);
  if (!isSummaryAsk && q.length >= 3) {
    const stopWords = new Set([
      "what", "which", "who", "where", "when", "why", "how", "is", "are", "was", "were", "the", "a", "an",
      "this", "that", "there", "have", "has", "do", "does", "did", "can", "could", "will", "would", "if",
      "we", "our", "you", "for", "of", "in", "on", "to", "with", "about", "any", "and", "or", "not", "skip",
      "kya", "hai", "hain", "ya", "nahi", "nhi", "ka", "ki", "ke", "me", "mein", "par", "pe", "ko", "batao",
      "क्या", "है", "हैं", "या", "नहीं", "का", "की", "के", "में", "पर", "को", "बताओ",
    ]);
    const tokens = ql
      .replace(/[?.,!'"():;—–\-]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !stopWords.has(t));
    // Map common Hindi/Hinglish domain words to English stems so cross-lingual queries still ground accurately
    const crossLang = {
      "ऑनलाइन": "online",
      "पेमेंट": "payment",
      "भुगतान": "payment",
      "लॉगिन": "login",
      "साइन": "sign",
      "ऐप": "app",
      "मोबाइल": "mobile",
      "वेबसाइट": "website",
      "बैकएंड": "backend",
      "टेक": "technology",
    };
    const expandedTokens = [...new Set(tokens.flatMap((t) => (crossLang[t] ? [t, crossLang[t]] : [t])))];
    if (expandedTokens.length) {
      const scored = reqs
        .map((r) => {
          const hay = `${r.title} ${r.normalized || ""} ${r.description || ""} ${(r.evidence || []).map((e) => e.quote || "").join(" ")}`.toLowerCase();
          const hits = expandedTokens.filter((t) => hay.includes(t) || (t.length >= 5 && hay.includes(t.slice(0, 4)))).length;
          return { r, hits };
        })
        .filter((x) => x.hits > 0)
        .sort((a2, b2) => b2.hits - a2.hits);
      if (scored.length) {
        const top = scored.slice(0, 4).map((x) => x.r);
        const head = top[0];
        const headHay = `${head.title} ${head.normalized || ""} ${head.description || ""} ${(head.evidence || []).map((e) => e.quote || "").join(" ")}`.toLowerCase();
        const specificTechTerms = expandedTokens.filter((t) =>
          ["backend", "database", "hosting", "server", "framework", "cloud", "aws", "azure", "gcp", "docker", "graphql", "redis", "mongodb", "postgres", "mysql", "auth", "oauth"].includes(t),
        );
        const missingSpecific = specificTechTerms.filter((t) => !headHay.includes(t));
        top.forEach(pushReqRef);
        for (const r of top) detailsLines.push(formatReqState(r));
        if (specificTechTerms.length && missingSpecific.length === specificTechTerms.length) {
          return wrap({
            answer: `Insufficient evidence in rev v${checked_rev} for “${missingSpecific.join(", ")}”. The closest related item is “${head.title}” (${head.status}), which does not specify ${missingSpecific.join(", ")}.`,
            details: detailsLines.join("\n"),
            references: references.slice(0, 6),
            proposal_hint: null,
          });
        }
        const statusText = blockedIds.has(head.id) ? "blocked by conflict" : head.status;
        return wrap({
          answer: `Based on rev v${checked_rev}, found ${scored.length} related item(s): “${head.title}” is ${statusText}${top.length > 1 ? ` (also matched: ${top.slice(1).map((r) => `${r.title} [${r.status}]`).join(", ")})` : ""}.`,
          details: detailsLines.join("\n"),
          references: references.slice(0, 6),
          proposal_hint: null,
        });
      }
      const isDirectQuestion = /\?/.test(q) || /^\s*(?:is|are|does|do|can|could|what|which|who|where|when|how)\b/i.test(q);
      if (isDirectQuestion) {
        return wrap({
          answer: `Insufficient evidence in rev v${checked_rev}: nothing in the current approved scope or source notes directly answers “${q.slice(0, 80)}”.`,
          details: "Ask the client via Client clarification to confirm this detail before adding it to the brief.",
          references: [],
          proposal_hint: null,
        });
      }
    }
  }

  // Plain-language brief explanation (clearly separating confirmed, excluded, open, and Draft status)
  if (isSimpleBriefAsk) {
    const rd = a.readiness || computeReadiness(p);
    const isDraftBrief = conflicts.length > 0 || missing.length > 0 || unclear.length > 0 || pendingProposals.length > 0;
    const budget = confirmed.find((r) => r.area === "budget");
    const timeline = confirmed.find((r) => r.area === "timeline");
    detailsLines.push(`Status: ${isDraftBrief ? "Draft (open details or conflicts remain)" : "Ready (no blocking conflicts or open gaps)"} · Readiness ${rd.score}%`);
    detailsLines.push(`Confirmed: ${confirmed.length ? confirmed.slice(0, 8).map((r) => r.title).join(", ") : "None yet"}`);
    detailsLines.push(`Exclusions: ${excluded.length ? excluded.map((r) => r.title).join(", ") : "None recorded"}`);
    detailsLines.push(`Open / undecided: ${missing.length + unclear.length + inferred.length} item(s) · Conflicts: ${conflicts.length} · Pending proposals: ${pendingProposals.length}`);
    if (budget) detailsLines.push(`Budget: ${budget.normalized || budget.description}`);
    if (timeline) detailsLines.push(`Timeline: ${timeline.description}`);
    [...confirmed.slice(0, 3), ...conflicts.slice(0, 2)].forEach(pushReqRef);
    return wrap({
      answer: `In plain language, “${p.title}” is currently a ${isDraftBrief ? "Draft" : "Ready"} brief at rev v${checked_rev}: ${confirmed.length} confirmed item(s), ${excluded.length} exclusion(s), and ${conflicts.length + missing.length + unclear.length} unresolved item(s).`,
      details: detailsLines.join("\n"),
      references: references.slice(0, 6),
      proposal_hint: null,
    });
  }

  // Default: concise project summary clearly separating fact types
  const budget = confirmed.find((r) => r.area === "budget");
  const timeline = confirmed.find((r) => r.area === "timeline");
  const rd = a.readiness || computeReadiness(p);
  detailsLines.push(`Client facts (evidenced): ${clientFacts.length} requirement(s)`);
  detailsLines.push(`User decisions (manual/approved): ${userDecisions.length} item(s)`);
  detailsLines.push(`AI inferences / assumptions: ${inferred.length} item(s)`);
  detailsLines.push(`Pending proposals (not applied): ${pendingProposals.length} item(s)`);
  detailsLines.push(`Unknown / missing details: ${missing.length} item(s) · Unclear: ${unclear.length} · Conflicts: ${conflicts.length}`);
  detailsLines.push(`Budget: ${budget ? budget.normalized || budget.description : "Not confirmed in source evidence"}`);
  detailsLines.push(`Timeline: ${timeline ? timeline.description : "Not confirmed in source evidence"}`);
  if (rd.cap_reason) detailsLines.push(`Readiness note: ${rd.cap_reason}`);
  [...confirmed.slice(0, 3), ...conflicts.slice(0, 2)].forEach(pushReqRef);
  const blockTag = conflicts.length
    ? " (capped — active conflict)"
    : rd.blocked
      ? " (blocked — pending conflict)"
      : "";
  return wrap({
    answer: `“${p.title}” readiness is ${rd.score}%${blockTag} (rev v${checked_rev}). Confirmed: ${confirmed.length}, Exclusions: ${excluded.length}, Missing/Unclear: ${missing.length + unclear.length}, Assumptions: ${inferred.length}, Conflicts: ${conflicts.length}, Pending proposals: ${pendingProposals.length}.`,
    details: detailsLines.join("\n"),
    references: references.slice(0, 6),
    proposal_hint: null,
  });
}

export function helper(p, text) {
  return helperDetailed(p, text).answer;
}

export function getImpactPreview(p, reqId) {
  const a = p.analysis || { requirements: [], relationships: [] };
  const reqs = a.requirements || [];
  const deliverables = p.deliverables || [];
  const target = reqs.find((r) => r.id === reqId) || deliverables.find((d) => d.id === reqId);
  if (!target) {
    throw new Problem("Item not found.", "NOT_FOUND", 404);
  }
  const rels = (a.relationships || []).filter((e) => e.source === reqId || e.target === reqId);
  const nameOf = (id) =>
    reqs.find((r) => r.id === id) || deliverables.find((d) => d.id === id);

  const prerequisites = rels
    .filter((e) => e.target === reqId)
    .map((e) => {
      const other = nameOf(e.source);
      return {
        id: e.source,
        title: other?.title || e.source,
        status: other?.status || "",
        type: e.type,
        edge_status: e.status,
        reason: e.reason,
        conflict_id: e.conflict_id || null,
      };
    });
  const downstream = rels
    .filter((e) => e.source === reqId)
    .map((e) => {
      const other = nameOf(e.target);
      return {
        id: e.target,
        title: other?.title || e.target,
        status: other?.status || "",
        type: e.type,
        edge_status: e.status,
        reason: e.reason,
        conflict_id: e.conflict_id || null,
      };
    });

  const connectedIds = new Set(rels.flatMap((e) => [e.source, e.target]).filter((id) => id !== reqId));
  const affected_requirements = reqs
    .filter((r) => connectedIds.has(r.id) && r.status !== "rejected")
    .map((r) => ({ id: r.id, title: r.title, area: r.area, status: r.status }));

  const affected_deliverables = deliverables
    .filter((d) => d.id !== reqId && (d.related === reqId || connectedIds.has(d.id)))
    .map((d) => ({ id: d.id, title: d.title, status: d.status, done: !!d.done }));

  const qScope = new Set([reqId, ...connectedIds]);
  const affected_questions = (p.questions || [])
    .filter((q) => q.status !== "removed" && qScope.has(q.related))
    .map((q) => ({ id: q.id, text: q.text, status: q.status, priority: q.priority, related: q.related }));

  const summary =
    affected_requirements.length || affected_deliverables.length || affected_questions.length
      ? `${affected_requirements.length} requirement(s), ${affected_deliverables.length} deliverable(s), and ${affected_questions.length} question(s) are linked to “${target.title}”.`
      : `No other items are directly linked to “${target.title}”.`;

  return {
    requirement: { id: target.id, title: target.title, area: target.area || "deliverables", status: target.status },
    prerequisites,
    downstream,
    affected_requirements,
    affected_deliverables,
    affected_questions,
    relationships: rels,
    summary,
  };
}

function normalizeScopeText(raw) {
  let t = String(raw || "").toLowerCase();
  // Normalize Devanagari terms into English equivalents for generalized matching
  t = t
    .replace(/पूछताछ|इंक्वायरी|इन्क्वायरी|संपर्क/g, " enquiry ")
    .replace(/केवल|सिर्फ/g, " only ")
    .replace(/एडवांस\s+भुगतान|अग्रिम\s+भुगतान|पहले\s+भुगतान/g, " prepaid payment ")
    .replace(/भुगतान|पेमेंट/g, " payment ")
    .replace(/ऑनलाइन/g, " online ")
    .replace(/ऑफलाइन/g, " offline ")
    .replace(/चेकआउट/g, " checkout ")
    .replace(/बुकिंग|अपॉइंटमेंट/g, " booking ")
    .replace(/ऑर्डर/g, " order ")
    .replace(/नहीं|नही|मत/g, " no ")
    .replace(/\s+/g, " ");
  // Fix common English/Hinglish spelling variations without hard-coding phrases
  t = t
    .replace(/\b(?:paymnt|paymet|pyment|pament|paiment|peiment|paymnets|paymets)\b/g, "payment")
    .replace(/\b(?:onln|onine|onlne|onlien)\b/g, "online")
    .replace(/\b(?:offlin|oflin|ofline)\b/g, "offline")
    .replace(/\b(?:chekut|chekout|chckout|checkot|checout|chechout)\b/g, "checkout")
    .replace(/\b(?:buking|bokng|bookng|bookin|boking|bukings|bookngs)\b/g, "booking")
    .replace(/\b(?:ordring|ordr|ordrs|orderng)\b/g, "order")
    .replace(/\b(?:enqury|enquiri|enquiries|enquiry|inqury|inquiri|inquiries|inquiry|enqiry|inqiry|eqnuiry|enqry|enquries|inquries)\b/g, "enquiry")
    .replace(/\b(?:prepad|prepiad|prpaid|pre-paid|prepay|prepayment)\b/g, "prepaid")
    .replace(/\b(?:reservetion|reservtion|resrvation|reservations)\b/g, "reservation")
    .replace(/\b(?:apointmnt|apointment|appointmt|appointments)\b/g, "appointment")
    .replace(/\b(?:sirf|srf|keval|kewal)\b/g, "only")
    .replace(/\b(?:nahi|nhi|nahin|nai|mat|naa)\b/g, "no");
  return t.replace(/\s+/g, " ").trim();
}

function isNegatedMention(normText, topicRegex) {
  const src = topicRegex.source;
  const before = new RegExp(`\\b(?:no|not|without|exclude|excluded|excluding|remove|drop|skip|disable|avoid|don't|dont|do not|never)\\b(?:\\s+\\w+){0,3}\\s+(?:${src})`, "i");
  const after = new RegExp(`(?:${src})(?:\\s+\\w+){0,3}\\s+(?:no|not needed|not required|chahiye no|lagana|band|hatana|hatao|off|disabled|excluded)\\b`, "i");
  const hinglishAfter = new RegExp(`(?:${src})(?:\\s+\\w+){0,2}\\s+no\\b`, "i");
  return before.test(normText) || after.test(normText) || hinglishAfter.test(normText);
}

export function analyzeDecisionScopeEffects(text, status = "confirmed") {
  const norm = normalizeScopeText(text);
  const clauses = norm.split(/[.!?।;]+|\b(?:but|however|instead|lekin|par|magar)\b/i).map((c) => c.trim()).filter(Boolean);
  const hasAny = (fn) => clauses.some((c) => fn(c));

  const offlineAllowed = /\b(?:offline\s+(?:booking|order|payment)|pay\s+(?:at|in|on|later)|cash\s+on\s+delivery|\bcod\b|cash\s+only|walk[- ]?in|manual\s+(?:booking|confirmation)|pay\s+(?:at\s+the\s+)?(?:clinic|store|shop|venue|counter|office|arrival)|in[- ]person\s+payment|baad\s+mein\s+pay|delivery\s+par\s+pay|pe\s+pay)\b/i.test(norm);

  const enquiriesOnly =
    /\b(?:only\s+(?:(?:for|via|through|whatsapp|phone|call|form|contact|lead|leads|callback|message|messages)\s+){0,3}enquiry|enquiry\s+(?:only|hi|form\s+only)|just\s+(?:an?\s+)?enquiry|lead(?:s)?\s+only|only\s+(?:whatsapp|phone|call|contact)\s+(?:enquiry|leads?|messages?|queries?)|whatsapp\s+only|only\s+whatsapp|contact\s+only|only\s+contact)\b/i.test(norm) &&
    !/\b(?:also\s+keep\s+booking|allow\s+online\s+booking|online\s+booking\s+(?:is\s+)?(?:required|needed|yes))\b/i.test(norm);

  const excludesPayment =
    status === "excluded" && /\b(?:payment|prepaid|pay\s+online|gateway|upi|card|razorpay|stripe)\b/i.test(norm)
      ? true
      : hasAny((c) => isNegatedMention(c, /online\s+payment|payment\s+gateway|payment|prepaid|pay\s+online|advance\s+payment|upi|card\s+payment|razorpay|stripe/));

  const excludesCheckout =
    enquiriesOnly ||
    (status === "excluded" && /\b(?:checkout|cart|payment\s+flow)\b/i.test(norm)) ||
    hasAny((c) => isNegatedMention(c, /checkout|shopping\s+cart|cart|payment\s+flow/));

  const excludesOnlineBookingOnly = hasAny((c) =>
    isNegatedMention(c, /online\s+booking|online\s+reservation|online\s+appointment/),
  );
  const excludesAnyBooking = hasAny((c) =>
    isNegatedMention(c, /booking|reservation|appointment/),
  );
  const excludesBooking =
    (enquiriesOnly && !offlineAllowed) ||
    (status === "excluded" && /\b(?:booking|reservation|appointment)\b/i.test(norm)) ||
    (excludesAnyBooking && !offlineAllowed);

  const excludesOrdering =
    enquiriesOnly ||
    (status === "excluded" && /\b(?:online\s+order|ordering|order)\b/i.test(norm)) ||
    hasAny((c) => isNegatedMention(c, /online\s+order|ordering|order\s+online|e-?commerce/));

  const keepsOnlyPaymentExcluded = excludesPayment && !enquiriesOnly && !excludesCheckout && !excludesBooking;

  return {
    normalized: norm,
    enquiriesOnly,
    excludesPayment: excludesPayment || enquiriesOnly,
    excludesCheckout,
    excludesBooking,
    excludesOrdering,
    excludesOnlineBookingOnly,
    offlineAllowed,
    keepsOnlyPaymentExcluded,
  };
}

function isNegativeDecisionText(text) {
  const norm = normalizeScopeText(text);
  if (/\b(?:exclude|excluded|without|no\s+(?:online\s+)?(?:payment|checkout|booking|order|cart|feature|login|sms|email|app)|not\s+(?:needed|required|included)|do\s+not\s+include|don't\s+include|offline\s+only|cash\s+only)\b/i.test(norm)) {
    return true;
  }
  return /(?:online\s+)?(?:payment|checkout|booking|order|sms|login)\s+(?:no|chahiye\s+no|lagana)/i.test(norm);
}

export function describeConflictSide(side) {
  if (!side) return "Option";
  const title = String(side.title || "option").trim();
  const desc = String(side.description || "").trim();
  const normDesc = normalizeScopeText(desc);
  const tLow = title.toLowerCase();

  if (side.status === "excluded" || isNegativeDecisionText(desc)) {
    if (/\b(?:online\s+payment|payment)\b/i.test(tLow + " " + normDesc)) return "Exclude online payments";
    if (/\bcheckout\b/i.test(tLow)) return "Exclude checkout flow";
    if (/\b(?:booking|reservation|appointment)\b/i.test(tLow)) return "Exclude bookings";
    if (/\b(?:online\s+order|ordering)\b/i.test(tLow)) return "Exclude online ordering";
    return `Exclude ${tLow}`;
  }
  if (/\b(?:prepaid|advance\s+payment|pay\s+online)\b/i.test(normDesc)) {
    return "Require online prepayment";
  }
  if (side.area === "budget" || side.area === "timeline") {
    const val = side.normalized || desc.replace(/^(?:budget|deadline|launch|timeline)\s*(?:is|by|:)?\s*/i, "").trim().slice(0, 60);
    return `Keep ${side.area}: ${val || title}`;
  }
  if (["online payment", "checkout", "online ordering", "bookings", "shopping cart"].includes(tLow)) {
    return `Include ${tLow}`;
  }
  return `Keep ${title}`;
}

function stripPrepaymentPhrases(desc) {
  let out = String(desc || "");
  out = out.replace(
    /\b(?:all\s+)?(?:bookings?|orders?|appointments?|reservations?)\s+(?:must|should|need\s+to)\s+be\s+prepaid\s+(?:online\s+)?(?:at\s+checkout)?[.!]?/gi,
    "",
  );
  out = out.replace(/\b(?:with\s+|via\s+)?(?:mandatory\s+)?online\s+prepayment(?:\s+at\s+checkout)?/gi, "");
  out = out.replace(/\bprepaid\s+online(?:\s+at\s+checkout)?/gi, "");
  out = out.replace(/\bpay\s+online\s+(?:in\s+advance|at\s+checkout)/gi, "");
  out = out.replace(/\s{2,}/g, " ").replace(/^[ ,.;:]+|[ ,.;:]+$/g, "").trim();
  return out;
}

function applyScopeRestrictionsToProject(p, text, reason, meta = {}) {
  const effects = analyzeDecisionScopeEffects(text, meta.status || "confirmed");
  const reqs = p.analysis?.requirements || [];
  const skipIds = meta.skip_ids instanceof Set ? meta.skip_ids : new Set();
  const extraSnapshots = [];
  const snappedIds = new Set();

  const snapshotReq = (r) => {
    if (!r || snappedIds.has(r.id) || skipIds.has(r.id)) return;
    snappedIds.add(r.id);
    extraSnapshots.push(structuredClone(r));
  };

  const excludeReq = (r, summary) => {
    if (!r || r.status === "rejected" || skipIds.has(r.id)) return;
    if (r.status === "excluded" && r.exclusion_summary === summary) return;
    snapshotReq(r);
    if (!r.original_wording) r.original_wording = r.description;
    r.status = "excluded";
    r.approved = true;
    r.manual = true;
    r.exclusion_summary = summary;
    r.rejected_reason = reason || summary;
    if (meta.origin_source) r.scope_restricted_source = meta.origin_source;
    r.rev = (r.rev || 1) + 1;
  };

  const markClarify = (r, question, cleanedDesc) => {
    if (!r || r.status === "rejected" || skipIds.has(r.id)) return;
    snapshotReq(r);
    if (!r.original_wording) r.original_wording = r.description;
    if (cleanedDesc !== undefined && cleanedDesc !== r.description) {
      r.description = cleanedDesc;
      delete r.normalized;
    }
    r.status = "unclear";
    r.question = question;
    r.reason = reason || "Needs clarification after scope update.";
    r.priority = "high";
    if (meta.origin_source) r.scope_restricted_source = meta.origin_source;
    r.rev = (r.rev || 1) + 1;
  };

  for (const r of reqs) {
    if (r.status === "rejected" || r.status === "conflicting" || skipIds.has(r.id)) continue;
    const tLow = String(r.title || "").toLowerCase();
    const dNorm = normalizeScopeText(r.description || "");
    const mentionsPrepaid = /\b(?:prepaid|pay\s+online|advance\s+payment|at\s+checkout)\b/i.test(dNorm);

    if (effects.enquiriesOnly) {
      if (tLow === "online payment" || (r.area === "features" && /\bpayment\b/i.test(tLow))) {
        excludeReq(r, "Exclude online payments (enquiries only).");
      } else if (tLow === "checkout" || tLow === "shopping cart") {
        excludeReq(r, "Exclude checkout and cart flow (enquiries only).");
      } else if (tLow === "online ordering") {
        excludeReq(r, "Exclude online ordering (enquiries only).");
      } else if (tLow === "bookings" || /\b(?:booking|reservation|appointment)\b/i.test(tLow)) {
        if (effects.offlineAllowed) {
          markClarify(
            r,
            "Should offline bookings/appointments still be allowed without online payment, or excluded completely?",
            stripPrepaymentPhrases(r.description) || "Confirm whether offline bookings are allowed.",
          );
        } else {
          excludeReq(r, "Exclude online booking (enquiries only).");
        }
      } else if (r.area === "acceptance" && /\b(?:payment|checkout|prepaid|booking|online\s+order)\b/i.test(dNorm)) {
        markClarify(
          r,
          `Update acceptance criteria for “${r.title}” to reflect enquiries-only scope.`,
          "Verify users can submit enquiries cleanly without online booking, checkout, or payment.",
        );
      } else if (mentionsPrepaid && r.status === "confirmed") {
        const cleaned = stripPrepaymentPhrases(r.description);
        if (cleaned !== r.description) {
          markClarify(r, `Confirm whether “${r.title}” still applies under enquiries-only scope.`, cleaned || `${r.title} (review under enquiries-only scope).`);
        }
      }
      continue;
    }

    if (effects.excludesPayment) {
      if (tLow === "online payment") {
        excludeReq(r, "Exclude online payments.");
      } else if (tLow === "checkout" && (mentionsPrepaid || effects.excludesCheckout || (r.status === "confirmed" && !effects.offlineAllowed))) {
        if (effects.offlineAllowed && !mentionsPrepaid) continue;
        excludeReq(r, mentionsPrepaid ? "Exclude mandatory online prepayment at checkout." : "Exclude checkout flow.");
      } else if (tLow === "bookings" || /\b(?:booking|reservation|appointment)\b/i.test(tLow)) {
        if (effects.excludesBooking) {
          excludeReq(r, "Exclude bookings.");
        } else if (effects.offlineAllowed) {
          snapshotReq(r);
          if (!r.original_wording) r.original_wording = r.description;
          const cleaned = stripPrepaymentPhrases(r.description);
          r.description = cleaned || "Allow offline bookings without online prepayment.";
          r.status = "confirmed";
          r.approved = true;
          r.manual = true;
          r.rev = (r.rev || 1) + 1;
        } else if (mentionsPrepaid || effects.excludesOnlineBookingOnly || r.status === "confirmed") {
          const cleaned = stripPrepaymentPhrases(r.description);
          markClarify(
            r,
            "Online payments are excluded. Should bookings still be allowed offline (for example via WhatsApp, phone, or pay on arrival), or excluded completely?",
            cleaned || "Bookings without online payment — confirm whether offline booking is allowed or excluded.",
          );
        }
      } else if (tLow === "online ordering") {
        if (effects.excludesOrdering) {
          excludeReq(r, "Exclude online ordering.");
        } else if (effects.offlineAllowed) {
          snapshotReq(r);
          if (!r.original_wording) r.original_wording = r.description;
          r.description = stripPrepaymentPhrases(r.description) || "Allow ordering with offline/cash payment.";
          r.status = "confirmed";
          r.approved = true;
          r.manual = true;
          r.rev = (r.rev || 1) + 1;
        } else if (mentionsPrepaid) {
          markClarify(
            r,
            "Online payments are excluded. Should ordering remain available with pay-on-delivery/offline payment, or be excluded?",
            stripPrepaymentPhrases(r.description) || "Ordering without online payment — confirm offline payment option.",
          );
        }
      } else if (mentionsPrepaid && r.status === "confirmed") {
        snapshotReq(r);
        if (!r.original_wording) r.original_wording = r.description;
        const cleaned = stripPrepaymentPhrases(r.description);
        r.description = cleaned || `${r.title} (without mandatory online prepayment).`;
        r.rev = (r.rev || 1) + 1;
      } else if (r.area === "acceptance" && mentionsPrepaid) {
        markClarify(
          r,
          `Update acceptance criteria for “${r.title}” after excluding online payments.`,
          "Confirm flows work without mandatory online prepayment.",
        );
      }
      continue;
    }

    if (effects.excludesCheckout && (tLow === "checkout" || tLow === "shopping cart")) {
      excludeReq(r, `Exclude ${tLow}.`);
    }
    if (effects.excludesBooking && (tLow === "bookings" || /\b(?:booking|reservation|appointment)\b/i.test(tLow))) {
      excludeReq(r, "Exclude bookings.");
    }
    if (effects.excludesOrdering && tLow === "online ordering") {
      excludeReq(r, "Exclude online ordering.");
    }
  }

  // If offline payment/booking is explicitly allowed, unlink Online payment from non-payment deliverables.
  if (effects.excludesPayment && effects.offlineAllowed && !effects.enquiriesOnly) {
    const payIds = new Set(reqs.filter((r) => String(r.title || "").toLowerCase() === "online payment").map((r) => r.id));
    for (const d of p.deliverables || []) {
      if (Array.isArray(d.related_reqs) && d.related_reqs.some((id) => payIds.has(id)) && !/payment|checkout/i.test(d.title)) {
        d.related_reqs = d.related_reqs.filter((id) => !payIds.has(id));
      }
    }
  }

  return { effects, extraSnapshots };
}

function findIncompatibleActivePairs(p, excludeReqIds = new Set()) {
  const reqs = (p.analysis?.requirements || []).filter((r) => r.status !== "rejected" && r.status !== "conflicting" && !excludeReqIds.has(r.id));
  const pairs = [];
  const excludedPay = reqs.find((r) => r.status === "excluded" && String(r.title || "").toLowerCase() === "online payment");
  const activeEnquiryOnly = reqs.find((r) => r.status === "confirmed" && analyzeDecisionScopeEffects(r.description, r.status).enquiriesOnly);

  if (excludedPay) {
    for (const r of reqs) {
      if (r.status !== "confirmed") continue;
      if (r.phase || r.role) continue;
      if (/\b(?:prepaid|pay\s+online|advance\s+payment|online\s+prepayment)\b/i.test(normalizeScopeText(r.description))) {
        pairs.push(`“${r.title}” still requires online prepayment while “${excludedPay.title}” is excluded.`);
      }
    }
  }
  if (activeEnquiryOnly) {
    for (const r of reqs) {
      if (r.id === activeEnquiryOnly.id || r.status !== "confirmed") continue;
      if (r.phase || r.role) continue;
      const tLow = String(r.title || "").toLowerCase();
      if (["online payment", "checkout", "shopping cart", "online ordering", "bookings"].includes(tLow)) {
        pairs.push(`“${r.title}” is still confirmed under an enquiries-only decision.`);
      }
    }
  }
  return pairs;
}

function executeConflictResolution(p, conflictReq, payload = {}, isPreview = false) {
  if (!conflictReq || conflictReq.status !== "conflicting") {
    throw new Problem("This item is not an active conflict.", "BAD_REQUEST", 400);
  }
  const action = String(payload.action || "").trim();
  const validActions = new Set(["keep_a", "keep_b", "split_context", "custom", "ask_client"]);
  if (!validActions.has(action)) {
    throw new Problem("Choose a valid conflict resolution option.", "BAD_REQUEST", 400);
  }
  const reqs = p.analysis?.requirements || [];
  const sideA = conflictReq.sides?.a?.id ? reqs.find((r) => r.id === conflictReq.sides.a.id) || null : null;
  const sideB = conflictReq.sides?.b?.id ? reqs.find((r) => r.id === conflictReq.sides.b.id) || null : null;
  const sideALabel = describeConflictSide(sideA || conflictReq.sides?.a);
  const sideBLabel = describeConflictSide(sideB || conflictReq.sides?.b);
  const oldConflict = structuredClone(conflictReq);
  const oldA = sideA ? structuredClone(sideA) : null;
  const oldB = sideB ? structuredClone(sideB) : null;
  const prevDeliverables = (p.deliverables || []).map((d) => structuredClone(d));

  const isConflictEdge = (e) => {
    if (e.conflict_id && e.conflict_id === conflictReq.id) return true;
    if (e.source === conflictReq.id || e.target === conflictReq.id) return true;
    if (
      e.type === "conflict" &&
      sideA &&
      sideB &&
      ((e.source === sideA.id && e.target === sideB.id) || (e.source === sideB.id && e.target === sideA.id))
    ) {
      return true;
    }
    return false;
  };
  const conflictEdges = (p.analysis.relationships || []).filter(isConflictEdge).map((e) => structuredClone(e));
  const reason = payload.reason ? validateString(payload.reason, 500) : "";

  const isUncertainDep = conflictReq.conflict_kind === "possible_dependency";
  let label = "";
  let createdId = null;
  let extraSnapshots = [];

  if (action === "ask_client") {
    const qText = validateString(
      payload.question || conflictReq.question || `Could you clarify how to resolve: ${conflictReq.title}?`,
      1000,
    );
    const existingQ = (p.questions || []).find(
      (q) => q.related === conflictReq.id && q.status !== "removed",
    );
    if (existingQ) {
      existingQ.text = qText;
      existingQ.status = "open";
      existingQ.resolved = false;
      existingQ.priority = "high";
    } else {
      p.questions.unshift({
        id: uid(),
        related: conflictReq.id,
        text: qText,
        original: qText,
        reason: conflictReq.incompatibility || conflictReq.reason || conflictReq.description,
        priority: "high",
        status: "open",
        resolved: false,
      });
    }
    conflictReq.question = qText;
    conflictReq.asked_client = true;
    conflictReq.conflict_status = "awaiting_clarification";
    conflictReq.rev = (oldConflict.rev || 1) + 1;
    const resolution = {
      action,
      label: "Ask client",
      reason: reason || "Created clarification question; conflict remains open.",
      question: qText,
      at: now(),
      resolved_by: "editor",
    };
    conflictReq.last_action = resolution;
    addHistory(p, oldConflict, conflictReq, resolution.reason, "conflict_resolution", {
      decision_status: "asked_client",
      resolution,
      affected: computeAffectedIds(p, conflictReq.id),
    });
    recompute(p);
    return {
      action,
      label: "Ask client",
      side_a_label: sideALabel,
      side_b_label: sideBLabel,
      kept_open: true,
      question: qText,
      prevDeliverables,
      extraSnapshots,
      createdId,
      incompatible_remaining: [],
    };
  }

  if (action === "keep_a" || action === "keep_b") {
    const winner = action === "keep_a" ? sideA : sideB;
    const loser = action === "keep_a" ? sideB : sideA;
    const winLabel = action === "keep_a" ? sideALabel : sideBLabel;
    const loseLabel = action === "keep_a" ? sideBLabel : sideALabel;
    label = `Keep ${action === "keep_a" ? "A" : "B"} — ${winLabel}`;
    if (winner) {
      winner.approved = true;
      winner.manual = true;
      if (!(winner.evidence || []).length) {
        winner.manual_confirmed = true;
        winner.verification_status = "manual_confirmed";
      }
      winner.rev = (winner.rev || 1) + 1;
      delete winner.rejected_reason;
    }
    const winnerIsNegative = Boolean(winner && (winner.status === "excluded" || isNegativeDecisionText(winner.description)));
    const loserWasNegative = Boolean(loser && (loser.status === "excluded" || isNegativeDecisionText(loser.description)));
    if (loser) {
      if (!loser.original_wording) loser.original_wording = loser.description;
      loser.approved = true;
      loser.manual = true;
      loser.rev = (loser.rev || 1) + 1;
      if (!winnerIsNegative && loserWasNegative) {
        // Winning option is positive; supersede the conflicting exclusion so it doesn't remain active.
        loser.status = "rejected";
        loser.rejected_reason =
          reason || `Superseded in conflict resolution: chose “${winLabel}” over “${loseLabel}”.`;
        delete loser.exclusion_summary;
        for (const d of p.deliverables || []) {
          if (winner && Array.isArray(d.related_reqs) && d.related_reqs.includes(winner.id) && d.related_reqs.includes(loser.id)) {
            d.related_reqs = d.related_reqs.filter((id) => id !== loser.id);
          }
        }
      } else if (
        winner &&
        !winnerIsNegative &&
        !loserWasNegative &&
        (winner.area === "budget" || winner.area === "timeline" || loser.area === "budget" || loser.area === "timeline" || /^Different\s/i.test(conflictReq.title || ""))
      ) {
        // Competing positive alternatives (e.g. ₹40,000 vs ₹60,000 or two launch dates): supersede the loser as historical evidence
        // instead of marking it "excluded" (which would trigger a false confirmed-vs-excluded conflict in reconcileConflicts).
        loser.status = "superseded";
        loser.superseded_reason =
          reason || `Superseded in conflict resolution: chose “${winLabel}” over “${loseLabel}”.`;
        loser.rejected_reason = loser.superseded_reason;
        delete loser.exclusion_summary;
      } else {
        loser.status = "excluded";
        loser.exclusion_summary = formatExclusionText(loser);
        loser.rejected_reason =
          reason || `Superseded in conflict resolution: chose “${winLabel}” over “${loseLabel}”.`;
      }
    }
    if (winnerIsNegative) {
      const scopeRes = applyScopeRestrictionsToProject(
        p,
        winner.description || winner.title,
        reason || `Follows conflict decision: ${label}`,
        {
          status: winner.status,
          skip_ids: new Set([conflictReq.id, ...(winner ? [winner.id] : []), ...(loser ? [loser.id] : [])]),
        },
      );
      extraSnapshots = scopeRes.extraSnapshots;
    }
  } else if (action === "split_context") {
    const phaseA = String(payload.phase_a || "").trim().slice(0, 80);
    const roleA = String(payload.role_a || "").trim().slice(0, 80);
    const phaseB = String(payload.phase_b || "").trim().slice(0, 80);
    const roleB = String(payload.role_b || "").trim().slice(0, 80);
    const hasA = Boolean(phaseA || roleA);
    const hasB = Boolean(phaseB || roleB);
    if (!hasA || !hasB) {
      throw new Problem(
        "Specify a phase or user role for both statements before applying.",
        "UNPROCESSABLE",
        422,
      );
    }
    const samePhase = phaseA && phaseB && phaseA.toLowerCase() === phaseB.toLowerCase();
    const sameRole = roleA && roleB && roleA.toLowerCase() === roleB.toLowerCase();
    if ((!phaseA || !phaseB || samePhase) && (!roleA || !roleB || sameRole)) {
      throw new Problem(
        "Statements must have different phases or different user roles.",
        "UNPROCESSABLE",
        422,
      );
    }
    label = "Apply to different phases or roles";
    if (sideA) {
      if (phaseA) sideA.phase = phaseA;
      if (roleA) sideA.role = roleA;
      const parts = [phaseA ? `Phase: ${phaseA}` : "", roleA ? `Role: ${roleA}` : ""].filter(Boolean);
      sideA.conditions = parts.join(" · ");
      sideA.approved = true;
      sideA.manual = true;
      sideA.rev = (sideA.rev || 1) + 1;
    }
    if (sideB) {
      if (phaseB) sideB.phase = phaseB;
      if (roleB) sideB.role = roleB;
      const parts = [phaseB ? `Phase: ${phaseB}` : "", roleB ? `Role: ${roleB}` : ""].filter(Boolean);
      sideB.conditions = parts.join(" · ");
      if (sideB.status === "excluded") sideB.status = "confirmed";
      sideB.approved = true;
      sideB.manual = true;
      sideB.rev = (sideB.rev || 1) + 1;
    }
    if (sideA && sideB) {
      p.analysis.relationships.push({
        source: sideA.id,
        target: sideB.id,
        type: "shared",
        status: "inferred",
        evidence: [],
        reason: `Scoped separately (${[phaseA, roleA].filter(Boolean).join("/")} vs ${[phaseB, roleB].filter(Boolean).join("/")}).`,
      });
    }
  } else if (action === "custom") {
    const text = validateString(payload.resolution_text || "", 2000);
    label = "Custom resolution";
    const note = addMessage(p, text, "editor decision");
    const verifiedNote = verify({ source: note.id, quote: text }, [note]);
    createdId = "r" + uid();
    reqs.push({
      id: createdId,
      title: `${conflictReq.title} (resolved)`.slice(0, 170),
      area: conflictReq.area || "scope",
      status: "confirmed",
      description: text,
      evidence: verifiedNote ? [verifiedNote] : [],
      original_wording: text,
      reason: reason || `Custom decision resolving “${conflictReq.title}”.`,
      impact: conflictReq.impact || "",
      priority: "high",
      category: conflictReq.category || conflictReq.area || "scope",
      origin: "conflict_resolution",
      manual: true,
      approved: true,
      manual_confirmed: true,
      verification_status: "manual_confirmed",
      rev: 1,
    });
    for (const side of [sideA, sideB]) {
      if (!side) continue;
      if (!side.original_wording) side.original_wording = side.description;
      side.status = "rejected";
      side.approved = true;
      side.manual = true;
      side.rejected_reason = `Superseded by custom resolution: ${text.slice(0, 180)}`;
      side.rev = (side.rev || 1) + 1;
    }
    const scopeRes = applyScopeRestrictionsToProject(
      p,
      text,
      reason || `Follows custom conflict resolution: ${text.slice(0, 120)}`,
      {
        status: "confirmed",
        skip_ids: new Set([conflictReq.id, createdId, ...(sideA ? [sideA.id] : []), ...(sideB ? [sideB.id] : [])]),
      },
    );
    extraSnapshots = scopeRes.extraSnapshots;
  }

  const incompatibleRemaining =
    action === "split_context" ? [] : findIncompatibleActivePairs(p, new Set([conflictReq.id]));

  const keepOpenForReview = isUncertainDep && action === "custom" && payload.keep_open === true;
  const keptOpen = keepOpenForReview || incompatibleRemaining.length > 0;

  const resolvedReason = reason || `Conflict resolved via: ${label}`;
  const resolution = {
    action,
    label,
    reason: resolvedReason,
    ...(action === "custom" ? { resolution_text: validateString(payload.resolution_text || "", 2000) } : {}),
    ...(action === "split_context"
      ? {
          phase_a: String(payload.phase_a || "").trim(),
          role_a: String(payload.role_a || "").trim(),
          phase_b: String(payload.phase_b || "").trim(),
          role_b: String(payload.role_b || "").trim(),
        }
      : {}),
    at: now(),
    resolved_by: "editor",
  };

  if (keptOpen) {
    conflictReq.status = "conflicting";
    conflictReq.conflict_status = "unresolved";
    conflictReq.incompatibility = incompatibleRemaining.join(" ") || conflictReq.incompatibility;
    conflictReq.last_action = resolution;
    conflictReq.rev = (oldConflict.rev || 1) + 1;
  } else {
    conflictReq.status = "rejected";
    conflictReq.conflict_status = "resolved";
    conflictReq.resolved_conflict = true;
    conflictReq.rejected_reason = `Resolved: ${label}${reason ? " — " + reason : ""}`;
    conflictReq.resolution = resolution;
    conflictReq.rev = (oldConflict.rev || 1) + 1;
    p.analysis.relationships = (p.analysis.relationships || []).filter((e) => !isConflictEdge(e));
  }

  const affected = [
    ...new Set([
      conflictReq.id,
      ...(sideA ? [sideA.id] : []),
      ...(sideB ? [sideB.id] : []),
      ...(createdId ? [createdId] : []),
      ...extraSnapshots.map((s) => s.id),
    ]),
  ];
  addHistory(p, oldConflict, conflictReq, resolvedReason, "conflict_resolution", {
    decision_status: keptOpen ? "partially_resolved" : "resolved",
    resolution,
    affected,
    side_snapshots: {
      a: oldA,
      b: oldB,
      extra_snapshots: extraSnapshots,
      deliverable_snapshots: prevDeliverables,
      conflict_edges: conflictEdges,
      created_id: createdId,
    },
  });
  recompute(p);
  return {
    action,
    label,
    side_a_label: sideALabel,
    side_b_label: sideBLabel,
    kept_open: keptOpen,
    resolution,
    incompatible_remaining: incompatibleRemaining,
    prevDeliverables,
    extraSnapshots,
    createdId,
  };
}

function summarizePlanChanges(beforeP, afterP, result, conflictReq = null) {
  const beforeReqMap = new Map((beforeP.analysis?.requirements || []).map((r) => [r.id, r]));
  const afterReqs = afterP.analysis?.requirements || [];
  const selectedIds = new Set(
    [
      conflictReq?.sides?.a?.id,
      conflictReq?.sides?.b?.id,
    ].filter(Boolean),
  );

  const remaining_active = [];
  const becoming_excluded = [];
  const becoming_superseded = [];
  const needs_clarification = [];

  for (const r of afterReqs) {
    if (r.id === result.createdId) {
      remaining_active.push({ id: r.id, title: r.title, description: r.description, status: r.status });
      continue;
    }
    const prev = beforeReqMap.get(r.id);
    if (r.resolved_conflict && !prev?.resolved_conflict) continue;
    if (r.status === "excluded" && prev?.status !== "excluded") {
      becoming_excluded.push({
        id: r.id,
        title: r.title,
        text: formatExclusionText(r),
      });
    } else if (
      (r.status === "rejected" || r.status === "superseded") &&
      prev &&
      prev.status !== r.status
    ) {
      becoming_superseded.push({
        id: r.id,
        title: r.title,
        reason: r.superseded_reason || r.rejected_reason || "Superseded by decision.",
      });
    } else if (r.status === "unclear" && prev?.status !== "unclear") {
      needs_clarification.push({
        id: r.id,
        title: r.title,
        question: r.question || r.description,
      });
    } else if (r.status === "confirmed") {
      const inSelectedConflict = selectedIds.has(r.id);
      if (!prev || prev.status !== "confirmed" || prev.description !== r.description || prev.conditions !== r.conditions || inSelectedConflict) {
        remaining_active.push({
          id: r.id,
          title: r.title,
          description: r.description,
          conditions: r.conditions || "",
          status: r.status,
        });
      }
    }
  }

  const prevDelivMap = new Map((beforeP.deliverables || []).map((d) => [d.id, d]));
  const deliverable_changes = [];
  for (const d of afterP.deliverables || []) {
    const prev = prevDelivMap.get(d.id);
    if (!prev) continue;
    const prevState = prev.superseded ? "superseded" : prev.status;
    const nextState = d.superseded ? "superseded" : d.status;
    if (prevState !== nextState || Boolean(prev.needs_review) !== Boolean(d.needs_review)) {
      deliverable_changes.push({
        id: d.id,
        title: d.title,
        from: prevState,
        to: nextState,
        needs_review: Boolean(d.needs_review),
        reason: d.superseded_reason || d.review_reason || "",
      });
    }
  }

  return {
    remaining_active,
    becoming_excluded,
    becoming_superseded,
    needs_clarification,
    deliverable_changes,
  };
}

export function planConflictResolution(p, conflictReq, payload = {}) {
  if (!conflictReq || conflictReq.status !== "conflicting") {
    throw new Problem("This item is not an active conflict.", "BAD_REQUEST", 400);
  }
  const reqs = p.analysis?.requirements || [];
  const sideA = conflictReq.sides?.a?.id ? reqs.find((r) => r.id === conflictReq.sides.a.id) || conflictReq.sides?.a : conflictReq.sides?.a;
  const sideB = conflictReq.sides?.b?.id ? reqs.find((r) => r.id === conflictReq.sides.b.id) || conflictReq.sides?.b : conflictReq.sides?.b;
  const sideALabel = describeConflictSide(sideA);
  const sideBLabel = describeConflictSide(sideB);

  const action = String(payload.action || "").trim();
  if (!action) {
    return {
      valid: false,
      error: "Select how you want to resolve this conflict to preview its impact.",
      action: "",
      side_a_label: sideALabel,
      side_b_label: sideBLabel,
      kept_open: true,
      remaining_active: [],
      becoming_excluded: [],
      becoming_superseded: [],
      needs_clarification: [],
      deliverable_changes: [],
      incompatible_remaining: [],
    };
  }
  if (action === "custom" && !String(payload.resolution_text || "").trim()) {
    return {
      valid: false,
      error: "Enter the agreed resolution wording to preview its impact.",
      action,
      side_a_label: sideALabel,
      side_b_label: sideBLabel,
      kept_open: true,
      remaining_active: [],
      becoming_excluded: [],
      becoming_superseded: [],
      needs_clarification: [],
      deliverable_changes: [],
      incompatible_remaining: [],
    };
  }
  const clone = structuredClone(p);
  const cloneConflict = clone.analysis?.requirements?.find((r) => r.id === conflictReq.id);
  try {
    const res = executeConflictResolution(clone, cloneConflict, payload, true);
    const changes = summarizePlanChanges(p, clone, res, conflictReq);
    return {
      valid: true,
      error: "",
      action: res.action,
      label: res.label,
      side_a_label: sideALabel,
      side_b_label: sideBLabel,
      kept_open: res.kept_open,
      open_question: res.question || "",
      incompatible_remaining: res.incompatible_remaining || [],
      score_after: clone.analysis?.score ?? 0,
      ...changes,
    };
  } catch (err) {
    return {
      valid: false,
      error: err.message || "Invalid resolution input.",
      action,
      side_a_label: sideALabel,
      side_b_label: sideBLabel,
      kept_open: true,
      remaining_active: [],
      becoming_excluded: [],
      becoming_superseded: [],
      needs_clarification: [],
      deliverable_changes: [],
      incompatible_remaining: [],
    };
  }
}

export function resolveConflict(p, conflictReq, payload = {}) {
  const res = executeConflictResolution(p, conflictReq, payload, false);
  return {
    action: res.action,
    label: res.label,
    kept_open: res.kept_open,
    ...(res.question ? { question: res.question } : {}),
    ...(res.resolution ? { resolution: res.resolution } : {}),
    incompatible_remaining: res.incompatible_remaining || [],
  };
}

function applySingleFactUpdate(p, req, proposedDesc, reasonText) {
  const beforeSnap = structuredClone(req);
  const newDesc = validateString(proposedDesc, 4000);
  if (!req.original_wording) req.original_wording = req.description;
  req.description = newDesc;
  delete req.normalized;
  req.manual = true;
  req.approved = true;
  req.manual_confirmed = true;
  // Label user edits honestly — never fabricate a client quote or rewrite verbatim evidence.
  req.verification_status = "user_decision";
  req.last_decision = {
    source: "brief_edit",
    label: "User decision (not a client quote)",
    at: now(),
  };
  req.rev = (beforeSnap.rev || 1) + 1;
  addHistory(p, beforeSnap, req, reasonText || "Updated from Final Brief edit (user decision)", "brief_fact_update", {
    decision_status: "user_decision",
  });
}

function preserveCustomLines(sectionText, oldGenerated, newGenerated) {
  const clean = (s) => String(s || "").replace(/[.!?।]+$/g, "").trim().toLowerCase();
  const split = (s) => String(s || "").split(/(?:\r?\n)+|(?<=[.!?।])\s+/).map((x) => x.trim()).filter(Boolean);
  const oldSet = new Set(split(oldGenerated).map(clean));
  const newSet = new Set(split(newGenerated).map(clean));
  const customExtras = split(sectionText).filter((line) => {
    const c = clean(line);
    return c && !oldSet.has(c) && !newSet.has(c);
  });
  return customExtras.length ? [newGenerated, ...customExtras].filter(Boolean).join("\n\n") : newGenerated;
}

export function applyBriefSectionEdit(p, key, value, options = {}) {
  const section = findById(p.brief, key);
  const beforeText = section.text;
  const oldGenerated = section.generated;
  if (key === "instruction") delete section.previous;

  if (value === null) {
    section.text = section.generated;
    section.manual = false;
    section.changed = false;
    section.draft_diverged = false;
    delete section.pending_fact_updates;
    if (key === "title" && section.generated) {
      p.title = validateString(section.generated.slice(0, 100), 100);
      p.user_titled = false;
    }
    if (beforeText !== section.text) {
      p.history.unshift({
        id: uid(),
        requirement: `brief:${key}`,
        requirement_title: section.title || key,
        before: { description: beforeText, status: "manual" },
        after: { description: section.text, status: "generated" },
        at: now(),
        reason: `Reset brief section “${section.title}” to generated version`,
        type: "brief_edit",
        decision_status: "restored",
        changed_fields: ["text"],
        affected: [`brief:${key}`],
        restored_from: null,
        source: [],
      });
    }
    return { titleChanged: key === "title", appliedUpdates: [], pendingUpdates: [] };
  }

  const nextText = validateString(value, Math.max(40000, section.generated.length + 5000), true);
  section.text = nextText;
  section.manual = true;
  section.changed = false;
  section.draft_diverged = String(nextText).trim() !== String(section.generated || "").trim();

  let titleChanged = false;
  if (key === "title" && nextText.trim()) {
    p.title = validateString(nextText.trim().slice(0, 100), 100);
    p.user_titled = true;
    titleChanged = true;
  }

  if (beforeText !== section.text) {
    p.history.unshift({
      id: uid(),
      requirement: `brief:${key}`,
      requirement_title: section.title || key,
      before: { description: beforeText, status: beforeText === section.generated ? "generated" : "manual" },
      after: { description: section.text, status: "draft" },
      at: now(),
      reason: `Edited brief section “${section.title}” (draft edit)`,
      type: "brief_edit",
      decision_status: "draft_edited",
      changed_fields: ["text"],
      affected: [`brief:${key}`],
      restored_from: null,
      source: [],
    });
  }

  const detected = detectBriefSectionFactChanges(p, key, nextText);
  const autoApply = options.mode === "explicit" || options.auto_sync_unambiguous === true;
  const appliedUpdates = [];
  const pendingUpdates = [];

  for (const upd of detected) {
    if (autoApply && !upd.ambiguous && !upd.requires_confirmation && upd.req_id) {
      const targetReq = (p.analysis?.requirements || []).find((r) => r.id === upd.req_id);
      if (targetReq) {
        applySingleFactUpdate(p, targetReq, upd.proposed_desc, `Updated “${targetReq.title}” from Final Brief ${section.title} edit (user decision)`);
        appliedUpdates.push(upd);
        continue;
      }
    }
    pendingUpdates.push(upd);
  }

  if (appliedUpdates.length) {
    const instrSec = (p.brief || []).find((s) => s.id === "instruction");
    const instrWasManual = Boolean(instrSec?.manual);
    // Keep extra custom non-fact text while syncing generated wording cleanly
    const savedDraft = section.text;
    const savedPending = pendingUpdates;
    recompute(p);
    const updatedSec = (p.brief || []).find((s) => s.id === key);
    if (updatedSec) {
      if (savedPending.length) {
        updatedSec.text = savedDraft;
        updatedSec.manual = true;
        updatedSec.draft_diverged = String(savedDraft).trim() !== String(updatedSec.generated || "").trim();
        updatedSec.pending_fact_updates = savedPending;
      } else {
        // Check whether user had extra custom wording beyond the fact update itself
        const oldValSet = new Set(appliedUpdates.map((u) => String(u.new_value || "").toLowerCase()));
        const customExtras = String(savedDraft)
          .split(/(?:\r?\n)+|(?<=[.!?।])\s+/)
          .map((x) => x.trim())
          .filter(Boolean)
          .filter((line) => {
            const c = line.replace(/[.!?।]+$/g, "").trim().toLowerCase();
            if ([...oldValSet].some((v) => v && c.includes(v))) return false;
            return !String(oldGenerated || "").toLowerCase().includes(c) && !String(updatedSec.generated || "").toLowerCase().includes(c);
          });
        updatedSec.text = customExtras.length
          ? [updatedSec.generated, ...customExtras].filter(Boolean).join("\n\n")
          : updatedSec.generated;
        updatedSec.manual = customExtras.length > 0;
        updatedSec.changed = false;
        updatedSec.draft_diverged = customExtras.length > 0;
        delete updatedSec.pending_fact_updates;
      }
    }
    if (instrSec && !instrWasManual) {
      const updatedInstr = (p.brief || []).find((s) => s.id === "instruction");
      if (updatedInstr) {
        updatedInstr.changed = false;
        updatedInstr.draft_diverged = false;
      }
    }
  } else if (pendingUpdates.length) {
    section.pending_fact_updates = pendingUpdates;
  } else {
    delete section.pending_fact_updates;
  }

  return { titleChanged, appliedUpdates, pendingUpdates };
}

export function reconcileBriefSectionFacts(p, key, payload = {}) {
  const section = findById(p.brief, key);
  const act = String(payload.action || "").trim();
  if (!["apply", "keep_original", "merge"].includes(act)) {
    throw new Problem("Choose Apply update, Keep original, or Merge.", "BAD_REQUEST", 400);
  }
  const oldGenerated = section.generated;
  const savedDraft = section.text;

  if (act === "keep_original") {
    section.text = section.generated;
    section.manual = false;
    section.changed = false;
    section.draft_diverged = false;
    delete section.pending_fact_updates;
    p.history.unshift({
      id: uid(),
      requirement: `brief:${key}`,
      requirement_title: section.title || key,
      before: { description: savedDraft, status: "draft" },
      after: { description: section.generated, status: "generated" },
      at: now(),
      reason: `Kept original committed details for “${section.title}”`,
      type: "brief_edit",
      decision_status: "kept_original",
      changed_fields: ["text"],
      affected: [`brief:${key}`],
      restored_from: null,
      source: [],
    });
    return { action: act, sync_status: computeBriefSyncStatus(p) };
  }

  if (act === "merge") {
    const mergedText = validateString(payload.merged_text || savedDraft, Math.max(40000, section.generated.length + 5000), true);
    const res = applyBriefSectionEdit(p, key, mergedText, { mode: "explicit", auto_sync_unambiguous: true });
    const secAfter = (p.brief || []).find((s) => s.id === key);
    if (secAfter && !res.pendingUpdates.length && Array.isArray(payload.selected_updates) && payload.selected_updates.length) {
      for (const item of payload.selected_updates) {
        const target = (p.analysis?.requirements || []).find((r) => r.id === item.req_id);
        if (target && item.proposed_desc) {
          applySingleFactUpdate(p, target, item.proposed_desc, `Merged user decision for “${target.title}”`);
        }
      }
      recompute(p);
      const s2 = (p.brief || []).find((s) => s.id === key);
      if (s2) {
        s2.text = mergedText;
        s2.manual = String(mergedText).trim() !== String(s2.generated || "").trim();
        s2.changed = false;
        s2.draft_diverged = s2.manual;
        delete s2.pending_fact_updates;
      }
    }
    return { action: act, sync_status: computeBriefSyncStatus(p) };
  }

  // act === "apply": commit matched fact updates explicitly as user decisions
  const updates = Array.isArray(payload.updates) && payload.updates.length
    ? payload.updates
    : Array.isArray(section.pending_fact_updates) && section.pending_fact_updates.length
      ? section.pending_fact_updates
      : detectBriefSectionFactChanges(p, key, savedDraft);

  const chosenByUpdateId = payload.target_req_ids && typeof payload.target_req_ids === "object"
    ? payload.target_req_ids
    : {};

  let applied = 0;
  for (const upd of updates) {
    const reqId = chosenByUpdateId[upd.id] || upd.req_id;
    if (!reqId) {
      throw new Problem(
        "Select which requirement to update before applying an ambiguous edit.",
        "UNPROCESSABLE",
        422,
      );
    }
    const targetReq = (p.analysis?.requirements || []).find((r) => r.id === reqId);
    if (!targetReq) continue;
    const descToApply = upd.proposed_desc || savedDraft;
    applySingleFactUpdate(
      p,
      targetReq,
      descToApply,
      `Applied user decision from Final Brief ${section.title} section`,
    );
    applied++;
  }

  // If no structured fact matched but user explicitly clicked Apply update, keep the text synced as user manual section.
  recompute(p);
  const refreshedSec = (p.brief || []).find((s) => s.id === key);
  if (refreshedSec) {
    if (applied > 0) {
      refreshedSec.text = preserveCustomLines(savedDraft, oldGenerated, refreshedSec.generated);
      // Avoid flagging the newly synced text itself as unsynced when only generated wording remains
      const cleanMatch = String(refreshedSec.text).trim() === String(refreshedSec.generated).trim();
      refreshedSec.manual = !cleanMatch;
      refreshedSec.changed = false;
      refreshedSec.draft_diverged = !cleanMatch;
      delete refreshedSec.pending_fact_updates;
    } else {
      refreshedSec.text = savedDraft;
      refreshedSec.manual = true;
      refreshedSec.changed = false;
      refreshedSec.draft_diverged = String(savedDraft).trim() !== String(refreshedSec.generated || "").trim();
      delete refreshedSec.pending_fact_updates;
    }
  }
  const instrSec = (p.brief || []).find((s) => s.id === "instruction");
  if (instrSec && payload.sync_instruction !== false && instrSec.manual) {
    // Only overwrite manual instruction if explicitly requested
    instrSec.changed = true;
  } else if (instrSec && !instrSec.manual) {
    instrSec.changed = false;
    instrSec.draft_diverged = false;
  }
  return { action: act, applied, sync_status: computeBriefSyncStatus(p) };
}

export async function helperHybrid(p, text, tab) {
  const local = helperDetailed(p, text, tab);
  if (isChangeRequestPrompt(text)) {
    return local;
  }
  if (canTryGemini(p)) {
    const aiResult = await assistantWithGemini(p, text, tab);
    if (aiResult.ok) {
      return {
        ...local,
        answer: aiResult.text,
        engine_mode: "gemini",
      };
    }
  }
  return { ...local, engine_mode: "local" };
}

export function recordDeliverableHistory(p, beforeDeliv, afterDeliv, action, reason) {
  const ref = afterDeliv || beforeDeliv;
  return addHistory(
    p,
    beforeDeliv ? structuredClone(beforeDeliv) : null,
    afterDeliv ? structuredClone(afterDeliv) : { id: ref.id, title: ref.title, status: "removed", description: ref.description || "" },
    reason,
    action,
    {
      entity: "deliverable",
      decision_status: action === "deliverable_add" ? "added" : action === "deliverable_remove" ? "removed" : "edited",
      affected: [ref.id, ref.related].filter(Boolean),
    },
  );
}

function collectFieldConflicts(currentObj, entryAfter, entryBefore, fields) {
  const conflicts = [];
  if (!currentObj || !entryAfter) return conflicts;
  for (const field of fields) {
    const curVal = currentObj[field];
    const afterVal = entryAfter[field];
    if (JSON.stringify(curVal) !== JSON.stringify(afterVal)) {
      conflicts.push({
        field,
        current: curVal ?? "",
        entry_after: afterVal ?? "",
        entry_before: entryBefore?.[field] ?? "",
      });
    }
  }
  return conflicts;
}

export function undoHistoryEntry(p, entryId, opts = {}) {
  const entry = (p.history || []).find((h) => h.id === entryId);
  if (!entry) {
    throw new Problem("History entry not found.", "NOT_FOUND", 404);
  }
  if (entry.undone) {
    throw new Problem("This change has already been undone.", "ALREADY_UNDONE", 409);
  }
  if (entry.type === "undo" || entry.type === "analysis") {
    throw new Problem("This entry cannot be undone directly.", "BAD_REQUEST", 400);
  }

  const confirm = opts.confirm_overwrite === true;
  let beforeUndoSnap = null;
  let afterUndoSnap = null;
  let labelTitle = entry.requirement_title || entry.requirement;

  if (entry.entity === "deliverable" || ["deliverable_add", "deliverable_remove", "deliverable_edit"].includes(entry.type)) {
    const list = p.deliverables || [];
    const targetId = entry.requirement;
    const idx = list.findIndex((d) => d.id === targetId);
    const current = idx >= 0 ? list[idx] : null;
    if (entry.type === "deliverable_add") {
      if (current && !confirm) {
        const conflicts = collectFieldConflicts(current, entry.after, null, ["title", "description", "status"]);
        if (conflicts.length) {
          throw new Problem("This deliverable was changed after it was added. Compare before undoing.", "FIELD_CONFLICT", 409, { entry_id: entry.id, conflicts });
        }
      }
      beforeUndoSnap = current ? structuredClone(current) : null;
      p.deliverables = list.filter((d) => d.id !== targetId);
      if (!p.hidden_outputs) p.hidden_outputs = [];
      if (!p.hidden_outputs.includes(targetId)) p.hidden_outputs.push(targetId);
      afterUndoSnap = { id: targetId, title: labelTitle, status: "removed", description: "" };
    } else if (entry.type === "deliverable_remove") {
      beforeUndoSnap = current ? structuredClone(current) : { id: targetId, title: labelTitle, status: "removed", description: "" };
      if (entry.before) {
        const restored = structuredClone(entry.before);
        if (idx >= 0) list[idx] = restored;
        else list.push(restored);
        p.hidden_outputs = (p.hidden_outputs || []).filter((x) => x !== targetId);
        afterUndoSnap = structuredClone(restored);
      }
    } else {
      if (!current) {
        throw new Problem("The deliverable no longer exists.", "NOT_FOUND", 404);
      }
      const conflicts = collectFieldConflicts(current, entry.after, entry.before, ["title", "description", "status", "related"]);
      if (conflicts.length && !confirm) {
        throw new Problem("This deliverable was modified later. Compare before undoing.", "FIELD_CONFLICT", 409, { entry_id: entry.id, conflicts });
      }
      beforeUndoSnap = structuredClone(current);
      if (entry.before) {
        for (const k of Object.keys(current)) if (!(k in entry.before)) delete current[k];
        Object.assign(current, structuredClone(entry.before));
      }
      afterUndoSnap = structuredClone(current);
    }
  } else if (entry.entity === "question" || entry.type === "question_status") {
    const qid = entry.question_id || String(entry.requirement || "").replace(/^question:/, "");
    const q = (p.questions || []).find((x) => x.id === qid);
    if (!q) throw new Problem("Question not found.", "NOT_FOUND", 404);
    if (!confirm && entry.after && q.status !== entry.after.status) {
      throw new Problem("This question's status changed later. Compare before undoing.", "FIELD_CONFLICT", 409, {
        entry_id: entry.id,
        conflicts: [{ field: "status", current: q.status, entry_after: entry.after.status, entry_before: entry.before?.status || "open" }],
      });
    }
    beforeUndoSnap = { id: `question:${q.id}`, title: labelTitle, status: q.status, closure_type: q.closure_type || "", resolved: Boolean(q.resolved), manual_close_reason: q.manual_close_reason || "" };
    if (entry.before) {
      q.status = entry.before.status || "open";
      q.resolved = Boolean(entry.before.resolved);
      if (entry.before.closure_type) q.closure_type = entry.before.closure_type;
      else delete q.closure_type;
      if (entry.before.manual_close_reason) q.manual_close_reason = entry.before.manual_close_reason;
      else {
        delete q.manual_close_reason;
        delete q.manual_closed_at;
      }
    }
    afterUndoSnap = { id: `question:${q.id}`, title: labelTitle, status: q.status, closure_type: q.closure_type || "", resolved: Boolean(q.resolved), manual_close_reason: q.manual_close_reason || "" };
  } else if (entry.type === "brief_edit" && String(entry.requirement || "").startsWith("brief:")) {
    const key = String(entry.requirement).slice("brief:".length);
    const sec = (p.brief || []).find((s) => s.id === key);
    if (!sec) throw new Problem("Brief section not found.", "NOT_FOUND", 404);
    const currentText = sec.text || "";
    const afterText = entry.after?.description ?? "";
    if (currentText !== afterText && !confirm) {
      throw new Problem("This section was edited again later. Compare before undoing.", "FIELD_CONFLICT", 409, {
        entry_id: entry.id,
        conflicts: [{ field: "text", current: currentText, entry_after: afterText, entry_before: entry.before?.description || "" }],
      });
    }
    beforeUndoSnap = { id: entry.requirement, title: sec.title || key, description: currentText, status: sec.manual ? "manual" : "generated" };
    sec.text = entry.before?.description ?? sec.generated ?? "";
    sec.manual = entry.before?.status === "manual";
    sec.changed = false;
    sec.draft_diverged = String(sec.text).trim() !== String(sec.generated || "").trim();
    afterUndoSnap = { id: entry.requirement, title: sec.title || key, description: sec.text, status: sec.manual ? "manual" : "generated" };
  } else {
    // Requirement mutations: approval, edit, brief_fact_update, conflict_resolution, restore
    const reqs = p.analysis?.requirements || [];
    const idx = reqs.findIndex((x) => x.id === entry.requirement);
    const target = idx >= 0 ? reqs[idx] : null;
    if (!target) {
      throw new Problem("Requirement not found.", "NOT_FOUND", 404);
    }
    const checkFields = ["title", "description", "status"];
    const conflicts = collectFieldConflicts(target, entry.after, entry.before, checkFields);
    if (conflicts.length && !confirm) {
      throw new Problem(
        "The same field was changed after this decision. Compare before undoing.",
        "FIELD_CONFLICT",
        409,
        { entry_id: entry.id, conflicts },
      );
    }
    let postSideSnapshots = null;
    if (entry.side_snapshots) {
      const preAllReqs = p.analysis?.requirements || [];
      const postExtra = Array.isArray(entry.side_snapshots.extra_snapshots)
        ? entry.side_snapshots.extra_snapshots
            .map((snap) => {
              const cur = preAllReqs.find((x) => x.id === snap?.id);
              return cur ? structuredClone(cur) : null;
            })
            .filter(Boolean)
        : [];
      const postA = entry.side_snapshots.a?.id
        ? preAllReqs.find((x) => x.id === entry.side_snapshots.a.id)
        : null;
      const postB = entry.side_snapshots.b?.id
        ? preAllReqs.find((x) => x.id === entry.side_snapshots.b.id)
        : null;
      const createdReq = entry.side_snapshots.created_id
        ? preAllReqs.find((x) => x.id === entry.side_snapshots.created_id)
        : null;
      postSideSnapshots = {
        a: postA ? structuredClone(postA) : null,
        b: postB ? structuredClone(postB) : null,
        extra_snapshots: postExtra,
        deliverable_snapshots: (p.deliverables || []).map((d) => structuredClone(d)),
        created_req: createdReq ? structuredClone(createdReq) : null,
        created_id: entry.side_snapshots.created_id || null,
        conflict_edges: entry.side_snapshots.conflict_edges || [],
      };
    }
    entry._pendingPostSideSnapshots = postSideSnapshots;
    beforeUndoSnap = structuredClone(target);
    if (entry.before) {
      const preservedOriginal = target.original_wording;
      for (const k of Object.keys(target)) delete target[k];
      Object.assign(target, structuredClone(entry.before));
      if (!target.original_wording && preservedOriginal) target.original_wording = preservedOriginal;
      target.rev = (beforeUndoSnap.rev || 1) + 1;
    } else if (entry.type === "approval") {
      // Newly created requirement from an approved proposal -> remove cleanly
      p.analysis.requirements = reqs.filter((x) => x.id !== target.id);
    }
    if (entry.side_snapshots) {
      const allReqs = p.analysis?.requirements || [];
      const toRestore = [
        entry.side_snapshots.a,
        entry.side_snapshots.b,
        ...(Array.isArray(entry.side_snapshots.extra_snapshots) ? entry.side_snapshots.extra_snapshots : []),
      ];
      for (const snap of toRestore) {
        if (!snap?.id) continue;
        const t = allReqs.find((x) => x.id === snap.id);
        if (t) {
          for (const k of Object.keys(t)) delete t[k];
          Object.assign(t, structuredClone(snap));
        } else {
          allReqs.push(structuredClone(snap));
        }
      }
      if (entry.side_snapshots.created_id) {
        p.analysis.requirements = allReqs.filter((x) => x.id !== entry.side_snapshots.created_id);
      }
      if (Array.isArray(entry.side_snapshots.deliverable_snapshots)) {
        p.deliverables = entry.side_snapshots.deliverable_snapshots.map((d) => structuredClone(d));
      }
      if (Array.isArray(entry.side_snapshots.conflict_edges)) {
        const rels = p.analysis.relationships || [];
        const keys = new Set(rels.map((e) => `${e.source}|${e.target}|${e.type}`));
        for (const ce of entry.side_snapshots.conflict_edges) {
          const k = `${ce.source}|${ce.target}|${ce.type}`;
          if (!keys.has(k)) {
            rels.push(structuredClone(ce));
            keys.add(k);
          }
        }
        p.analysis.relationships = rels;
      }
    }
    afterUndoSnap = entry.before ? structuredClone(target) : { id: target.id, title: labelTitle, status: "removed", description: "" };
  }

  const postSideSnapshots = entry._pendingPostSideSnapshots || null;
  delete entry._pendingPostSideSnapshots;

  // Record reversal WITHOUT erasing evidence
  const undoEntry = addHistory(
    p,
    beforeUndoSnap,
    afterUndoSnap,
    `Undid: ${entry.reason || labelTitle}`,
    "undo",
    {
      entity: entry.entity || (String(entry.requirement || "").startsWith("brief:") ? "brief" : "requirement"),
      decision_status: entry.type === "conflict_resolution" ? "conflict_reopened" : "undone",
      undone_entry: entry.id,
      proposal_id: entry.proposal_id || "",
      question_id: entry.question_id || "",
      source: entry.source || [],
      ...(entry.side_snapshots ? { side_snapshots: entry.side_snapshots } : {}),
      ...(postSideSnapshots ? { post_side_snapshots: postSideSnapshots } : {}),
    },
  );
  if (postSideSnapshots) {
    undoEntry.post_side_snapshots = postSideSnapshots;
  }
  entry.undone = true;
  entry.undone_by = undoEntry.id;

  // Mark linked proposal as undone so it NEVER still appears as currently applied
  if (entry.proposal_id) {
    const prop = (p.changes || []).find((c) => c.id === entry.proposal_id);
    if (prop) {
      prop.decision = "undone";
      prop.undone_at = now();
      prop.undone_by_history = undoEntry.id;
    }
  }
  // Record undo event in linked question history without erasing earlier history
  for (const q of p.questions || []) {
    if (q.id === entry.question_id || (entry.proposal_id && q.answered_by_proposal === entry.proposal_id)) {
      q.last_decision = "undone";
      for (const resp of q.responses || []) {
        if (entry.proposal_id && resp.proposal_id === entry.proposal_id) resp.decision = "undone";
      }
      if (entry.type === "approval") {
        q.status = (q.responses || []).some((r) => r.kind === "partial") ? "partial" : "open";
        q.resolved = false;
        delete q.closure_type;
      }
      appendQuestionHistory(p, q, "undone", {
        interpretation: `Undid previous decision: ${entry.reason || labelTitle}`,
        previous_value: beforeUndoSnap?.description || "",
        proposed_value: afterUndoSnap?.description || "",
        decision: "undone",
        proposal_id: entry.proposal_id || "",
        history_id: undoEntry.id,
      });
    }
  }

  if (entry.type !== "brief_edit") {
    recompute(p);
  }
  return undoEntry;
}

export function redoHistoryEntry(p, undoEntryId, opts = {}) {
  const undoEntry = (p.history || []).find((h) => h.id === undoEntryId && h.type === "undo");
  if (!undoEntry) {
    throw new Problem("Undo entry not found.", "NOT_FOUND", 404);
  }
  if (undoEntry.redone) {
    throw new Problem("This change has already been reapplied.", "ALREADY_REDONE", 409);
  }
  const orig = (p.history || []).find((h) => h.id === undoEntry.undone_entry);
  const confirm = opts.confirm_overwrite === true;
  let beforeRedo = null;
  let afterRedo = null;

  if (undoEntry.entity === "deliverable") {
    const list = p.deliverables || [];
    const targetId = undoEntry.requirement;
    const idx = list.findIndex((d) => d.id === targetId);
    beforeRedo = idx >= 0 ? structuredClone(list[idx]) : { id: targetId, title: undoEntry.requirement_title, status: "removed", description: "" };
    if (undoEntry.before && undoEntry.before.status !== "removed") {
      const restored = structuredClone(undoEntry.before);
      if (idx >= 0) list[idx] = restored;
      else list.push(restored);
      p.hidden_outputs = (p.hidden_outputs || []).filter((x) => x !== targetId);
      afterRedo = structuredClone(restored);
    } else {
      p.deliverables = list.filter((d) => d.id !== targetId);
      afterRedo = { id: targetId, title: undoEntry.requirement_title, status: "removed", description: "" };
    }
  } else if (undoEntry.entity === "question") {
    const qid = undoEntry.question_id || String(undoEntry.requirement || "").replace(/^question:/, "");
    const q = (p.questions || []).find((x) => x.id === qid);
    if (!q) throw new Problem("Question not found.", "NOT_FOUND", 404);
    beforeRedo = { id: `question:${q.id}`, title: undoEntry.requirement_title, status: q.status, resolved: Boolean(q.resolved) };
    if (undoEntry.before) {
      q.status = undoEntry.before.status || "open";
      q.resolved = Boolean(undoEntry.before.resolved);
      if (undoEntry.before.closure_type) q.closure_type = undoEntry.before.closure_type;
      if (undoEntry.before.manual_close_reason) q.manual_close_reason = undoEntry.before.manual_close_reason;
    }
    afterRedo = { id: `question:${q.id}`, title: undoEntry.requirement_title, status: q.status, resolved: Boolean(q.resolved) };
  } else if (undoEntry.entity === "brief" && String(undoEntry.requirement || "").startsWith("brief:")) {
    const key = String(undoEntry.requirement).slice("brief:".length);
    const sec = (p.brief || []).find((s) => s.id === key);
    if (!sec) throw new Problem("Brief section not found.", "NOT_FOUND", 404);
    beforeRedo = { id: undoEntry.requirement, title: sec.title, description: sec.text };
    sec.text = undoEntry.before?.description ?? sec.text;
    sec.manual = undoEntry.before?.status === "manual";
    sec.changed = false;
    sec.draft_diverged = String(sec.text).trim() !== String(sec.generated || "").trim();
    afterRedo = { id: undoEntry.requirement, title: sec.title, description: sec.text, status: sec.manual ? "manual" : "generated" };
  } else {
    const reqs = p.analysis?.requirements || [];
    const target = reqs.find((x) => x.id === undoEntry.requirement);
    if (target && !confirm) {
      const conflicts = collectFieldConflicts(target, undoEntry.after, undoEntry.before, ["title", "description", "status"]);
      if (conflicts.length) {
        throw new Problem("This requirement changed after undo. Compare before reapplying.", "FIELD_CONFLICT", 409, { entry_id: undoEntry.id, conflicts });
      }
    }
    beforeRedo = target ? structuredClone(target) : null;
    if (undoEntry.before) {
      if (target) {
        for (const k of Object.keys(target)) delete target[k];
        Object.assign(target, structuredClone(undoEntry.before));
        target.rev = (beforeRedo?.rev || 1) + 1;
        afterRedo = structuredClone(target);
      } else {
        const recreated = structuredClone(undoEntry.before);
        reqs.push(recreated);
        afterRedo = structuredClone(recreated);
      }
    }
    if (undoEntry.post_side_snapshots) {
      const ps = undoEntry.post_side_snapshots;
      const allReqs = p.analysis?.requirements || [];
      const toApply = [
        ps.a,
        ps.b,
        ...(Array.isArray(ps.extra_snapshots) ? ps.extra_snapshots : []),
        ...(ps.created_req ? [ps.created_req] : []),
      ];
      for (const snap of toApply) {
        if (!snap?.id) continue;
        const existing = allReqs.find((x) => x.id === snap.id);
        if (existing) {
          for (const k of Object.keys(existing)) delete existing[k];
          Object.assign(existing, structuredClone(snap));
        } else {
          allReqs.push(structuredClone(snap));
        }
      }
      if (Array.isArray(ps.deliverable_snapshots)) {
        p.deliverables = ps.deliverable_snapshots.map((d) => structuredClone(d));
      }
      if (afterRedo?.status !== "conflicting" && Array.isArray(ps.conflict_edges) && ps.conflict_edges.length) {
        const edgeKeys = new Set(ps.conflict_edges.map((e) => `${e.source}|${e.target}|${e.type}`));
        p.analysis.relationships = (p.analysis.relationships || []).filter(
          (e) => !edgeKeys.has(`${e.source}|${e.target}|${e.type}`),
        );
      }
    }
  }

  const redoEntry = addHistory(
    p,
    beforeRedo,
    afterRedo || { id: undoEntry.requirement, title: undoEntry.requirement_title, status: "restored", description: "" },
    `Reapplied: ${orig?.reason || undoEntry.requirement_title}`,
    "redo",
    {
      entity: undoEntry.entity || "requirement",
      decision_status: "redone",
      redone_entry: undoEntry.id,
      proposal_id: undoEntry.proposal_id || "",
      question_id: undoEntry.question_id || "",
      source: undoEntry.source || [],
    },
  );
  undoEntry.redone = true;
  if (orig) {
    orig.undone = false;
    orig.redone_by = redoEntry.id;
  }
  if (undoEntry.proposal_id) {
    const prop = (p.changes || []).find((c) => c.id === undoEntry.proposal_id);
    if (prop) prop.decision = "approved";
  }
  for (const q of p.questions || []) {
    if (q.id === undoEntry.question_id || (undoEntry.proposal_id && q.answered_by_proposal === undoEntry.proposal_id)) {
      q.last_decision = "approved";
      appendQuestionHistory(p, q, "redone", {
        interpretation: `Reapplied previous decision: ${orig?.reason || undoEntry.requirement_title}`,
        previous_value: beforeRedo?.description || "",
        proposed_value: afterRedo?.description || "",
        decision: "redone",
        proposal_id: undoEntry.proposal_id || "",
        history_id: redoEntry.id,
      });
    }
  }
  if (undoEntry.entity !== "brief") recompute(p);
  return redoEntry;
}
