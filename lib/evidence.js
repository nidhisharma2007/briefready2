const NON_CLIENT_KINDS = new Set([
  "suggestion",
  "assistant_question",
  "assistant",
  "approval",
  "editor decision",
  "interpretation",
]);

const INDEX_UNIT = "code_points";

const NEGATION_CUES =
  /\b(?:no|not|without|exclude|excluding|avoid|never|do not|don['’]?t|nahi chahiye|nhi chahiye|nahi|nhi|mat lagana|mat dalna|mat rakho|mat rakhna|mat|skip|drop|reject|remove|hata do)\b|नहीं|मत/i;
const OPTIONAL_CUES =
  /\b(?:zaroori nahi|jaruri nahi|not mandatory|not essential|not strictly required|optional|nice to have|if possible|can skip|later phase|phase 2|maybe later|maybe|might|could|possibly|perhaps|baad mein|baad me|shayad|around|approx(?:imately)?|roughly|lagbhag|tbd|not sure|undecided)\b|ज़रूरी नहीं|जरूरी नहीं|वैकल्पिक|शायद|लगभग/i;

export function hasExplicitNegation(text) {
  return NEGATION_CUES.test(String(text || ""));
}

/**
 * Derive the three independent dimensions of a project requirement without mutating it:
 * 1. evidence  — what verbatim/verified evidence exists
 * 2. decision  — what the client or editor has decided
 * 3. active    — whether this version is currently active in the committed scope
 * Plus origin_kind to distinguish original statements, client replies, user decisions, and AI suggestions.
 */
export function getRecordDimensions(req, blockedIds = new Set()) {
  if (!req) {
    return { evidence: "none", decision: "missing", active: false, origin_kind: "original_statement" };
  }
  const refs = Array.isArray(req.evidence) ? req.evidence : [];
  const hasVisualOnly = refs.length > 0 && refs.every((e) => e.visual);
  const hasAmbiguous = refs.some((e) => e.ambiguous);
  const hasExact = refs.some((e) => !e.visual && e.verification === "exact");
  const hasNonVisual = refs.some((e) => !e.visual);
  const evidence = !refs.length
    ? "none"
    : hasVisualOnly
      ? "visual"
      : hasAmbiguous
        ? "ambiguous"
        : hasExact
          ? "verified"
          : hasNonVisual
            ? "contextual"
            : "none";

  const isBlocked = blockedIds instanceof Set ? blockedIds.has(req.id) : false;
  let decision = "proposed";
  if (req.status === "conflicting" || isBlocked) decision = "disputed";
  else if (req.status === "confirmed") decision = "confirmed";
  else if (req.status === "excluded") decision = "excluded";
  else if (req.status === "resolved") decision = "resolved";
  else if (req.status === "superseded") decision = "superseded";
  else if (req.status === "rejected") {
    decision = req.resolved_conflict ? "resolved" : "rejected_alternative";
  } else if (req.status === "unclear") decision = "unclear";
  else if (req.status === "missing") decision = "missing";
  else decision = "proposed";

  const active =
    !isBlocked &&
    !["conflicting", "rejected", "superseded", "resolved"].includes(req.status);

  let origin_kind = "original_statement";
  if (req.manual || req.manual_confirmed || req.origin === "brief_edit" || req.origin === "conflict_resolution") {
    origin_kind = "user_decision";
  } else if (req.origin === "reply_approval" || req.approved) {
    origin_kind = "client_reply";
  } else if (req.status === "inferred" && !hasNonVisual) {
    origin_kind = "ai_suggestion";
  }

  return { evidence, decision, active, origin_kind };
}

/**
 * Pure, read-only summary describing how strongly a requirement is supported by source evidence,
 * distinguishing verbatim client quotes, partial/edited wording, user decisions, and AI inferences.
 */
export function describeEvidenceSupport(req, sources = [], blockedIds = new Set()) {
  if (!req) {
    return {
      level: "unsupported",
      origin_kind: "original_statement",
      origin_label: "Unknown",
      supported_part: "",
      missing_or_inferred: "No requirement record available.",
      is_confirmed: false,
      is_superseded: false,
      has_archived_source: false,
      has_contradictory_source: false,
    };
  }
  const dims = getRecordDimensions(req, blockedIds);
  const srcMap = new Map((sources || []).map((s) => [s.id, s]));
  const refs = Array.isArray(req.evidence) ? req.evidence : [];
  const activeRefs = refs.filter((e) => !e.visual && e.quote);
  const hasArchivedSource = refs.some((e) => srcMap.get(e.source)?.removed);
  const isSuperseded =
    ["superseded", "resolved"].includes(req.status) ||
    (req.status === "rejected" && !req.resolved_conflict) ||
    hasArchivedSource;
  const hasContradictorySource = req.status === "conflicting" || dims.decision === "disputed";

  const originLabelMap = {
    original_statement: "Client statement",
    client_reply: "Client reply (approved)",
    user_decision: req.manual_confirmed ? "User decision (manual confirmation)" : "User decision",
    ai_suggestion: "AI suggestion (unconfirmed)",
  };
  const origin_label = originLabelMap[dims.origin_kind] || "Client statement";

  const supported_part = activeRefs.map((e) => String(e.quote || "").trim()).filter(Boolean).join(" | ");
  let level = "unsupported";
  let missing_or_inferred = "";

  if (req.manual_confirmed && !activeRefs.length) {
    level = "manual";
    missing_or_inferred = "Manually confirmed by editor — no direct client quote attached.";
  } else if (req.edit_support && ["contextual", "unsupported"].includes(req.edit_support.status)) {
    level = activeRefs.length ? "partial" : "unsupported";
    missing_or_inferred = req.edit_support.reason || "Edited wording differs from the original client quote.";
  } else if (refs.some((e) => e.ambiguous) || req.verification_status === "partial") {
    level = "partial";
    missing_or_inferred = req.reason || "Quote matches multiple passages or only partially supports the wording.";
  } else if (refs.length > 0 && refs.every((e) => e.visual)) {
    level = "visual";
    missing_or_inferred = "Derived from a visual/image source without verbatim text — verify with the client.";
  } else if (activeRefs.length > 0 && activeRefs.some((e) => e.verification === "exact")) {
    level = hasContradictorySource ? "partial" : "verified";
    missing_or_inferred = hasContradictorySource
      ? "Supported by verbatim quote(s), but disputed by conflicting evidence."
      : "";
  } else if (activeRefs.length > 0) {
    level = "partial";
    missing_or_inferred = "Matched using normalized wording — confirm exact details with the client.";
  } else {
    level = "unsupported";
    missing_or_inferred =
      req.status === "missing"
        ? "No client statement recorded yet."
        : "No supporting client quote found — treated as an unconfirmed inference/suggestion.";
  }

  const is_confirmed =
    dims.decision === "confirmed" &&
    dims.active &&
    !hasContradictorySource &&
    (level === "verified" || level === "manual" || Boolean(req.approved));

  return {
    level,
    origin_kind: dims.origin_kind,
    origin_label,
    supported_part,
    missing_or_inferred,
    is_confirmed,
    is_superseded: isSuperseded,
    has_archived_source: hasArchivedSource,
    has_contradictory_source: hasContradictorySource,
  };
}


export function context(p) {
  return (p.sources || []).filter(
    (s) => !s.removed && !s.reply && !NON_CLIENT_KINDS.has(s.kind),
  );
}

function utf16ToCodePointOffset(str, utf16Index) {
  return Array.from(str.slice(0, utf16Index)).length;
}

function codePointSlice(str, start, end) {
  return Array.from(str || "").slice(start, end).join("");
}

function computeLineAndParagraph(text, start16) {
  const before = text.slice(0, start16);
  const line = before.split(/\r?\n/).length;
  const paragraphs = before.split(/\r?\n[ \t]*\r?\n/);
  const paragraph = Math.max(1, paragraphs.length);
  return { line, paragraph };
}

function extractContext(text, start16, end16, radius = 60) {
  const chars = Array.from(text || "");
  const cpStart = utf16ToCodePointOffset(text, start16);
  const cpEnd = utf16ToCodePointOffset(text, end16);
  const beforeStart = Math.max(0, cpStart - radius);
  const afterEnd = Math.min(chars.length, cpEnd + radius);
  return {
    context_before: chars.slice(beforeStart, cpStart).join("").replace(/\s+/g, " ").trimStart(),
    context_after: chars.slice(cpEnd, afterEnd).join("").replace(/\s+/g, " ").trimEnd(),
    start: cpStart,
    end: cpEnd,
  };
}

/**
 * Reversible normalization: only normalizes harmless formatting (whitespace, line endings,
 * NBSP, curly quotes, dashes). Never removes negatives, amounts, dates, units, or phase labels.
 */
const DEVANAGARI_DIGITS = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
};

function buildNormalizedMap(text) {
  const normChars = [];
  const origStarts = [];
  const origEnds = [];
  let inSpace = false;
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const ch = text.slice(i, i + step);
    // Skip zero-width joiners/non-joiners/spaces and BOM common in copied Hindi/Hinglish/PDF text
    if (ch === "\u200B" || ch === "\u200C" || ch === "\u200D" || ch === "\uFEFF" || ch === "\u00AD") {
      if (inSpace && origEnds.length > 0) {
        origEnds[origEnds.length - 1] = i + step;
      }
      i += step;
      continue;
    }
    if (
      ch === "\r" ||
      ch === "\n" ||
      ch === "\t" ||
      ch === " " ||
      ch === "\u00A0" ||
      ch === "\u2007" ||
      ch === "\u202F"
    ) {
      if (!inSpace && normChars.length > 0) {
        normChars.push(" ");
        origStarts.push(i);
        origEnds.push(i + step);
        inSpace = true;
      } else if (inSpace && origEnds.length > 0) {
        origEnds[origEnds.length - 1] = i + step;
      }
    } else {
      let mapped = ch;
      if (ch === "‘" || ch === "’" || ch === "ʼ") mapped = "'";
      else if (ch === "“" || ch === "”") mapped = '"';
      else if (ch === "–" || ch === "—" || ch === "−") mapped = "-";
      else if (ch === "।" || ch === "॥") mapped = ".";
      else if (DEVANAGARI_DIGITS[ch]) mapped = DEVANAGARI_DIGITS[ch];
      normChars.push(mapped.toLowerCase());
      origStarts.push(i);
      origEnds.push(i + step);
      inSpace = false;
    }
    i += step;
  }
  // Trim trailing normalized space
  if (normChars.length && normChars[normChars.length - 1] === " ") {
    normChars.pop();
    origStarts.pop();
    origEnds.pop();
  }
  return { norm: normChars.join(""), origStarts, origEnds };
}

function findAllExact(text, query) {
  const matches = [];
  if (!query) return matches;
  let pos = 0;
  while (pos <= text.length) {
    const idx = text.indexOf(query, pos);
    if (idx < 0) break;
    matches.push({ start16: idx, end16: idx + query.length, match_mode: "exact" });
    pos = idx + Math.max(1, query.length);
    if (matches.length >= 25) break;
  }
  return matches;
}

function findAllNormalized(text, query) {
  const { norm, origStarts, origEnds } = buildNormalizedMap(text);
  const { norm: qNorm } = buildNormalizedMap(query.trim());
  if (!qNorm) return [];
  const matches = [];
  let pos = 0;
  while (pos <= norm.length) {
    const idx = norm.indexOf(qNorm, pos);
    if (idx < 0) break;
    const endIdx = idx + qNorm.length - 1;
    if (idx < origStarts.length && endIdx < origEnds.length) {
      matches.push({
        start16: origStarts[idx],
        end16: origEnds[endIdx],
        match_mode: "normalized",
      });
    }
    pos = idx + Math.max(1, qNorm.length);
    if (matches.length >= 25) break;
  }
  return matches;
}

function tokenOverlapScore(haystack, needle) {
  if (!haystack || !needle) return 0;
  const h = new Set(String(haystack).toLowerCase().match(/[\p{L}\p{N}₹$€£]+/gu) || []);
  const n = String(needle).toLowerCase().match(/[\p{L}\p{N}₹$€£]+/gu) || [];
  let score = 0;
  for (const w of n) {
    if (w.length > 1 && h.has(w)) score += 1;
    else if (/\d/.test(w) && h.has(w)) score += 2;
  }
  return score;
}

function lineAndParaContext(text, start16, end16) {
  const lineStart = Math.max(0, text.lastIndexOf("\n", Math.max(0, start16 - 1)) + 1);
  const nextNl = text.indexOf("\n", end16);
  const lineEnd = nextNl === -1 ? text.length : nextNl;
  const sameLine = text.slice(lineStart, start16) + " " + text.slice(end16, lineEnd);

  const before = text.slice(0, start16);
  const after = text.slice(end16);
  const paraBreakBefore = before.search(/\r?\n[ \t]*\r?\n(?!.*(?:\r?\n[ \t]*\r?\n))/s);
  const paraStart = paraBreakBefore >= 0 ? paraBreakBefore : 0;
  const paraBreakAfter = after.search(/\r?\n[ \t]*\r?\n/);
  const paraEnd = paraBreakAfter >= 0 ? end16 + paraBreakAfter : text.length;
  const samePara = text.slice(paraStart, start16) + " " + text.slice(end16, paraEnd);
  return { sameLine, samePara };
}

function disambiguateMatches(text, matches, citation, hints = {}) {
  if (matches.length === 1) {
    return { selected: matches[0], ambiguous: false, candidates: [] };
  }
  const scored = matches.map((m) => {
    const ctx = extractContext(text, m.start16, m.end16, 80);
    const { sameLine, samePara } = lineAndParaContext(text, m.start16, m.end16);
    let score = 0;
    if (typeof citation.start === "number" && ctx.start === citation.start) {
      score += 100;
    }
    if (citation.context_before && ctx.context_before) {
      score += tokenOverlapScore(ctx.context_before, citation.context_before) * 4;
    }
    if (citation.context_after && ctx.context_after) {
      score += tokenOverlapScore(ctx.context_after, citation.context_after) * 4;
    }
    if (hints.context) {
      score += tokenOverlapScore(sameLine, hints.context) * 4;
      score += tokenOverlapScore(samePara, hints.context) * 2;
    }
    if (hints.topic) {
      score += tokenOverlapScore(sameLine, hints.topic) * 3;
      score += tokenOverlapScore(samePara, hints.topic);
    }
    if (hints.phase) {
      score += tokenOverlapScore(sameLine, hints.phase) * 5;
      score += tokenOverlapScore(samePara, hints.phase) * 2;
    }
    if (hints.actor) {
      score += tokenOverlapScore(sameLine, hints.actor) * 5;
      score += tokenOverlapScore(samePara, hints.actor) * 2;
    }
    if (hints.polarity === "excluded" || hints.polarity === "included") {
      const hasLineNeg = NEGATION_CUES.test(sameLine) || NEGATION_CUES.test(text.slice(m.start16, m.end16));
      if (hints.polarity === "excluded" && hasLineNeg) score += 6;
      if (hints.polarity === "included" && !hasLineNeg) score += 3;
    }
    return { m, ctx, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const second = scored[1];
  if (top.score > 0 && top.score > second.score) {
    return {
      selected: { ...top.m, match_mode: "context_disambiguated" },
      ambiguous: false,
      candidates: [],
    };
  }
  // Truly ambiguous repeated occurrence — return candidates instead of guessing!
  const candidates = scored.slice(0, 6).map(({ m, ctx }) => {
    const { line, paragraph } = computeLineAndParagraph(text, m.start16);
    return {
      start: ctx.start,
      end: ctx.end,
      line,
      paragraph,
      context_before: ctx.context_before,
      context_after: ctx.context_after,
    };
  });
  return {
    selected: { ...top.m, match_mode: "ambiguous" },
    ambiguous: true,
    candidates,
  };
}

export function verify(citation, sources, hints = {}) {
  if (!citation) return null;
  const s = (sources || []).find((v) => v.id === citation.source);
  if (!s) return null;
  const q = String(citation.quote ?? "");
  if (s.kind === "image") {
    if (!q) {
      return {
        source: s.id,
        source_rev: s.rev || 1,
        type: "image",
        filename: s.filename,
        attachment_id: s.id,
        quote: "",
        visual: true,
        index_unit: INDEX_UNIT,
        verification: "contextual",
        match_mode: "visual",
      };
    }
    return null;
  }
  if (!q.trim()) return null;

  const parts = s.pages && s.pages.length ? s.pages : [s.text || ""];
  for (let index = 0; index < parts.length; index++) {
    const text = parts[index];
    let matches = findAllExact(text, q);
    if (!matches.length) {
      matches = findAllNormalized(text, q);
    }
    if (!matches.length) continue;

    const { selected, ambiguous, candidates } = disambiguateMatches(text, matches, citation, hints);
    const { context_before, context_after, start, end } = extractContext(
      text,
      selected.start16,
      selected.end16,
      60,
    );
    const { line, paragraph } = computeLineAndParagraph(text, selected.start16);
    const hasMultiLine = /\r?\n/.test(text);
    const hasMultiPara = /\r?\n[ \t]*\r?\n/.test(text);
    const exactMatch = selected.match_mode === "exact" || selected.match_mode === "context_disambiguated";
    return {
      source: s.id,
      source_rev: s.rev || 1,
      type: s.kind,
      filename: s.filename || null,
      attachment_id: s.attachment_id || (s.filename ? s.id : null),
      message_id: s.filename ? null : s.id,
      page: s.pages && s.pages.length ? index + 1 : null,
      line: hasMultiLine || s.filename ? line : null,
      paragraph: hasMultiPara || s.filename ? paragraph : null,
      quote: text.slice(selected.start16, selected.end16),
      start,
      end,
      index_unit: INDEX_UNIT,
      context_before,
      context_after,
      match_mode: selected.match_mode,
      verification: ambiguous ? "partial" : exactMatch ? "exact" : "contextual",
      ambiguous,
      ...(ambiguous ? { candidates } : {}),
    };
  }
  return null;
}

function extractNumbers(text) {
  const s = String(text || "").replace(/,/g, "");
  const out = new Set();
  const re = /(\d+(?:\.\d+)?)\s?(k|thousand|hazaar|hajar|hazar|lakh|lakhs|lac|crore|हजार|हज़ार|लाख)?/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    let val = Number(m[1]);
    if (!Number.isFinite(val)) continue;
    const u = (m[2] || "").toLowerCase();
    if (["k", "thousand", "hazaar", "hajar", "hazar", "हजार", "हज़ार"].includes(u)) val *= 1000;
    else if (["lakh", "lakhs", "lac", "लाख"].includes(u)) val *= 100000;
    else if (["crore"].includes(u)) val *= 10000000;
    out.add(String(Math.round(val)));
  }
  return out;
}

/**
 * Evaluate whether verified evidence actually supports the claim's polarity, numbers, and qualifiers.
 * An exact string match alone is NOT proof of an AI interpretation.
 */
export function assessClaimSupport(req, refs) {
  if (req.status === "missing") return { status: "missing", reason: "No client statement yet." };
  if (req.manual_confirmed) return { status: "manual_confirmed", reason: "Explicitly confirmed by editor." };
  const verified = (refs || []).filter((e) => !e.visual);
  if (!verified.length) {
    return {
      status: refs?.some((e) => e.visual) ? "contextual" : "insufficient",
      reason: refs?.some((e) => e.visual)
        ? "Visual interpretation only — verify with the client."
        : "No exact supporting quote found in active sources.",
    };
  }
  if (verified.some((e) => e.ambiguous)) {
    return {
      status: "partial",
      reason: "Quote appears multiple times and needs disambiguation.",
    };
  }
  const quoteText = verified.map((e) => e.quote || "").join(" ");
  const hasNeg = NEGATION_CUES.test(quoteText);
  const hasOpt = OPTIONAL_CUES.test(quoteText);

  // Guard against claiming an excluded/negated phrase as an included confirmed requirement
  if (
    req.status === "confirmed" &&
    ["features", "scope", "functional", "technical"].includes(req.area) &&
    req.title !== "Guest access" &&
    hasNeg &&
    !req.manual
  ) {
    const quoteLower = quoteText.toLowerCase();
    const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const titleWords = (req.title || "")
      .toLowerCase()
      .split(/[\s/,.;:!?()]+/)
      .filter((w) => w.length > 2);
    const matchesNegated = titleWords.some((w) => {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(w)}(?![\\p{L}\\p{N}])`, "giu");
      let m;
      while ((m = re.exec(quoteLower)) !== null) {
        const win = quoteText.slice(Math.max(0, m.index - 32), Math.min(quoteText.length, m.index + w.length + 32));
        if (NEGATION_CUES.test(win)) return true;
      }
      return false;
    });
    if (matchesNegated) {
      return {
        status: "insufficient",
        reason: "The cited passage contains negation near this feature. Confirm whether it should be excluded.",
      };
    }
  }

  // Guard against auto-confirming clearly hedged/optional statements
  if (req.status === "confirmed" && hasOpt && !req.manual && req.area !== "budget" && req.area !== "timeline") {
    return {
      status: "contextual",
      reason: "The cited passage uses optional or uncertain wording. Confirm with the client.",
    };
  }

  // Check numeric consistency when claim specifies normalized/explicit numbers
  if (req.normalized && !req.manual) {
    const claimNums = extractNumbers(req.normalized);
    const quoteNums = extractNumbers(quoteText);
    for (const n of claimNums) {
      if (Number(n) >= 100 && !quoteNums.has(n) && !req.conditions?.includes("Relative increase")) {
        return {
          status: "partial",
          reason: "Numeric value in interpretation does not directly match the cited quote.",
        };
      }
    }
  }

  const allExact = verified.every((e) => e.verification === "exact");
  return {
    status: allExact ? "exact" : "contextual",
    reason: allExact
      ? "Matched verbatim against the original source."
      : "Matched using whitespace/punctuation normalization against the original source.",
  };
}

export function recheckEditedSupport(req, sources) {
  const active = (sources || []).filter((s) => !s.removed);
  const refs = (req.evidence || []).filter((e) => !e.visual && active.some((s) => s.id === e.source));
  if (!refs.length) {
    return {
      status: req.manual_confirmed ? "manual" : "unsupported",
      reason: req.manual_confirmed
        ? "Manually confirmed by editor without a direct client quote."
        : "No original client quote linked to this edited requirement.",
      checked_at: new Date().toISOString(),
    };
  }
  const origText = refs.map((e) => e.quote || "").join(" ");
  const editNums = extractNumbers(req.description || "");
  const origNums = extractNumbers(origText);
  const addedNums = [...editNums].filter((n) => Number(n) >= 10 && !origNums.has(n));
  if (addedNums.length > 0) {
    return {
      status: "contextual",
      reason: `Edited text introduces number(s) (${addedNums.join(", ")}) not present in the original client quote.`,
      checked_at: new Date().toISOString(),
    };
  }
  if (req.description && origText && codePointSlice(origText, 0, origText.length).trim() === req.description.trim()) {
    return {
      status: "supported",
      reason: "Matches original client quote verbatim.",
      checked_at: new Date().toISOString(),
    };
  }
  const overlap = tokenOverlapScore(origText, req.description || "");
  if (overlap >= 2) {
    return {
      status: "contextual",
      reason: "Paraphrased or modified relative to the original quote. Original wording is preserved.",
      checked_at: new Date().toISOString(),
    };
  }
  return {
    status: "unsupported",
    reason: "Edited wording diverges significantly from the original client quote.",
    checked_at: new Date().toISOString(),
  };
}

export function ground(analysis, sources) {
  for (const r of [...(analysis.requirements || []), ...(analysis.relationships || [])]) {
    const hints = {
      topic: r.title || "",
      phase: r.phase || "",
      actor: r.role || "",
      context: r.description || "",
      polarity: r.polarity || (r.status === "excluded" ? "excluded" : r.status === "confirmed" ? "included" : ""),
    };
    const refs = [];
    for (const c of r.evidence || []) {
      const e = verify(c, sources, hints);
      if (e) refs.push(e);
    }
    r.evidence = r.status === "missing" ? [] : refs;
    const verified = r.evidence.filter((e) => !e.visual);
    const uniqueVerified = new Set(verified.map((e) => `${e.source}\0${e.quote}`)).size;

    if (!("status" in r)) {
      r.status = verified.length ? "confirmed" : "inferred";
    } else if (
      r.status !== "inferred" &&
      r.status !== "missing" &&
      r.origin !== "implementation_detail" &&
      !r.manual_confirmed &&
      uniqueVerified < (r.status === "conflicting" ? 2 : 1)
    ) {
      r.status = "inferred";
      r.reason = "Visual interpretation or insufficient exact evidence. Confirm with the client.";
      r.question = `Should we include ${r.title}?`;
    }

    // Apply claim-level verification checks (only on requirements, not relationships)
    if ("area" in r) {
      if (r.origin === "implementation_detail") {
        r.verification_status = "missing";
      } else {
        const support = assessClaimSupport(r, r.evidence);
        r.verification_status = support.status;
        if (
          !r.manual &&
          !r.manual_confirmed &&
          r.status === "confirmed" &&
          (support.status === "insufficient" || support.status === "partial" || (support.status === "contextual" && verified.some((e) => e.ambiguous)))
        ) {
          r.status = "inferred";
          r.reason = support.reason;
          r.question = r.question || `Please confirm: ${r.title}?`;
        }
        if (r.status === "missing") {
          r.evidence = [];
          r.verification_status = "missing";
        }
      }
    }
  }
  for (const d of analysis.deliverables || []) {
    const req = (analysis.requirements || []).find((r) => r.id === d.related);
    const titleLower = (d.title || "").toLowerCase();
    const coreToken = titleLower.split(/\s+/).find((w) => w.length >= 4) || titleLower;
    const reqEv = (req?.evidence || []).filter((e) => e.quote && !e.visual);
    const quoteSupports =
      reqEv.some((e) => {
        const q = (e.quote || "").toLowerCase();
        return q.includes(titleLower) || (coreToken && q.includes(coreToken));
      }) || (String(d.id || "").startsWith("df_") && reqEv.length > 0);
    if (d.status === "confirmed" && (!req || req.status !== "confirmed" || !quoteSupports)) {
      d.status = "proposed";
    }
  }
  return analysis;
}
