import { FEATURES, PATTERNS, VAGUE_SRC, guides } from "./analysis.js";
import { context } from "./evidence.js";
import { compose, fixArticles, formatDeliverablePhrase, isPhraseAlreadyCovered, series } from "./instruction.js";

export const BRIEF_VERSION = 3;

const SUPPORT = new Set([
  "inferred",
  "unclear",
  "missing",
  "conflicts",
  "pending",
  "questions",
  "request",
  "references",
]);

const TITLES = [
  ["title", "Project title"],
  ["instruction", "Final Project Instruction"],
  ["overview", "Project overview"],
  ["background", "Background"],
  ["objectives", "Project objectives"],
  ["audience", "Target audience"],
  ["scope", "Project scope"],
  ["functional", "Functional requirements"],
  ["features", "Features and functionality"],
  ["quality", "Quality requirements"],
  ["technical", "Technical requirements"],
  ["dependencies", "Dependencies"],
  ["constraints", "Constraints"],
  ["responsibilities", "Responsibilities"],
  ["budget", "Budget"],
  ["timeline", "Timeline"],
  ["deliverables", "Expected outcomes"],
  ["acceptance", "Acceptance criteria"],
  ["excluded", "Out of scope"],
  ["inferred", "Assumptions"],
  ["unclear", "Open details"],
  ["missing", "Missing information"],
  ["conflicts", "Unresolved conflicts"],
  ["pending", "Pending decisions"],
  ["questions", "Clarification questions"],
  ["request", "Original client request"],
  ["references", "Supporting evidence"],
];

const GENERIC = {
  overview: "We are defining the scope of this project. The details below reflect our current requirements.",
  budget: "We have yet to agree on a project budget.",
  timeline: "We have yet to agree on a delivery date.",
};

function sentence(raw) {
  let text = String(raw || "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?।])/g, "$1")
    .replace(/\.{2,}/g, ".")
    .trim()
    .replace(/^[ ,;:]+|[ ,;:]+$/g, "");
  if (!text) return "";
  text = fixArticles(text);
  const ending = ".!?।".includes(text[text.length - 1]) ? "" : ".";
  return text[0].toUpperCase() + text.slice(1) + ending;
}

function clientVoice(raw) {
  let text = String(raw || "").trim();
  text = text.replace(/^(?:(?:hey|hi|hello|please|pls|plz|basically|so)\b[ ,!]+)+/i, "");
  text = text.replace(/\b(?:my|mine)\b/gi, "our");
  text = text.replace(/^i['’]?m\b/i, "we are");
  text = text.replace(/^i (?:have|run|own)\b/i, (m) => "we " + m.slice(2).toLowerCase());
  text = text.replace(/^(we .+?),\s*(?:i |we )?need (.+)$/i, "$1 and need $2");
  text = text.replace(/\b(?:asap|as soon as possible|quickly|jaldi)\b/gi, "");
  text = text.replace(/^(?:(?:i|we)\s+)?(?:wanna|want|need|would like|require|looking for)\s+(?:to\s+)?/i, "");
  text = text.replace(/^(?:pls |please )?(?:build|create|make|develop|design) (?:us |me )?/i, "");
  text = text.replace(
    /\b(?:very|really|super)\s+(?=modern|fast|simple|beautiful|affordable|easy|user.friendly|premium|scalable)/gi,
    "",
  );
  text = text.replace(/\bsite\b(?=\s+(?:for|with|where|that)\b|$)/gi, "website");
  text = text.replace(/\bsee menu\b/gi, "view the menu");
  text = text.replace(/\s*,?\s+with\b/gi, " with");
  text = text.replace(/\s+/g, " ").replace(/^[ ,.!]+|[ ,.!]+$/g, "");
  text = text.replace(/^a (?=[aeiou])/i, "an ");
  text = text.replace(/^(an|a)\s+(user|unique|unit|university|one|url|ui|ux|upi|crm|pdf|kpi|qr)\b/i, "a $2");
  text = text.replace(/^(a|an)\s+(hour|honest|api|sms|otp|html|sql|ssl|xml|seo|faq|mvp|roi|sla|lms|hr|nda)\b/i, "an $2");
  return text;
}

function objective(raw) {
  const clean = clientVoice(raw);
  if (!clean) return GENERIC.overview;
  if (/[\u0900-\u097f]/.test(clean)) return sentence(clean.replace(/मुझे/g, "हमें"));
  if (/\b(?:hame|hume|humko|mujhe|chahiye|banwana|banana|banani|ke liye)\b/i.test(clean)) return sentence(clean);
  if (/^(?:our|the) .+ (?:is|are|will|must|should|needs?)\b/i.test(clean)) return sentence(clean);
  if (/^(a |an |the |our )/i.test(clean)) return sentence("We need " + clean);
  if (/^for\s+/i.test(clean)) return sentence("This project is designed " + clean);
  if (/^deliver /i.test(clean)) return sentence("We expect " + clean.slice(8) + " at handover");
  if (/^(?:(?:simple|modern|new|responsive) )?(?:website|mobile app|app|online store|portal|dashboard|logo|brochure|campaign)\b/i.test(clean)) {
    return sentence(fixArticles("We need a " + clean[0].toLowerCase() + clean.slice(1)));
  }
  if (/^(generate|improve|grow|reduce|increase|promote|launch|reach|sell|restore|collect|support|provide|analyse|analyze|help|connect|manage|automate|offer|track|enable)\b/i.test(clean)) {
    return sentence("Our objective is to " + clean[0].toLowerCase() + clean.slice(1));
  }
  if (/^(we|our|the|this)\b/i.test(clean)) return sentence(clean);
  return sentence("Our project will focus on " + clean);
}

function localText(r) {
  let raw = String(r.description || "").trim();
  const area = r.area;
  if (area === "objectives") return objective(raw);
  if (area === "timeline") {
    raw = raw.replace(/^(?:the |our |my )?timeline\s*(?:is\b|:|·|=)?\s*/i, "");
    if (raw.toLowerCase() === "no deadline") return "We have no fixed deadline.";
    if (/^(?:i |we )?need it (?:in|within|by|before|on) /i.test(raw)) {
      raw = raw.replace(/^(?:i |we )?need it /i, "");
    }
    if (/^(?:within|by|before|in|after|on|no later than)\b/i.test(raw)) {
      return sentence("We need delivery " + raw[0].toLowerCase() + raw.slice(1));
    }
    if (/^\d+\s*(?:days?|weeks?|months?)$/i.test(raw)) {
      return sentence("Our delivery timeframe is " + raw);
    }
    if (/\b(?:launch|delivered|due|delivery|complete|deadline|finish)\b/i.test(raw)) {
      return sentence(raw.replace(/^I\b/, "We"));
    }
    const m = PATTERNS.timeline.exec(raw);
    if (m && /^(?:by|before|in) /i.test(m[0])) return sentence("We need delivery " + m[0]);
    if (m && raw.slice(0, m.index).trim().toLowerCase().endsWith("within")) {
      return sentence("We need delivery within " + m[0]);
    }
    return sentence("Our target delivery timeframe is " + (m ? m[0] : raw));
  }
  if (area === "budget") {
    raw = raw.replace(/^\d+\s+(?=[A-Za-z\u0900-\u097f])/u, "").trim();
    raw = raw.replace(
      /\s*(?:,\s*)?(?:instead of|rather than|down from|up from|not)\s+(?:the\s+(?:old|previous|earlier|initial|original)\s+)?(?:budget\s+(?:of\s+)?)?(?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?\b/gi,
      "",
    );
    raw = raw.replace(
      /\b(?:from)\s+(?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?\s+(?:to)\s+((?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?)/gi,
      "$1",
    );
    raw = raw.replace(
      /(?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?\s*(?:ki\s+jagah|के\s+बजाय)\s*/gi,
      "",
    );
    if (/^(?:phase|stage|sprint|part)\s*\d+\s+budget\s*[:=-]?\s*/i.test(raw)) {
      return sentence(raw.replace(/\bbudget\s*:\s*/i, "budget is "));
    }
    raw = raw.replace(
      /^(?:(?:we|i) have a |our |my |the )?(?:(?:revised|updated|new|final)\s+)?(?:project )?budget\s*(?:is |of |:|·|=)?\s*/i,
      "",
    ).trim();
    if (/^(?:no budget limit|unlimited budget)$/i.test(raw)) {
      return "We have set no upper limit on the budget.";
    }
    if (/^(?:[₹$£€\d]|inr\b|rs\b|usd\b|up to|around|between|approximately|about)/i.test(raw)) {
      return sentence("Our budget is " + raw);
    }
    return sentence(raw);
  }
  if (area === "audience") {
    const m = /\b(?:target (?:audience|market)|audience|intended for|for)\b\s*(?:(?:is|are)\b\s*|[:·]\s*)?(.+)/i.exec(raw);
    if (m) {
      const group = m[1].split(/\s+with\s+|,\s*(?=budget|by |within )/i)[0];
      return sentence("This project is intended for " + group);
    }
    if (/के लिए|ke liye/i.test(raw)) return "";
    return sentence("This project is intended for " + raw);
  }
  if (area === "technical") {
    const terms = raw.match(new RegExp(PATTERNS.technical.source, "gi"));
    if (terms && !/\b(no|avoid|except|not|without)\b/i.test(raw)) {
      return sentence("We require " + series(terms));
    }
  }
  if (area === "scope") {
    if (/^(?:customers|users|staff) (?:should|need|must|can) /i.test(raw)) return sentence(clientVoice(raw));
    if (/^(?:we|i) (?:want|need|would like) to /i.test(raw)) return objective(raw);
    if (/^(?:we|our|users|customers|the|it|this|all|orders|staff)\b/i.test(raw)) return sentence(raw);
    if (/^(?:include|add|support|offer)\b/i.test(raw)) {
      return sentence("The scope should " + raw[0].toLowerCase() + raw.slice(1));
    }
    return objective(raw);
  }
  return sentence(raw);
}

function numbers(value) {
  return new Set(String(value || "").replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || []);
}

export function supported(text, evidence) {
  const tn = numbers(text);
  const en = numbers(evidence);
  for (const n of tn) if (!en.has(n)) return false;
  const patterns = [
    new RegExp(PATTERNS.technical.source, "gi"),
    /[$£€₹]|\b(?:usd|inr|eur|gbp|days?|weeks?|months?|hours?|lakh|crore)\b/gi,
  ];
  for (const pat of patterns) {
    const tSet = new Set((String(text || "").toLowerCase().match(pat)) || []);
    const eSet = new Set((String(evidence || "").toLowerCase().match(pat)) || []);
    for (const item of tSet) if (!eSet.has(item)) return false;
  }
  return FEATURES.every(([, pat]) => !pat.test(text) || pat.test(evidence));
}

export function preservesTerms(text, evidence) {
  const values = /[$₹€£]|\d+(?:\.\d+)?(?:\s*[kKmM]\b|%)?|\b(?:inr|usd|gbp|eur|lakh|crore|days?|weeks?|months?|hours?)\b/gi;
  const terms = (v) =>
    (String(v || "").replace(/,/g, "").match(values) || []).map((t) => t.toLowerCase().replace(/\s+/g, "")).sort();
  if (JSON.stringify(terms(text)) !== JSON.stringify(terms(evidence))) return false;
  const qualifiers = [
    /\b(?:around|about|approximately|roughly|approx|estimated)\b/i,
    /\b(?:up to|no more than|at most|capped at|cannot exceed|maximum|max)\b/i,
    /\b(?:at least|minimum|min|no less than)\b/i,
    /\b(?:before|prior to)\b/i,
  ];
  return qualifiers.every((q) => q.test(evidence) === q.test(text));
}

export function getConflictBlockedIds(a) {
  const blocked = new Set();
  if (!a) return blocked;
  for (const e of a.relationships || []) {
    if (e.type === "conflict") {
      blocked.add(e.source);
      blocked.add(e.target);
    }
  }
  for (const conflict of a.requirements || []) {
    if (conflict.status !== "conflicting") continue;
    blocked.add(conflict.id);
    if (conflict.sides?.a?.id) blocked.add(conflict.sides.a.id);
    if (conflict.sides?.b?.id) blocked.add(conflict.sides.b.id);
    for (const aid of conflict.affected_ids || []) blocked.add(aid);
    const isPaymentConflict =
      /online payment|payment/i.test(conflict.title || "") ||
      /online payment/i.test(conflict.incompatibility || "");
    for (const r of a.requirements || []) {
      if (r.status !== "confirmed" && r.status !== "excluded") continue;
      const sharesEvidence = (r.evidence || []).some((ev) =>
        (conflict.evidence || []).some((other) => ev.source === other.source && ev.quote === other.quote),
      );
      if (r.area === conflict.area && sharesEvidence) {
        blocked.add(r.id);
      }
      // Keep payment-provider details (e.g., Razorpay, Stripe, UPI) connected to an active payment conflict.
      if (
        isPaymentConflict &&
        r.area === "technical" &&
        /\b(?:razorpay|stripe|upi|paypal|paytm|cashfree|phonepe|payu|ccavenue)\b/i.test(`${r.title || ""} ${r.description || ""}`) &&
        (sharesEvidence || /\bpayment/i.test(r.description || ""))
      ) {
        blocked.add(r.id);
      }
    }
  }
  return blocked;
}

const conflictIds = getConflictBlockedIds;

export function getSupportingReqIds(d) {
  if (!d) return [];
  if (Array.isArray(d.related_reqs) && d.related_reqs.length) {
    return [...new Set(d.related_reqs.filter(Boolean))];
  }
  return d.related ? [d.related] : [];
}

const EXCLUSION_NEG_RE = /\b(?:no|not|never|without|exclude[sd]?|excluding|do not|don['’]?t|avoid|prohibit(?:ed)?|skip|remove|omit|nahi|nhi|mat)\b|नहीं|मत/i;

export function formatExclusionText(r) {
  if (!r) return "";
  if (r.exclusion_summary && String(r.exclusion_summary).trim()) {
    return sentence(r.exclusion_summary);
  }
  const desc = String(r.description || "").replace(/\s+/g, " ").trim();
  const title = String(r.title || "").trim();
  const phasePrefix = r.phase ? `In ${r.phase}, ` : "";
  const roleSuffix = r.role ? ` for ${r.role}` : "";
  // If description is already phrased negatively in English, keep it cleanly.
  if (/^(?:no|not|never|without|exclude[sd]?|excluding|do not|don['’]?t|avoid|omit|prohibit)\b/i.test(desc)) {
    return sentence(desc);
  }
  // If description uses Hindi/Hinglish negation for a known requirement title, produce accurate negative wording.
  if (EXCLUSION_NEG_RE.test(desc)) {
    if (/(?:nahi|nhi|mat)\b|नहीं|मत/i.test(desc) && title && !/^[a-z0-9\s]+$/i.test(desc)) {
      return sentence(`${phasePrefix}exclude ${title.toLowerCase()}${roleSuffix}`);
    }
    if (/(?:nahi chahiye|nhi chahiye|mat lagana|mat dalna|mat rakho|mat rakhna)/i.test(desc) && title) {
      return sentence(`${phasePrefix}exclude ${title.toLowerCase()}${roleSuffix}`);
    }
    return sentence(desc);
  }
  // Positive source sentence marked excluded — NEVER emit it as an active positive command in Out of scope!
  if (/\b(?:prepaid|pay online|advance.*online|online payment)\b/i.test(desc)) {
    const atCheckout = /\bcheckout\b/i.test(desc);
    return sentence(
      `${phasePrefix}exclude mandatory online prepayment${atCheckout ? " at checkout" : ""}${roleSuffix}`,
    );
  }
  if (title) {
    return sentence(`${phasePrefix}exclude ${title.toLowerCase()}${roleSuffix}`);
  }
  return sentence(`${phasePrefix}exclude this item from scope${roleSuffix}`);
}

export function getDeliverableSupersededReason(p, d) {
  if (!d) return "Deliverable missing.";
  if (d.status === "rejected") return "Deliverable was rejected.";
  const reqIds = getSupportingReqIds(d);
  if (!reqIds.length) return "";
  const reqs = p?.analysis?.requirements || [];
  const linked = reqIds.map((rid) => reqs.find((r) => r.id === rid)).filter(Boolean);
  if (!linked.length) return "Linked requirement no longer exists.";
  const allInactive = linked.every((r) => r.status === "excluded" || r.status === "rejected");
  if (allInactive) {
    const first = linked[0];
    if (first.status === "excluded") return `Linked requirement “${first.title}” is excluded.`;
    return first.resolved_conflict
      ? `Linked conflict “${first.title}” was resolved.`
      : `Linked requirement “${first.title}” is rejected.`;
  }
  // If a primary/related requirement is explicitly excluded/rejected while a secondary remains active,
  // non-shared deliverables with a single primary link still check primary first in reconcileDeliverables.
  return "";
}

export function deriveActiveDeliverables(p) {
  return (p?.deliverables || []).filter((d) => {
    if (!d || d.status === "rejected" || d.superseded) return false;
    if (d.manual && d.needs_review) return true;
    return !getDeliverableSupersededReason(p, d);
  });
}

function sectionsFor(p) {
  const a = p.analysis;
  const lines = {};
  for (const [k] of TITLES) lines[k] = [];
  lines.title.push(p.title);

  const active = context(p);
  const original = active.filter((s) => s.kind === "message");
  lines.request = original.length
    ? original.map((s) => s.text)
    : active.filter((s) => s.filename).map((s) => s.text || s.filename || "");

  const labels = {};
  (p.sources || []).forEach((s, i) => {
    labels[s.id] =
      s.original_name ||
      s.filename ||
      `${s.kind ? s.kind[0].toUpperCase() + s.kind.slice(1) : "Source"} ${i + 1}`;
  });

  const facts = {};
  const blocked = conflictIds(a);
  const disputed = new Set();
  const disputedTitles = new Set();
  for (const r of a.requirements || []) {
    if (blocked.has(r.id)) {
      disputed.add(r.id);
      for (const ev of r.evidence || []) {
        if (ev.quote) disputedTitles.add(ev.quote);
      }
    }
  }
  if (disputedTitles.has(p.title)) lines.title = ["Project proposal"];

  for (const r of a.requirements || []) {
    if (r.status === "rejected" || r.status === "superseded" || r.status === "resolved") continue;
    if (r.area === "objectives" && disputed.has(r.id)) continue;
    if ((r.status === "confirmed" || r.status === "excluded") && !blocked.has(r.id)) {
      facts[r.id] = r;
    } else if (["unclear", "missing", "inferred"].includes(r.status)) {
      lines[r.status].push(`${r.title} — ${r.description}`);
      lines.pending.push(r.title);
    } else if (r.status === "conflicting") {
      const kind = r.conflict_kind === "possible_dependency" ? "Possible dependency" : "Verified contradiction";
      lines.conflicts.push(`${kind}: ${r.title} — ${r.incompatibility || r.description}`);
      lines.pending.push(`Conflict · ${r.title} — ${r.description}`);
    }
    if (r.status === "missing") continue;
    if (r.manual_confirmed && !(r.evidence || []).length) {
      lines.references.push(`${r.title} · Manual confirmation (no client quote)`);
    }
    for (const e of r.evidence || []) {
      let label = labels[e.source] || "Source";
      if (e.page) label += ` p. ${e.page}`;
      if (e.paragraph) label += ` para ${e.paragraph}`;
      if (e.line) label += ` line ${e.line}`;
      if (e.verification && e.verification !== "exact") label += ` (${e.verification})`;
      const quote = e.visual ? "Visual interpretation" : `“${e.quote}”`;
      lines.references.push(`${r.title} · ${label} · ${quote}`);
    }
  }
  lines.questions = (p.questions || []).filter((q) => q.status === "open").map((q) => q.text);

  const local = a.engine === "Local rules";
  if (p.title === a.title) {
    const confirmedText = Object.values(facts)
      .filter((r) => r.status === "confirmed")
      .flatMap((r) => (r.evidence || []).map((e) => e.quote))
      .join(" ");
    const domainKeys = Object.keys(guides(confirmedText));
    if (
      !confirmedText ||
      !supported(p.title, confirmedText) ||
      (local && !domainKeys.includes((a.domain || "").split(", ")[0]))
    ) {
      lines.title = ["Project proposal"];
    }
  }
  if (
    local &&
    p.title === a.title &&
    (a.requirements || []).some((r) => (r.description || "").slice(0, 54) === p.title)
  ) {
    const d = (p.deliverables || []).find((x) => x.status === "confirmed" && x.related in facts);
    let named = d ? d.title : "";
    if (
      named.toLowerCase() === "site" ||
      (!named && Object.values(facts).some((r) => /\bsite\b/i.test(r.description || "")))
    ) {
      named = "website";
    }
    lines.title = [named ? `${named[0].toUpperCase() + named.slice(1)} proposal` : "Project proposal"];
  }

  let features = [];
  const excluded = [];
  const confirmedFeatureTitles = new Set(
    Object.values(facts)
      .filter((r) => r.area === "features" && r.status === "confirmed")
      .map((r) => r.title.toLowerCase()),
  );
  const excludedFeatureTitles = new Set(
    Object.values(facts)
      .filter((r) => r.area === "features" && r.status === "excluded")
      .map((r) => r.title.toLowerCase()),
  );
  const hasScopeQualifier = (r) =>
    Boolean(
      r.phase ||
        r.role ||
        (r.conditions && !/^(?:exclusive constraint|optional)/i.test(r.conditions)) ||
        (confirmedFeatureTitles.has(r.title.toLowerCase()) &&
          excludedFeatureTitles.has(r.title.toLowerCase())),
    );
  for (const r of Object.values(facts)) {
    let part = r.area;
    if (r.status === "excluded") {
      if (r.exclusion_summary) {
        lines.excluded.push(formatExclusionText(r));
      } else if (local && !r.manual && part === "features" && !hasScopeQualifier(r)) {
        excluded.push(r.title.toLowerCase());
      } else {
        lines.excluded.push(formatExclusionText(r));
      }
      continue;
    }
    if (local && !r.manual && part === "features") {
      const name = r.title.toLowerCase();
      if (
        ["instagram campaign", "lead generation", "language support", "feedback analysis"].includes(name) &&
        Object.values(facts).some((other) => other.area === "objectives" && other.description === r.description)
      ) {
        continue;
      }
      if (
        hasScopeQualifier(r) ||
        ["language support", "data source", "output format", "instagram campaign"].includes(name)
      ) {
        lines.features.push(sentence(r.description));
      } else {
        features.push(name);
      }
      continue;
    }
    if (local && !r.manual && part === "objectives") {
      let raw = r.description || "";
      const others = Object.values(facts).filter((x) => x.area === "features" && x.description === raw);
      if (others.length && /\b(?:website|site|app|portal|platform|store)\b/i.test(raw)) {
        const parts = raw.split(/\s+(?:with|including|that includes)\s+/i);
        if (parts.length >= 2) {
          let remainder = parts.slice(1).join(" ");
          for (const [, pat] of FEATURES) remainder = remainder.replace(new RegExp(pat.source, "gi"), "");
          remainder = remainder.replace(new RegExp(VAGUE_SRC, "gi"), "");
          remainder = remainder.replace(/\b(and|a|an|the|or)\b|[ ,&]/gi, "");
          if (!remainder) raw = parts[0];
        }
      }
      lines.overview.push(objective(raw.replace(/[ ,]+$/, "")));
      continue;
    }
    if (local && !r.manual && part === "scope" && /^deliver /i.test(r.description || "")) {
      lines.deliverables.push(objective(r.description));
      continue;
    }
    if (
      local &&
      part === "scope" &&
      /^(?:wanna|(?:(?:we|i) )?(?:want|would like) to) launch /i.test(r.description || "")
    ) {
      const target = r.description.split(/\blaunch /i).slice(1).join("launch ");
      lines.timeline.push(sentence("We aim to launch " + target));
      continue;
    }
    if (local && part === "scope" && /^our (customers|users|audience) (are|is) /i.test(r.description || "")) {
      part = "audience";
    }
    if (local && part === "scope" && /^(?:we|i) (?:want|need|would like) to /i.test(r.description || "")) {
      part = "objectives";
    }
    const prose = local ? localText(r) : sentence(r.description);
    if (prose) {
      if (!lines[part]) lines[part] = [];
      lines[part].push(prose);
    }
  }

  if (features.length) {
    const actions = {
      "online ordering": "place orders online",
      "product catalogue": "browse the product catalogue",
      "online payment": "pay online",
      "user login": "sign in",
      "account registration": "create an account",
      "shopping cart": "add products to a shopping cart",
      checkout: "complete checkout",
      "guest access": "use the service without creating an account",
      bookings: "make a booking",
      search: "search",
      "cash on delivery": "pay cash on delivery",
      delivery: "request delivery",
      "contact form": "submit enquiries through the contact form",
      "whatsapp integration": "reach the business via WhatsApp",
    };
    features = [...new Set(features)];
    if (features.includes("online ordering") && features.includes("product catalogue")) {
      features = features.filter((f) => f !== "product catalogue");
      features.unshift("product catalogue");
    }
    const verbs = features.filter((k) => actions[k]).map((k) => actions[k]);
    if (verbs.length) lines.features.push(sentence("Users should be able to " + series(verbs)));
    let extra = features.filter((k) => !actions[k]);
    if (extra.includes("mobile support")) {
      lines.features.push("The design should adapt to mobile screens.");
      extra = extra.filter((k) => k !== "mobile support");
    }
    if (extra.length) lines.features.push(sentence("The scope includes " + series(extra)));
  }

  if (excluded.length) {
    lines.excluded.push(sentence(`We have excluded ${series(excluded)} from the scope`));
  }
  if (!lines.overview.length && lines.objectives.length) {
    lines.overview.push(lines.objectives.shift());
  }
  if (!lines.overview.length) lines.overview.push(GENERIC.overview);

  for (const key of ["budget", "timeline"]) {
    if (!lines[key].length && key in (a.areas || {})) {
      const urgent =
        key === "timeline" &&
        local &&
        (a.requirements || []).some(
          (r) =>
            r.area === "timeline" &&
            r.status === "unclear" &&
            /^(?:asap|as soon as possible|quickly|soon|jaldi|जल्दी)$/i.test(r.title || ""),
        );
      lines[key].push(
        urgent
          ? "We would like the project completed as soon as possible. The delivery date remains open."
          : GENERIC[key],
      );
    }
  }

  const deliverables = deriveActiveDeliverables(p).filter((d) => {
    if (d.status !== "confirmed" || d.needs_review) return false;
    const suppIds = getSupportingReqIds(d);
    if (suppIds.some((id) => blocked.has(id))) return false;
    if (d.manual) return true;
    return suppIds.length > 0 && suppIds.every((id) => id in facts && facts[id].status === "confirmed");
  });
  for (const d of deliverables) {
    if (lines.deliverables.some((line) => line.toLowerCase().includes(d.title.toLowerCase()))) {
      continue;
    }
    if (local && !d.manual && lines.overview.some((line) => line.toLowerCase().includes(d.title.toLowerCase()))) {
      continue;
    }
    const name = formatDeliverablePhrase(d.title);
    if (!name) continue;
    const phrase = /^(?:the|our|an?) /i.test(name) ? name : fixArticles(`a ${name}`);
    lines.deliverables.push(sentence(`Handover includes ${phrase}`));
    if (
      d.manual &&
      d.description &&
      !Object.values(facts).some((r) => r.description === d.description)
    ) {
      lines.deliverables.push(sentence(d.description));
    }
  }

  lines.instruction = [compose(lines, a.requirements, facts, deliverables)];
  return lines;
}

export function toSingleParagraph(text) {
  return String(text || "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const DEVANAGARI_DIGITS = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9" };
function normalizeFactText(raw) {
  return String(raw || "")
    .replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] || ch)
    .replace(/चरण/g, "phase")
    .replace(/फेज|फेज़/g, "phase")
    .replace(/बजट/g, "budget")
    .replace(/डिलीवरी|समयसीमा|तारीख/g, "timeline")
    .replace(/रुपये|रुपए|रु\.?/g, "₹")
    .replace(/\b(?:bujet|budgt|budjet|bugdet)\b/gi, "budget")
    .replace(/\b(?:deadlne|dedline|timline|delivry|launc)\b/gi, "timeline")
    .replace(/\b(?:phas|phse|pase)\b/gi, "phase")
    .replace(/\s+/g, " ")
    .trim();
}

function extractPhaseKey(text) {
  const norm = normalizeFactText(text).toLowerCase();
  const m = /\b(?:phase|part|stage|milestone|sprint|step|tier|v)\s*([0-9]+|one|two|three|four|i{1,3}|iv)\b/i.exec(norm);
  if (!m) return "";
  const map = { one: "1", two: "2", three: "3", four: "4", i: "1", ii: "2", iii: "3", iv: "4" };
  return `phase ${map[m[1].toLowerCase()] || m[1]}`;
}

function extractRoleKey(text) {
  const norm = normalizeFactText(text).toLowerCase();
  const m = /\b(?:for|by|role:?)\s+(admins?|staff|customers?|users?|students?|teachers?|doctors?|patients?|guests?|vendors?|managers?|parents?|families)\b/i.exec(norm);
  return m ? m[1].replace(/s$/, "") : "";
}

function normalizeCurrencyNumber(token) {
  const t = normalizeFactText(token).replace(/,/g, "").trim();
  const kMatch = /^(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)?\s*(\d+(?:\.\d+)?)\s*(k|lakh|lac|cr|crore)?$/i.exec(t);
  if (!kMatch) return t;
  let num = Number(kMatch[1]);
  const unit = (kMatch[2] || "").toLowerCase();
  if (unit === "k") num *= 1000;
  else if (unit === "lakh" || unit === "lac") num *= 100000;
  else if (unit === "cr" || unit === "crore") num *= 10000000;
  return Number.isFinite(num) ? String(num) : t;
}

function extractValueMatches(text, area = "") {
  const norm = normalizeFactText(text);
  const out = [];
  if (area === "budget") {
    const re = /(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:k|lakh|lac|cr|crore))?|\b\d[\d,]*(?:\.\d+)?\s*(?:k|lakh|lac|cr|crore)\b|\b\d{4,9}\b/gi;
    let m;
    while ((m = re.exec(norm)) !== null) {
      out.push({ raw: m[0].trim(), key: normalizeCurrencyNumber(m[0]) });
    }
    return out;
  }
  if (area === "timeline") {
    const re = /\b(?:\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+\d{4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?|\d+\s*(?:days?|weeks?|months?|din|hafte|mahine)|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/gi;
    let m;
    while ((m = re.exec(norm)) !== null) {
      out.push({ raw: m[0].trim(), key: m[0].trim().toLowerCase().replace(/\s+/g, " ") });
    }
    return out;
  }
  return out;
}

function splitSegments(text) {
  return String(text || "")
    .split(/(?:\r?\n)+|(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function tokenOverlapScore(a, b) {
  const stop = new Set(["the", "and", "for", "with", "that", "this", "from", "our", "your", "are", "was", "will", "should", "must", "can", "have", "has", "been", "into", "is", "of", "to", "in", "on", "at", "by", "a", "an", "as", "be"]);
  const words = (s) =>
    new Set(
      normalizeFactText(s)
        .toLowerCase()
        .replace(/[^a-z0-9₹$€£\u0900-\u097f]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !stop.has(w)),
    );
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return 0;
  let hit = 0;
  for (const w of wa) if (wb.has(w)) hit++;
  return hit / Math.max(wa.size, wb.size);
}

export function detectBriefSectionFactChanges(p, sectionId, newText) {
  const FACT_SECTIONS = new Set([
    "budget",
    "timeline",
    "audience",
    "scope",
    "objectives",
    "features",
    "technical",
    "constraints",
    "deliverables",
    "acceptance",
    "responsibilities",
    "quality",
    "dependencies",
    "background",
  ]);
  if (!FACT_SECTIONS.has(sectionId)) return [];
  const section = (p.brief || []).find((s) => s.id === sectionId);
  if (!section) return [];
  const oldText = String(section.generated || section.text || "");
  if (String(newText || "").trim() === oldText.trim()) return [];

  const areaReqs = (p.analysis?.requirements || []).filter(
    (r) => r.area === sectionId && r.status !== "rejected" && r.status !== "missing" && r.status !== "conflicting",
  );
  if (!areaReqs.length) return [];

  const instrSec = (p.brief || []).find((s) => s.id === "instruction");
  const instrManual = Boolean(instrSec?.manual);

  const oldSegs = splitSegments(oldText);
  const newSegs = splitSegments(newText);
  const oldNormSet = new Set(oldSegs.map((s) => s.replace(/[.!?।]+$/g, "").trim().toLowerCase()));
  const changedNewSegs = newSegs.filter((s) => !oldNormSet.has(s.replace(/[.!?।]+$/g, "").trim().toLowerCase()));

  if (!changedNewSegs.length) return [];

  const updates = [];
  const usedReqIds = new Set();

  for (const seg of changedNewSegs) {
    const segPhase = extractPhaseKey(seg);
    const segRole = extractRoleKey(seg);
    const segVals = extractValueMatches(seg, sectionId);
    const cleanedSeg = seg.replace(/[.!?।]+$/g, "").trim();

    // Filter candidate requirements by explicit context (phase / role) first.
    let candidates = areaReqs.filter((r) => !usedReqIds.has(r.id));
    if (segPhase) {
      const phaseHits = candidates.filter((r) => {
        const rp = extractPhaseKey(`${r.phase || ""} ${r.conditions || ""} ${r.description || ""}`);
        return rp === segPhase;
      });
      if (phaseHits.length) candidates = phaseHits;
    } else {
      // No phase specified in edited segment — do NOT pick one phased requirement arbitrarily if multiple exist!
      const phasedCount = candidates.filter((r) => Boolean(extractPhaseKey(`${r.phase || ""} ${r.conditions || ""} ${r.description || ""}`))).length;
      if (phasedCount >= 2 && (sectionId === "budget" || sectionId === "timeline")) {
        updates.push({
          id: `amb_${sectionId}_${updates.length}`,
          section_id: sectionId,
          req_id: "",
          req_title: section.title,
          candidate_ids: candidates.map((r) => r.id),
          candidate_labels: candidates.map((r) => `${r.title}: ${r.description}`),
          phase: "",
          role: segRole,
          old_value: "",
          new_value: segVals[0]?.raw || cleanedSeg,
          old_desc: candidates.map((r) => r.description).join(" | "),
          proposed_desc: cleanedSeg,
          ambiguous: true,
          requires_confirmation: true,
          reason: "Multiple phased requirements exist and this edit does not specify which one to update.",
        });
        continue;
      }
    }

    if (segRole) {
      const roleHits = candidates.filter((r) => {
        const rr = extractRoleKey(`${r.role || ""} ${r.conditions || ""} ${r.description || ""}`);
        return rr === segRole;
      });
      if (roleHits.length) candidates = roleHits;
    }

    let matchedReq = null;
    if (candidates.length === 1) {
      matchedReq = candidates[0];
    } else if (candidates.length > 1) {
      const scored = candidates
        .map((r) => ({ r, score: tokenOverlapScore(cleanedSeg, r.description) }))
        .sort((a, b) => b.score - a.score);
      if (scored[0].score >= 0.45 && scored[0].score - scored[1].score >= 0.15) {
        matchedReq = scored[0].r;
      } else {
        updates.push({
          id: `amb_${sectionId}_${updates.length}`,
          section_id: sectionId,
          req_id: "",
          req_title: section.title,
          candidate_ids: candidates.map((r) => r.id),
          candidate_labels: candidates.map((r) => `${r.title}: ${r.description}`),
          phase: segPhase,
          role: segRole,
          old_value: "",
          new_value: segVals[0]?.raw || cleanedSeg,
          old_desc: candidates.map((r) => r.description).join(" | "),
          proposed_desc: cleanedSeg,
          ambiguous: true,
          requires_confirmation: true,
          reason: "Could not uniquely match this edit to one requirement. Choose which item to update or keep as draft text.",
        });
        continue;
      }
    }

    if (!matchedReq) continue;
    const oldVals = extractValueMatches(matchedReq.description, sectionId);
    const oldKey = oldVals[0]?.key || "";
    const newKey = segVals[0]?.key || "";
    const valueChanged = Boolean(newKey && oldKey !== newKey);
    const descChanged = cleanedSeg.toLowerCase() !== String(matchedReq.description || "").replace(/[.!?।]+$/g, "").trim().toLowerCase();

    if (!valueChanged && !descChanged) continue;
    if (
      (sectionId === "budget" || sectionId === "timeline") &&
      oldKey &&
      newKey &&
      oldKey === newKey &&
      !/\b(?:per month|monthly|yearly|annual|excluding|including|tax|gst|plus|minimum|max|maximum|deposit|advance)\b/i.test(cleanedSeg)
    ) {
      continue;
    }

    // Preserve structured phrasing when replacing a single clear budget/timeline value.
    let proposedDesc = cleanedSeg;
    if (valueChanged && oldVals[0]?.raw && segVals[0]?.raw) {
      const rawDesc = String(matchedReq.description || "");
      const idx = rawDesc.toLowerCase().indexOf(oldVals[0].raw.toLowerCase());
      if (idx !== -1 && (segPhase || areaReqs.length === 1)) {
        proposedDesc = rawDesc.slice(0, idx) + segVals[0].raw + rawDesc.slice(idx + oldVals[0].raw.length);
      }
    }

    // For extra custom lines added alongside an unchanged existing fact (e.g., "Invoices sent monthly."),
    // treat them as custom draft wording instead of overwriting the structured fact if overlap is very low.
    if (
      (sectionId === "budget" || sectionId === "timeline") &&
      !valueChanged &&
      tokenOverlapScore(cleanedSeg, matchedReq.description) < 0.35
    ) {
      continue;
    }

    usedReqIds.add(matchedReq.id);
    const requiresConfirmation = Boolean(
      matchedReq.approved || matchedReq.manual || instrManual,
    );
    updates.push({
      id: `upd_${matchedReq.id}`,
      section_id: sectionId,
      req_id: matchedReq.id,
      req_title: matchedReq.title,
      phase: matchedReq.phase || segPhase || "",
      role: matchedReq.role || segRole || "",
      old_value: oldVals[0]?.raw || matchedReq.description,
      new_value: segVals[0]?.raw || cleanedSeg,
      old_desc: matchedReq.description,
      proposed_desc: proposedDesc,
      ambiguous: false,
      requires_confirmation: requiresConfirmation,
      reason: matchedReq.approved
        ? "This edit modifies an approved requirement."
        : matchedReq.manual
          ? "This edit modifies a manually edited requirement."
          : instrManual
            ? "Final Project Instruction contains manual edits that would be affected."
            : "Unambiguous change to a single structured fact.",
    });
  }

  return updates;
}

export function computeBriefSyncStatus(p) {
  const brief = p?.brief || [];
  const unsynced = [];
  const pendingFactUpdates = [];
  for (const s of brief) {
    if (s.supporting) continue;
    const hasPendingFacts = Array.isArray(s.pending_fact_updates) && s.pending_fact_updates.length > 0;
    const diverged = Boolean(s.manual && String(s.text || "").trim() !== String(s.generated || "").trim());
    if (s.changed || hasPendingFacts || (diverged && s.id !== "title")) {
      unsynced.push({
        id: s.id,
        title: s.title,
        reason: s.changed
          ? "Project details updated after manual edit"
          : hasPendingFacts
            ? "Draft edit changes structured requirement(s)"
            : "Manual draft differs from generated section",
      });
    }
    if (hasPendingFacts) {
      for (const u of s.pending_fact_updates) {
        pendingFactUpdates.push(u);
      }
    }
  }
  const synchronized = unsynced.length === 0;
  return {
    synchronized,
    status_label: synchronized ? "All sections synchronized" : "Draft saved",
    unsynced_sections: unsynced,
    pending_fact_updates: pendingFactUpdates,
  };
}

export function buildExportSnapshot(p, { includeNotes = false, draftMode = "current" } = {}) {
  const a = p?.analysis || { requirements: [] };
  const reqs = a.requirements || [];
  const draftInfo = checkBrief(p);
  const syncStatus = computeBriefSyncStatus(p);
  const pickText = (s) => {
    if (!s) return "";
    if (draftMode === "generated" && s.generated) return s.generated;
    return s.text || "";
  };

  const titleSec = (p.brief || []).find((s) => s.id === "title");
  const instrSec = (p.brief || []).find((s) => s.id === "instruction");
  const title = (pickText(titleSec) || p.title || "Project brief").trim();
  const instruction = toSingleParagraph(pickText(instrSec));

  const sections = (p.brief || [])
    .filter((s) => !s.supporting)
    .map((s) => ({
      id: s.id,
      title: s.title,
      text: s.id === "instruction" ? instruction : pickText(s),
      manual: Boolean(s.manual),
      changed: Boolean(s.changed),
      supporting: false,
    }));

  const notes_sections = (p.brief || [])
    .filter((s) => s.supporting)
    .map((s) => ({
      id: s.id,
      title: s.title,
      text: pickText(s),
      manual: Boolean(s.manual),
      changed: Boolean(s.changed),
      supporting: true,
    }));

  // Pending decisions strictly separated from agreed commitments
  const pending_decisions = [];
  for (const r of reqs) {
    if (r.status === "conflicting") {
      pending_decisions.push({
        kind: "conflict",
        label: "Conflict",
        title: r.title,
        detail: r.incompatibility || r.reason || r.description,
      });
    } else if (r.status === "unclear" || r.status === "inferred" || r.status === "missing") {
      pending_decisions.push({
        kind: r.status,
        label: r.status === "inferred" ? "Assumption" : r.status === "missing" ? "Missing" : "Unclear",
        title: r.title,
        detail: r.question || r.description || "",
      });
    }
  }
  for (const ch of (p.changes || []).filter((c) => c.decision === "pending")) {
    pending_decisions.push({
      kind: "pending_reply",
      label: "Pending reply",
      title: ch.title,
      detail: ch.description || "",
    });
  }
  for (const s of syncStatus.unsynced_sections) {
    if (draftMode !== "generated") {
      pending_decisions.push({
        kind: "unsynced_draft",
        label: "Draft edit",
        title: s.title,
        detail: s.reason,
      });
    }
  }

  const deliverables = deriveActiveDeliverables(p);
  const full_proposal_text = sections
    .map((s) => (s.id === "title" ? s.text : `${s.title}\n${s.text}`))
    .join("\n\n");
  const notes_text = notes_sections.map((s) => `${s.title}\n${s.text}`).join("\n\n");

  return {
    project_id: p.id,
    rev: p.rev,
    brief_rev: p.brief_rev ?? p.rev,
    draft_mode: draftMode,
    include_notes: Boolean(includeNotes),
    title,
    draft: draftInfo.draft || (draftMode !== "generated" && !syncStatus.synchronized),
    draft_info: draftInfo,
    sync_status: syncStatus,
    instruction,
    sections,
    notes_sections,
    pending_decisions,
    deliverables,
    full_proposal_text,
    notes_text,
  };
}

export function buildBrief(p) {
  const lines = sectionsFor(p);
  const old = {};
  for (const s of p.brief || []) old[s.id] = s;
  p.brief = [];
  for (const [key, title] of TITLES) {
    const supporting = SUPPORT.has(key);
    const rawLines = (lines[key] || []).filter(Boolean);
    const uniqueLines = [];
    const seenNorm = new Set();
    for (const line of rawLines) {
      const norm = String(line).toLowerCase().replace(/\s+/g, " ").replace(/[.!?।]+$/g, "").trim();
      if (!norm || seenNorm.has(norm)) continue;
      if (
        !supporting &&
        key !== "instruction" &&
        key !== "title" &&
        uniqueLines.some((existing) => isPhraseAlreadyCovered(line, existing))
      ) {
        continue;
      }
      seenNorm.add(norm);
      uniqueLines.push(line);
    }
    const generated = uniqueLines.join(supporting ? "\n" : "\n\n");
    const item = old[key] ? { ...old[key] } : {};
    if (item.manual) {
      if (item.generated !== generated) {
        item.changed = true;
        if (!item.previous) item.previous = item.text;
      }
      item.generated = generated;
      item.supporting = supporting;
      item.draft_diverged = String(item.text || "").trim() !== String(generated || "").trim();
    } else if (generated) {
      Object.assign(item, {
        id: key,
        title,
        text: generated,
        generated,
        manual: false,
        changed: false,
        draft_diverged: false,
        supporting,
      });
      delete item.pending_fact_updates;
    } else {
      continue;
    }
    p.brief.push(item);
  }
  p.brief_version = BRIEF_VERSION;
  if (typeof p.rev === "number") p.brief_rev = p.rev;
}

const NEGATION_TOKENS = /\b(?:no|not|never|without|exclude[sd]?|excluding|do not|don't|avoid|prohibit(?:ed)?|nahi|mat)\b|नहीं|मत/gi;
const UNCERTAINTY_TOKENS = /\b(?:unclear|tbd|tba|pending|confirm|tentative|approx(?:imately)?|around|roughly|maybe|might|possibly|to be decided|if approved|subject to)\b|अस्पष्ट|तय नहीं|लगभग|शायद|पुष्टि/gi;
const MONTH_DATE_TOKENS = /\b(?:\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+\d{4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d+\s*(?:days?|weeks?|months?|years?))\b/gi;
const ROLE_TOKENS_RE = /\b(admins?|client|developer|vendor|designer|manager|staff|owner|patient|doctor|student|teacher|customer|user)s?\b/gi;

export function checkRewriteSafety(original, candidate, sectionId = "") {
  const orig = String(original || "").trim();
  const cand = String(candidate || "").trim();
  if (!cand) return { ok: false, reason: "Rewrite returned empty text; original kept." };
  const figures = (txt) => (String(txt || "").replace(/,/g, "").match(/[₹€£$]?\d+(?:\.\d+)?%?/g) || []).sort();
  if (JSON.stringify(figures(cand)) !== JSON.stringify(figures(orig))) {
    return { ok: false, reason: "Rewrite changed numbers, prices, or percentages; original kept." };
  }
  const normDates = (txt) => (String(txt || "").toLowerCase().match(MONTH_DATE_TOKENS) || []).map((d) => d.replace(/\s+/g, " ").trim()).sort();
  if (JSON.stringify(normDates(cand)) !== JSON.stringify(normDates(orig))) {
    return { ok: false, reason: "Rewrite changed or omitted a date or duration; original kept." };
  }
  const origNegs = (orig.match(NEGATION_TOKENS) || []).length;
  const candNegs = (cand.match(NEGATION_TOKENS) || []).length;
  if (origNegs > 0 && candNegs === 0) {
    return { ok: false, reason: "Rewrite dropped a negative condition or exclusion; original kept." };
  }
  if (sectionId === "excluded" && origNegs > 0 && candNegs < origNegs) {
    return { ok: false, reason: "Rewrite omitted an exclusion wording; original kept." };
  }
  const origUncert = (orig.match(UNCERTAINTY_TOKENS) || []).length;
  const candUncert = (cand.match(UNCERTAINTY_TOKENS) || []).length;
  if (origUncert > 0 && candUncert === 0) {
    return { ok: false, reason: "Rewrite removed uncertainty or a confirmation caveat; original kept." };
  }
  const origRoles = [...new Set((orig.toLowerCase().match(ROLE_TOKENS_RE) || []).map((r) => r.replace(/s$/, "")))].sort();
  const candRoles = [...new Set((cand.toLowerCase().match(ROLE_TOKENS_RE) || []).map((r) => r.replace(/s$/, "")))].sort();
  const droppedRole = origRoles.find((r) => !candRoles.includes(r));
  if (sectionId === "responsibilities" && droppedRole) {
    return { ok: false, reason: `Rewrite omitted responsibility role “${droppedRole}”; original kept.` };
  }
  if (!supported(cand, orig)) {
    return { ok: false, reason: "Rewrite introduced terms, currencies, or scope not in the original; original kept." };
  }
  if ((sectionId === "budget" || sectionId === "timeline") && !preservesTerms(cand, orig)) {
    return { ok: false, reason: "Rewrite changed a budget or timeline qualifier; original kept." };
  }
  return { ok: true, reason: "" };
}

const HINDI_MONTHS_CHECK = [
  [/जनवरी/g, "january"],
  [/फ़रवरी|फरवरी/g, "february"],
  [/मार्च/g, "march"],
  [/अप्रैल/g, "april"],
  [/मई/g, "may"],
  [/जून/g, "june"],
  [/जुलाई/g, "july"],
  [/अगस्त/g, "august"],
  [/सितंबर|सितम्बर/g, "september"],
  [/अक्टूबर/g, "october"],
  [/नवंबर|नवम्बर/g, "november"],
  [/दिसंबर|दिसम्बर/g, "december"],
];

function canonicalMonthDate(raw) {
  let s = normalizeFactText(raw).toLowerCase();
  for (const [re, eng] of HINDI_MONTHS_CHECK) s = s.replace(re, eng);
  s = s.replace(/,/g, " ").replace(/\s+/g, " ").trim();
  const months = {
    jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
    apr: "04", april: "04", may: "05", jun: "06", june: "06", jul: "07", july: "07",
    aug: "08", august: "08", sep: "09", sept: "09", september: "09",
    oct: "10", october: "10", nov: "11", november: "11", dec: "12", december: "12",
  };
  let m = /^(\d{1,2})\s+([a-z]+)(?:\s+(\d{4}))?$/.exec(s);
  if (m && months[m[2]]) {
    return `${m[3] || "xxxx"}-${months[m[2]]}-${String(m[1]).padStart(2, "0")}`;
  }
  m = /^([a-z]+)\s+(\d{1,2})(?:\s+(\d{4}))?$/.exec(s);
  if (m && months[m[1]]) {
    return `${m[3] || "xxxx"}-${months[m[1]]}-${String(m[2]).padStart(2, "0")}`;
  }
  return s;
}

function detectCurrencyCode(raw) {
  const s = normalizeFactText(raw).toLowerCase();
  if (/₹|\brs\.?\b|\binr\b|\brupees?\b/.test(s)) return "INR";
  if (/\$|\busd\b|\bdollars?\b/.test(s)) return "USD";
  if (/€|\beur\b|\beuros?\b/.test(s)) return "EUR";
  if (/£|\bgbp\b|\bpounds?\b/.test(s)) return "GBP";
  return "";
}

function evidenceLinks(req) {
  if (!req || !Array.isArray(req.evidence)) return [];
  return req.evidence.slice(0, 3).map((e) => ({
    source: e.source || "",
    quote: String(e.quote || "").slice(0, 180),
    label: req.title || "Source",
  }));
}

function extractExcludedPhrases(r) {
  const title = String(r.title || "").toLowerCase();
  const desc = String(r.description || "").toLowerCase();
  const combined = `${title} ${desc}`;
  const canonical = [
    { key: "online payment", re: /\b(?:online\s+payments?|prepaid|prepayment|pay\s+online|payment\s+gateway|razorpay|stripe|upi\s+checkout|card\s+payments?)\b|ऑनलाइन\s+पेमेंट|प्रीपेड/i },
    { key: "checkout", re: /\b(?:checkout|shopping\s+cart|online\s+cart)\b/i },
    { key: "online booking", re: /\b(?:online\s+bookings?|instant\s+booking|booking\s+portal)\b|ऑनलाइन\s+बुकिंग/i },
    { key: "online ordering", re: /\b(?:online\s+order(?:ing|s)?|food\s+order(?:ing)?|order\s+online)\b|ऑनलाइन\s+ऑर्डर/i },
    { key: "mobile app", re: /\b(?:mobile\s+apps?|ios\s+app|android\s+app|native\s+app)\b|मोबाइल\s+ऐप/i },
    { key: "sms alerts", re: /\b(?:sms\s+(?:alerts?|notifications?))\b/i },
  ];
  const hits = canonical.filter((c) => c.re.test(combined));
  if (hits.length) return hits;

  const stop = new Set(["exclude", "excluded", "without", "remove", "skip", "not", "no", "none", "only", "must", "should", "will", "the", "and", "for", "with", "from", "scope", "out", "of", "phase", "item", "feature", "support"]);
  const words = title
    .replace(/[^a-z0-9\s\u0900-\u097f]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stop.has(w));
  if (words.length >= 2) {
    const phrase = words.slice(0, 2).join(" ");
    return [{ key: phrase, re: new RegExp(`\\b${phrase.replace(/\s+/g, "\\s+")}\\b`, "i") }];
  }
  return [];
}

const AFFIRM_NEGATION_GUARD = /\b(?:no|not|never|without|exclude[sd]?|excluding|do not|don'?t|avoid|prohibit(?:ed)?|out of scope|removed|dropped|instead of|nahi|mat|bina)\b|नहीं|मत|बिना|छोड़कर/i;

function extractPageCounts(text) {
  const norm = normalizeFactText(text).toLowerCase();
  const out = [];
  const re = /\b(\d{1,3})\s*-?\s*(?:pages?|पेज)\b/gi;
  let m;
  while ((m = re.exec(norm)) !== null) {
    out.push({ raw: m[0].trim(), key: m[1] });
  }
  return out;
}

function extractPhaseLabels(text) {
  const norm = normalizeFactText(text).toLowerCase();
  const out = new Set();
  const re = /\b(?:phase|stage|sprint|part|milestone)\s*([0-9]+|one|two|three|four)\b/gi;
  const map = { one: "1", two: "2", three: "3", four: "4" };
  let m;
  while ((m = re.exec(norm)) !== null) {
    out.add(`phase ${map[m[1]] || m[1]}`);
  }
  return [...out];
}

function extractRoleTokens(text) {
  const norm = normalizeFactText(text).toLowerCase();
  const found = new Set();
  const re = /\b(admins?|staff|customers?|users?|students?|teachers?|doctors?|patients?|guests?|vendors?|managers?|receptionists?|parents?|families|owners?|editors?)\b/gi;
  let m;
  while ((m = re.exec(norm)) !== null) {
    found.add(m[1].replace(/ies$/, "y").replace(/s$/, ""));
  }
  return [...found];
}

export function checkBrief(p) {
  const a = p.analysis || { requirements: [], relationships: [] };
  const reqs = a.requirements || [];
  const deliverables = p.deliverables || [];
  const briefSections = p.brief || [];
  const briefMap = new Map(briefSections.map((s) => [s.id, s]));
  const reqMap = new Map(reqs.map((r) => [r.id, r]));
  const delivMap = new Map(deliverables.map((d) => [d.id, d]));
  const getScopePair = (objOrText) => {
    if (typeof objOrText === "string") {
      return { phase: extractPhaseKey(objOrText), role: extractRoleKey(objOrText) };
    }
    const combined = `${objOrText?.phase || ""} ${objOrText?.role || ""} ${objOrText?.description || ""} ${objOrText?.conditions || ""}`;
    return { phase: extractPhaseKey(combined), role: extractRoleKey(combined) };
  };
  const getScopeKey = (objOrText) => {
    const pair = getScopePair(objOrText);
    return pair.phase || pair.role || "general";
  };
  const scopeClearlyDiffers = (aScope, bScope) =>
    Boolean((aScope.phase && bScope.phase && aScope.phase !== bScope.phase) || (aScope.role && bScope.role && aScope.role !== bScope.role));
  const getDeliverableScopePair = (d) => {
    const own = getScopePair(`${d?.title || ""} ${d?.description || ""}`);
    if (own.phase || own.role) return own;
    const activeLinked = getSupportingReqIds(d)
      .map((id) => reqMap.get(id))
      .filter((r) => r && !["excluded", "rejected"].includes(r.status));
    const phases = [...new Set(activeLinked.map((r) => getScopePair(r).phase).filter(Boolean))];
    const roles = [...new Set(activeLinked.map((r) => getScopePair(r).role).filter(Boolean))];
    return {
      phase: phases.length === 1 ? phases[0] : "",
      role: roles.length === 1 ? roles[0] : "",
    };
  };
  const issues = [];
  const pushIssue = (iss) => {
    issues.push({
      affected_values: [],
      sources: [],
      proposed_correction: "",
      action_label: iss.target_section
        ? "Compare section"
        : iss.target_pane === "checklist"
          ? "Open checklist"
          : iss.target_tab === "clarify"
            ? "Open clarification"
            : "Review",
      ...iss,
    });
  };

  // 1. Unresolved conflicts
  for (const r of reqs.filter((x) => x.status === "conflicting")) {
    pushIssue({
      id: `conflict_${r.id}`,
      severity: "high",
      kind: "unresolved_conflict",
      title: `Unresolved conflict: ${r.title}`,
      detail: r.incompatibility || r.reason || "Two active requirements contradict each other. Resolve before finalizing the brief.",
      affected_values: [r.description].filter(Boolean),
      sources: evidenceLinks(r),
      proposed_correction: "Open Review, choose Keep A, Keep B, Separate phases/roles, Custom resolution, or Ask client.",
      target_tab: "review",
      target_filter: "conflicting",
      target_id: r.id,
      action_label: "Resolve conflict",
    });
  }

  // 2. Unsupported confirmations
  for (const r of reqs) {
    if (r.status !== "confirmed") continue;
    const unsupportedEdit = r.edit_support && r.edit_support.status === "unsupported";
    const missingProof = !(r.evidence || []).length && !r.manual_confirmed;
    if (unsupportedEdit || missingProof) {
      pushIssue({
        id: `unsup_${r.id}`,
        severity: "high",
        kind: "unsupported_confirmation",
        title: `Unsupported confirmation: ${r.title}`,
        detail: unsupportedEdit
          ? r.edit_support.reason
          : "Marked confirmed without linked source evidence or explicit manual confirmation.",
        affected_values: [r.description].filter(Boolean),
        sources: evidenceLinks(r),
        proposed_correction: "Link a verified client source, record an editor confirmation, or mark this requirement as Unclear/Inferred.",
        target_tab: "review",
        target_filter: "confirmed",
        target_id: r.id,
        action_label: "Review confirmation",
      });
    }
  }

  // 3. Missing critical information
  const criticalAreas = new Set(["objectives", "scope", "budget", "timeline", "deliverables", "responsibilities"]);
  for (const r of reqs.filter((x) => x.status === "missing" && criticalAreas.has(x.area))) {
    pushIssue({
      id: `miss_${r.id}`,
      severity: r.area === "objectives" || r.area === "scope" ? "high" : "medium",
      kind: "missing_critical",
      title: `Missing: ${r.title}`,
      detail: r.question || r.reason || "Client confirmation is still missing.",
      affected_values: [r.area],
      sources: evidenceLinks(r),
      proposed_correction: "Ask the client to confirm this item using the linked clarification question.",
      target_tab: "review",
      target_filter: "missing",
      target_id: r.id,
      action_label: "Review missing item",
    });
  }

  // 4. Incomplete acceptance criteria
  const accReqs = reqs.filter((r) => r.area === "acceptance" && ["missing", "unclear"].includes(r.status));
  if (accReqs.length) {
    pushIssue({
      id: "acc_incomplete",
      severity: "medium",
      kind: "incomplete_acceptance",
      title: "Incomplete acceptance criteria",
      detail: "Acceptance criteria or success measures are still missing or unclear.",
      affected_values: accReqs.map((r) => r.title),
      sources: accReqs.flatMap(evidenceLinks).slice(0, 3),
      proposed_correction: "Add measurable completion criteria or confirm with the client how success will be approved.",
      target_tab: "review",
      target_filter: accReqs.some((r) => r.status === "unclear") ? "unclear" : "missing",
      action_label: "Review acceptance",
    });
  }

  // 5. Pending decisions (unclear, assumptions, pending reply changes)
  const pendingReqs = reqs.filter((r) => r.status === "unclear" || r.status === "inferred");
  if (pendingReqs.length) {
    pushIssue({
      id: "pending_reqs",
      severity: "medium",
      kind: "pending_decision",
      title: `${pendingReqs.length} pending decision(s) or assumption(s)`,
      detail: pendingReqs.slice(0, 4).map((r) => r.title).join(", ") + (pendingReqs.length > 4 ? "…" : ""),
      affected_values: pendingReqs.slice(0, 4).map((r) => `${r.title} (${r.status})`),
      proposed_correction: "Answer the open clarification questions or confirm/reject the assumptions in Review.",
      target_tab: "clarify",
      action_label: "Open clarification",
    });
  }
  const pendingChanges = (p.changes || []).filter((c) => c.decision === "pending");
  if (pendingChanges.length) {
    pushIssue({
      id: "pending_changes",
      severity: "high",
      kind: "pending_decision",
      title: `${pendingChanges.length} unreviewed client reply proposal(s)`,
      detail: "Accept or reject pending proposals in Client clarification before finalizing.",
      affected_values: pendingChanges.slice(0, 4).map((c) => c.title),
      proposed_correction: "Review each pending proposal in Client clarification and choose Accept, Edit and accept, or Reject.",
      target_tab: "clarify",
      action_label: "Review proposals",
    });
  }

  // 5b. Manually closed questions whose linked requirement is still unresolved
  for (const q of p.questions || []) {
    if (q.status === "manually_closed" || q.closure_type === "manual_closed") {
      const linked = q.related ? reqs.find((r) => r.id === q.related) : null;
      if (linked && ["missing", "unclear", "conflicting", "inferred"].includes(linked.status)) {
        pushIssue({
          id: `manual_q_${q.id}`,
          severity: "medium",
          kind: "manual_closure_unresolved",
          title: `Question closed without evidence: ${linked.title}`,
          detail: "This question was manually closed, so the linked requirement remains unconfirmed and is not counted as verified.",
          affected_values: [q.manual_close_reason || "Manually closed", `Requirement status: ${linked.status}`],
          proposed_correction: "Reopen the question to collect client evidence, or explicitly update the requirement in Review.",
          target_tab: "clarify",
          target_question_id: q.id,
          action_label: "Open question",
        });
      }
    }
  }

  // 6. Stale or unsynchronized brief sections
  for (const s of briefSections) {
    if (s.changed) {
      pushIssue({
        id: `stale_${s.id}`,
        severity: "high",
        kind: "stale_section",
        title: `Out-of-sync section: ${s.title}`,
        detail: "This manual edit differs from the latest project details. Compare and choose Keep mine, Use updated version, or Merge.",
        affected_values: [
          `Manual: ${String(s.text || "").slice(0, 120)}`,
          `Generated: ${String(s.generated || "").slice(0, 120)}`,
        ],
        proposed_correction: "Open the section comparison and select one consistent version.",
        target_tab: "brief",
        target_section: s.id,
        action_label: "Compare section",
      });
    } else if (!s.supporting && s.id !== "title" && ((Array.isArray(s.pending_fact_updates) && s.pending_fact_updates.length) || s.draft_diverged)) {
      const factSummaries = (s.pending_fact_updates || []).map((u) => `${u.old_value || u.previous} → ${u.new_value || u.proposed}`);
      pushIssue({
        id: `unsynced_${s.id}`,
        severity: "high",
        kind: "unsynced_draft",
        title: `Draft edit not yet synchronized: ${s.title}`,
        detail: "This manual edit differs from the committed requirements or Final Project Instruction. Review Apply update, Keep original, or Merge.",
        affected_values: factSummaries.length
          ? factSummaries
          : [`Draft: ${String(s.text || "").slice(0, 120)}`],
        proposed_correction: "Open reconciliation for this section and choose Apply update, Keep original, or Merge.",
        target_tab: "brief",
        target_section: s.id,
        action_label: "Reconcile section",
      });
    }
  }

  // 7. Cross-surface consistency: Money & Currency (equivalent scopes only!)
  const budgetEntries = [];
  const collectBudget = (text, surface, meta = {}) => {
    for (const seg of splitSegments(text)) {
      const cleanedSeg = String(seg || "")
        .replace(/\b(?:instead of|rather than|down from|up from)\s+(?:the\s+(?:old|previous|earlier|initial|original)\s+)?(?:budget\s+(?:of\s+)?)?(?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?\b/gi, "")
        .replace(/\b(?:from)\s+(?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?\s+(?:to)\s+((?:[₹$£€]|inr|rs\.?|usd|eur|gbp)?\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|lacs|crore|crores|cr|thousand|million|m))?)/gi, "$1")
        .replace(/\b(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{4}\b/gi, "");
      const periodKey = /\b(per month|monthly|\/mo)\b/i.test(cleanedSeg)
        ? "monthly"
        : /\b(per year|annual(?:ly)?|yearly|\/yr)\b/i.test(cleanedSeg)
          ? "yearly"
          : /\b(per week|weekly)\b/i.test(cleanedSeg)
            ? "weekly"
            : /\b(one[- ]time|upfront)\b/i.test(cleanedSeg)
              ? "one-time"
              : "";
      const wpM = /\b(?:for\s+(?:the\s+)?)?(ui\/ux|design|ux|ui|development|dev|build|backend|frontend|testing|qa|marketing|seo|content|copywriting|hosting|maintenance|support|retainer|branding|logo)\b(?:\s+(?:fee|fees|cost|costs|budget|package|charge|charges|retainer|price|pricing|is|:|₹|rs\.?|inr|\$|€|£))?/i.exec(cleanedSeg);
      let wpKey = "";
      if (wpM) {
        const tok = wpM[1].toLowerCase().trim();
        if (/^(?:ui\/ux|ui|ux|design)$/.test(tok)) wpKey = "design";
        else if (/^(?:dev|development|build)$/.test(tok)) wpKey = "development";
        else if (/^(?:qa|testing)$/.test(tok)) wpKey = "testing";
        else if (/^(?:content|copywriting)$/.test(tok)) wpKey = "content";
        else if (/^(?:branding|logo)$/.test(tok)) wpKey = "branding";
        else if (tok === "retainer") wpKey = "support";
        else wpKey = tok;
      }
      const baseScope = extractPhaseKey(cleanedSeg) || extractRoleKey(cleanedSeg) || "general";
      const scope = [baseScope, periodKey, wpKey].filter(Boolean).join("::");
      for (const vm of extractValueMatches(cleanedSeg, "budget")) {
        const currency = detectCurrencyCode(vm.raw);
        const numericVal = Number(vm.key);
        if (!currency && numericVal < 1000) continue; // ignore small bare integers
        if (!currency && /^(?:19|20)\d{2}$/.test(String(vm.key))) continue; // NEVER treat bare years as budgets
        budgetEntries.push({
          scope,
          amountKey: vm.key,
          raw: vm.raw,
          currency,
          surface,
          seg,
          ...meta,
        });
      }
    }
  };
  for (const r of reqs) {
    if (r.area === "budget" && !["rejected", "excluded", "superseded", "resolved"].includes(r.status)) {
      collectBudget(r.description, `Requirement: ${r.title}`, { req: r });
    }
  }
  const budgetSec = briefMap.get("budget");
  if (budgetSec?.text) collectBudget(budgetSec.text, "Final Brief · Budget", { section_id: "budget" });
  const instrSec = briefMap.get("instruction");
  if (instrSec?.text) {
    for (const seg of splitSegments(instrSec.text)) {
      if (/₹|rs\.?|inr|\$|usd|€|eur|£|gbp|budget|cost|price|phase/i.test(seg)) {
        collectBudget(seg, "Final Project Instruction", { section_id: "instruction" });
      }
    }
  }

  // Group budget entries by scope (so Phase 1 and Phase 2 may legitimately differ!)
  const budgetByScope = new Map();
  for (const entry of budgetEntries) {
    if (!budgetByScope.has(entry.scope)) budgetByScope.set(entry.scope, []);
    budgetByScope.get(entry.scope).push(entry);
  }
  for (const [scope, list] of budgetByScope.entries()) {
    const distinctAmounts = [...new Set(list.map((e) => e.amountKey))];
    if (distinctAmounts.length > 1) {
      // Only flag cross-surface disagreement OR same-scope conflict across surfaces
      const surfaces = [...new Set(list.map((e) => e.surface))];
      const hasConflictAcrossSurfaces = surfaces.length > 1 || distinctAmounts.length > 1;
      // Avoid duplicate if same scope is already explicitly an open conflicting requirement
      const alreadyConflict = reqs.some((r) => r.area === "budget" && r.status === "conflicting" && getScopeKey(r) === scope);
      if (hasConflictAcrossSurfaces && !alreadyConflict) {
        const displayVals = [];
        const seenVal = new Set();
        for (const e of list) {
          const k = `${e.surface}:${e.raw}`;
          if (!seenVal.has(k)) {
            seenVal.add(k);
            displayVals.push(`${e.surface}: ${e.raw}`);
          }
        }
        const scopeLabel = scope === "general" ? "project budget" : scope.replace(/^p/, "P");
        pushIssue({
          id: `money_mismatch_${scope.replace(/\s+/g, "_")}`,
          severity: "high",
          kind: "money_mismatch",
          title: `Budget mismatch for ${scopeLabel}`,
          detail: `Found conflicting amounts for the same scope (${scopeLabel}) across the brief, instructions, or active requirements.`,
          affected_values: displayVals.slice(0, 6),
          sources: list.flatMap((e) => (e.req ? evidenceLinks(e.req) : [])).slice(0, 3),
          proposed_correction: `Confirm the single approved amount for ${scopeLabel} and synchronize the Budget section, Final Project Instruction, and requirement.`,
          target_tab: "brief",
          target_section: "budget",
          action_label: "Fix budget",
        });
      }
    }
  }

  // Currency symbol inconsistency across active budget entries
  const currencyCodes = [...new Set(budgetEntries.map((e) => e.currency).filter(Boolean))];
  const allowsDualCurrency = /\b(?:equivalent|approx|conversion|exchange|or usd|or inr|either)\b/i.test(
    `${budgetSec?.text || ""} ${instrSec?.text || ""}`,
  );
  if (currencyCodes.length > 1 && !allowsDualCurrency) {
    pushIssue({
      id: "currency_mismatch",
      severity: "high",
      kind: "currency_mismatch",
      title: `Mixed currencies detected (${currencyCodes.join(" vs ")})`,
      detail: "Different currencies appear in the budget or instructions without an explicit conversion note.",
      affected_values: budgetEntries.filter((e) => e.currency).slice(0, 6).map((e) => `${e.surface}: ${e.raw} (${e.currency})`),
      proposed_correction: "Standardize all amounts on one currency or note the conversion basis explicitly.",
      target_tab: "brief",
      target_section: "budget",
      action_label: "Review currencies",
    });
  }

  // 8. Cross-surface consistency: Deadlines / Dates (equivalent scopes only!)
  const dateEntries = [];
  const collectDates = (text, surface, meta = {}) => {
    for (const seg of splitSegments(text)) {
      const milestoneKey = /\b(?:design approval|design review|approval|sign[- ]?off|mockup|wireframe|prototype)\b/i.test(seg)
        ? "milestone_design"
        : /\b(?:kickoff|start date|discovery|planning)\b/i.test(seg)
          ? "milestone_start"
          : /\b(?:testing|qa|uat|staging|beta)\b/i.test(seg)
            ? "milestone_qa"
            : /\b(?:handover|handoff|content freeze)\b/i.test(seg)
              ? "milestone_handover"
              : /\b(?:production launch|go[- ]live|final launch|public launch|launch)\b/i.test(seg)
                ? "launch"
                : "";
      const baseScope = extractPhaseKey(seg) || extractRoleKey(seg) || "general";
      const scope = milestoneKey ? `${baseScope}::${milestoneKey}` : baseScope;
      for (const vm of extractValueMatches(seg, "timeline")) {
        dateEntries.push({
          scope,
          key: canonicalMonthDate(vm.raw),
          raw: vm.raw,
          surface,
          ...meta,
        });
      }
    }
  };
  for (const r of reqs) {
    if (r.area === "timeline" && !["rejected", "excluded", "superseded", "resolved"].includes(r.status)) {
      collectDates(r.description, `Requirement: ${r.title}`, { req: r });
    }
  }
  const timeSec = briefMap.get("timeline");
  if (timeSec?.text) collectDates(timeSec.text, "Final Brief · Timeline", { section_id: "timeline" });
  if (instrSec?.text) collectDates(instrSec.text, "Final Project Instruction", { section_id: "instruction" });

  const datesByScope = new Map();
  for (const entry of dateEntries) {
    if (!datesByScope.has(entry.scope)) datesByScope.set(entry.scope, []);
    datesByScope.get(entry.scope).push(entry);
  }
  for (const [scope, list] of datesByScope.entries()) {
    const distinctKeys = [...new Set(list.map((e) => e.key))];
    if (distinctKeys.length > 1) {
      const alreadyConflict = reqs.some((r) => r.area === "timeline" && r.status === "conflicting" && getScopeKey(r) === scope);
      if (!alreadyConflict) {
        const displayVals = [...new Set(list.map((e) => `${e.surface}: ${e.raw}`))];
        const scopeLabel = scope === "general" ? "project timeline" : scope.replace(/^p/, "P");
        pushIssue({
          id: `date_mismatch_${scope.replace(/\s+/g, "_")}`,
          severity: "high",
          kind: "timeline_mismatch",
          title: `Timeline mismatch for ${scopeLabel}`,
          detail: `Found different dates or durations for the same scope (${scopeLabel}) across requirements, Timeline, or Final Project Instruction.`,
          affected_values: displayVals.slice(0, 6),
          sources: list.flatMap((e) => (e.req ? evidenceLinks(e.req) : [])).slice(0, 3),
          proposed_correction: `Confirm the single target date for ${scopeLabel} and update the mismatched section.`,
          target_tab: "brief",
          target_section: "timeline",
          action_label: "Fix timeline",
        });
      }
    }
  }

  // 9. Cross-surface consistency: Page counts
  const pageEntries = [];
  const collectPages = (text, surface, meta = {}) => {
    for (const seg of splitSegments(text)) {
      const scope = extractPhaseKey(seg) || "general";
      for (const pm of extractPageCounts(seg)) {
        pageEntries.push({ scope, key: pm.key, raw: pm.raw, surface, ...meta });
      }
    }
  };
  for (const r of reqs) {
    if (!["rejected", "excluded", "conflicting", "superseded", "resolved"].includes(r.status)) {
      collectPages(r.description, `Requirement: ${r.title}`, { req: r });
    }
  }
  for (const secId of ["scope", "overview", "features", "instruction"]) {
    const s = briefMap.get(secId);
    if (s?.text) collectPages(s.text, `Final Brief · ${s.title}`, { section_id: secId });
  }
  const pagesByScope = new Map();
  for (const e of pageEntries) {
    if (!pagesByScope.has(e.scope)) pagesByScope.set(e.scope, []);
    pagesByScope.get(e.scope).push(e);
  }
  for (const [scope, list] of pagesByScope.entries()) {
    const distinctPages = [...new Set(list.map((e) => e.key))];
    if (distinctPages.length > 1) {
      const scopeLabel = scope === "general" ? "site/document" : scope.replace(/^p/, "P");
      pushIssue({
        id: `page_mismatch_${scope.replace(/\s+/g, "_")}`,
        severity: "medium",
        kind: "page_count_mismatch",
        title: `Page count mismatch (${distinctPages.join(" vs ")} pages)`,
        detail: `Different page counts are listed for ${scopeLabel} across the requirements, brief sections, or instructions.`,
        affected_values: [...new Set(list.map((e) => `${e.surface}: ${e.raw}`))].slice(0, 6),
        sources: list.flatMap((e) => (e.req ? evidenceLinks(e.req) : [])).slice(0, 3),
        proposed_correction: "Agree on one page count and align the scope, features, and instruction wording.",
        target_tab: "brief",
        target_section: list.find((e) => e.section_id)?.section_id || "scope",
        action_label: "Compare scope",
      });
    }
  }

  // 10. Phase labels & Roles consistency between active requirements and manual instruction
  if (instrSec?.manual && instrSec.text) {
    const instrPhases = new Set(extractPhaseLabels(instrSec.text));
    const reqPhases = new Set();
    for (const r of reqs.filter((x) => x.status === "confirmed")) {
      for (const ph of extractPhaseLabels(r.description)) reqPhases.add(ph);
    }
    const missingPhases = [...reqPhases].filter((ph) => !instrPhases.has(ph));
    if (missingPhases.length && instrPhases.size > 0) {
      pushIssue({
        id: "phase_label_mismatch",
        severity: "medium",
        kind: "phase_mismatch",
        title: `Phase label missing from instruction: ${missingPhases.join(", ")}`,
        detail: "The manually edited Final Project Instruction references phases, but omits phase labels present in confirmed requirements.",
        affected_values: [
          `Confirmed phases: ${[...reqPhases].join(", ")}`,
          `Instruction phases: ${[...instrPhases].join(", ")}`,
        ],
        proposed_correction: "Compare the instruction with the latest generated wording to keep phase labels aligned.",
        target_tab: "brief",
        target_section: "instruction",
        action_label: "Compare instruction",
      });
    }

    const instrRoles = new Set(extractRoleTokens(instrSec.text));
    const respReqs = reqs.filter((x) => x.area === "responsibilities" && x.status === "confirmed");
    const reqRoles = new Set();
    for (const r of respReqs) {
      for (const role of extractRoleTokens(r.description)) reqRoles.add(role);
    }
    const missingRoles = [...reqRoles].filter((role) => !instrRoles.has(role));
    if (missingRoles.length && instrRoles.size > 0) {
      pushIssue({
        id: "role_mismatch",
        severity: "medium",
        kind: "role_mismatch",
        title: `Role/responsibility missing from instruction: ${missingRoles.join(", ")}`,
        detail: "Confirmed responsibilities mention roles that are absent from the manually edited Final Project Instruction.",
        affected_values: [
          `Confirmed roles: ${[...reqRoles].join(", ")}`,
          `Instruction roles: ${[...instrRoles].join(", ")}`,
        ],
        sources: respReqs.flatMap(evidenceLinks).slice(0, 3),
        proposed_correction: "Update the Final Project Instruction or Responsibilities section so roles match.",
        target_tab: "brief",
        target_section: "responsibilities",
        action_label: "Review roles",
      });
    }
  }

  // 11. Excluded scope leakage across instruction, brief sections, active requirements, and deliverables
  // Phase- and role-aware so "no online payment in phase 1" never falsely flags "online payment in phase 2".
  const excludedReqs = reqs.filter((r) => r.status === "excluded");

  for (const ex of excludedReqs) {
    const phrases = extractExcludedPhrases(ex);
    if (!phrases.length) continue;
    const exScope = getScopePair(ex);
    const leaks = [];
    for (const secId of ["instruction", "features", "scope", "overview", "acceptance"]) {
      const s = briefMap.get(secId);
      if (!s?.text) continue;
      for (const seg of splitSegments(s.text)) {
        if (AFFIRM_NEGATION_GUARD.test(seg)) continue;
        const segScope = getScopePair(seg);
        if (scopeClearlyDiffers(exScope, segScope)) continue;
        // If exclusion is scoped to a specific phase/role and the segment is unscoped, skip only if another confirmed req exists in a different phase/role with same phrase
        const hit = phrases.find((ph) => ph.re.test(seg));
        if (!hit) continue;
        if ((exScope.phase || exScope.role) && !segScope.phase && !segScope.role) {
          const hasOtherScopedMatch = reqs.some(
            (r) =>
              r.status === "confirmed" &&
              scopeClearlyDiffers(exScope, getScopePair(r)) &&
              hit.re.test(`${r.title || ""} ${r.description || ""}`),
          );
          if (hasOtherScopedMatch) continue;
        }
        leaks.push({ surface: `Final Brief · ${s.title}`, phrase: hit.key, excerpt: seg.slice(0, 140), section_id: secId });
        break;
      }
    }
    for (const d of deliverables) {
      if (d.status === "rejected" || d.superseded) continue;
      const dText = `${d.title || ""}. ${d.description || ""}`;
      if (AFFIRM_NEGATION_GUARD.test(dText)) continue;
      const dScope = getDeliverableScopePair(d);
      if (scopeClearlyDiffers(exScope, dScope)) continue;
      const hit = phrases.find((ph) => ph.re.test(dText));
      if (!hit) continue;
      if ((exScope.phase || exScope.role) && !dScope.phase && !dScope.role) {
        const hasOtherScopedMatch = reqs.some(
          (r) =>
            r.status === "confirmed" &&
            scopeClearlyDiffers(exScope, getScopePair(r)) &&
            hit.re.test(`${r.title || ""} ${r.description || ""}`),
        );
        if (hasOtherScopedMatch) continue;
      }
      leaks.push({ surface: `Deliverable: ${d.title}`, phrase: hit.key, excerpt: d.title, deliv_id: d.id });
    }
    if (leaks.length) {
      const firstSec = leaks.find((l) => l.section_id)?.section_id;
      const firstDeliv = leaks.find((l) => l.deliv_id)?.deliv_id;
      pushIssue({
        id: `excl_leak_${ex.id}`,
        severity: "high",
        kind: "excluded_scope_leak",
        title: `Excluded feature still active: ${ex.title}`,
        detail: `“${ex.title}” is excluded, but active wording still commands or includes it.`,
        affected_values: leaks.slice(0, 4).map((l) => `${l.surface}: "${l.excerpt}"`),
        sources: evidenceLinks(ex),
        proposed_correction: "Remove the active command from the brief/instruction or mark the linked deliverable as superseded/rejected.",
        target_tab: "brief",
        ...(firstSec ? { target_section: firstSec, action_label: "Fix excluded scope" } : { target_pane: "checklist", target_id: firstDeliv, action_label: "Open checklist" }),
      });
    }
  }

  // 12. Dependency contradictions (active req or deliverable depends on excluded/rejected prerequisite in same phase/role)
  const depContraDelivIds = new Set();
  for (const edge of a.relationships || []) {
    const src = reqMap.get(edge.source);
    if (!src || !["excluded", "rejected"].includes(src.status)) continue;
    const srcScope = getScopePair(src);
    const tgtReq = reqMap.get(edge.target);
    const tgtDeliv = delivMap.get(edge.target);
    if (tgtReq && !["excluded", "rejected"].includes(tgtReq.status)) {
      if (scopeClearlyDiffers(srcScope, getScopePair(tgtReq))) continue;
      pushIssue({
        id: `dep_contra_${edge.source}_${edge.target}`,
        severity: "high",
        kind: "dependency_contradiction",
        title: `Dependency contradiction: ${tgtReq.title}`,
        detail: `Active requirement “${tgtReq.title}” depends on “${src.title}”, which is ${src.status}.`,
        affected_values: [`${src.title} (${src.status})`, `→ ${tgtReq.title} (${tgtReq.status})`],
        sources: [...evidenceLinks(src), ...evidenceLinks(tgtReq)].slice(0, 3),
        proposed_correction: "Decouple this dependency, clarify an alternative approach, or exclude the dependent requirement.",
        target_tab: "review",
        target_filter: tgtReq.status === "conflicting" ? "conflicting" : tgtReq.status,
        target_id: tgtReq.id,
        action_label: "Review dependency",
      });
    } else if (tgtDeliv && tgtDeliv.status !== "rejected" && !tgtDeliv.superseded) {
      if (scopeClearlyDiffers(srcScope, getDeliverableScopePair(tgtDeliv))) continue;
      depContraDelivIds.add(tgtDeliv.id);
      pushIssue({
        id: `dep_contra_d_${edge.source}_${edge.target}`,
        severity: "high",
        kind: "dependency_contradiction",
        title: `Deliverable depends on ${src.status} item: ${tgtDeliv.title}`,
        detail: `Checklist item “${tgtDeliv.title}” links to “${src.title}” (${src.status}).`,
        affected_values: [`${src.title} (${src.status})`, `→ ${tgtDeliv.title}`],
        sources: evidenceLinks(src),
        proposed_correction: "Mark this deliverable as superseded/removed or confirm whether it still applies without that prerequisite.",
        target_tab: "brief",
        target_pane: "checklist",
        target_id: tgtDeliv.id,
        action_label: "Open checklist",
      });
    }
  }

  // 13. Output revision mismatch
  const projectRev = typeof p.rev === "number" ? p.rev : null;
  const briefRev = typeof p.brief_rev === "number" ? p.brief_rev : null;
  const analysisRev = typeof a.effective_rev === "number" ? a.effective_rev : null;
  if (projectRev !== null && ((briefRev !== null && briefRev !== projectRev) || (analysisRev !== null && analysisRev !== projectRev))) {
    pushIssue({
      id: "stale_output_rev",
      severity: "medium",
      kind: "stale_revision",
      title: "Output revision is behind approved project revision",
      detail: "The generated brief or analysis reflects an older revision than the current approved project state.",
      affected_values: [
        `Project rev: v${projectRev}`,
        ...(briefRev !== null ? [`Brief rev: v${briefRev}`] : []),
        ...(analysisRev !== null ? [`Analysis rev: v${analysisRev}`] : []),
      ],
      proposed_correction: "Rebuild or synchronize the brief before exporting the final document.",
      target_tab: "brief",
      target_section: "instruction",
      action_label: "Sync revision",
    });
  }

  // 14. Inconsistent, blocked, needs-review, or duplicate deliverables
  // Skip superseded historical system items so old resolved scope stops raising noisy warnings.
  const seenDeliv = new Set();
  for (const d of deliverables) {
    if (d.status === "rejected") continue;
    if (d.superseded && !d.manual) continue;
    if (d.needs_review) {
      pushIssue({
        id: `rev_d_${d.id}`,
        severity: d.status === "blocked" ? "high" : "medium",
        kind: "deliverable_review",
        title: `Review deliverable: ${d.title}`,
        detail: d.review_reason || d.superseded_reason || "Supporting requirements changed; confirm whether this deliverable remains in scope.",
        affected_values: [d.title, `Status: ${d.scope_status || d.status}`],
        proposed_correction: "Open the checklist and confirm, edit, or remove this deliverable.",
        target_tab: "brief",
        target_pane: "checklist",
        target_id: d.id,
        action_label: "Open checklist",
      });
    } else if (d.status === "blocked" && !d.superseded) {
      pushIssue({
        id: `blk_d_${d.id}`,
        severity: "high",
        kind: "blocked_deliverable",
        title: `Blocked deliverable: ${d.title}`,
        detail: d.review_reason || "Linked requirement has an active conflict.",
        affected_values: [d.title, "Blocked by conflict"],
        proposed_correction: "Resolve the blocking conflict in Review before committing to this deliverable.",
        target_tab: "brief",
        target_pane: "checklist",
        target_id: d.id,
        action_label: "Open checklist",
      });
    }
    if (d.superseded) continue;
    const key = String(d.title || "").trim().toLowerCase();
    if (seenDeliv.has(key)) {
      pushIssue({
        id: `dup_d_${d.id}`,
        severity: "low",
        kind: "inconsistent_deliverable",
        title: `Duplicate deliverable: ${d.title}`,
        detail: "Remove or merge duplicate checklist items.",
        affected_values: [d.title],
        proposed_correction: "Remove the duplicate item from the deliverables checklist.",
        target_tab: "brief",
        target_pane: "checklist",
        target_id: d.id,
        action_label: "Open checklist",
      });
    }
    seenDeliv.add(key);
    if (d.needs_review || d.status === "blocked" || depContraDelivIds.has(d.id)) continue;
    const suppIds = getSupportingReqIds(d);
    if (suppIds.length) {
      const linkedList = suppIds.map((id) => reqMap.get(id)).filter(Boolean);
      const allDead = !linkedList.length || linkedList.every((r) => r.status === "rejected" || r.status === "excluded");
      if (allDead) {
        const firstDead = linkedList[0];
        pushIssue({
          id: `stale_d_${d.id}`,
          severity: "medium",
          kind: "inconsistent_deliverable",
          title: `Check deliverable: ${d.title}`,
          detail: !firstDead
            ? "Linked requirement no longer exists."
            : `Linked requirement “${firstDead.title}” is ${firstDead.status}.`,
          affected_values: [d.title, firstDead ? `${firstDead.title} (${firstDead.status})` : "Missing link"],
          proposed_correction: "Relink this deliverable to an active requirement or remove it from active scope.",
          target_tab: "brief",
          target_pane: "checklist",
          target_id: d.id,
          action_label: "Open checklist",
        });
      }
    }
  }

  // 15. Independent quality check: unresolved / deferred field appearing as an agreed fact
  const DEFERRAL_CHECK_RE =
    /\b(?:will\s+confirm\s+.*later|confirm\s+(?:it\s+|this\s+|the\s+[\w-]+\s+)?later|decide\s+later|to\s+be\s+(?:decided|confirmed)|tbd|tba|not\s+(?:yet\s+)?final(?:ized|ised)?|abhi\s+(?:[\w-]+\s+){0,3}(?:final|confirm|tay)\s+(?:nahi|nhi)|baad\s+mei?n?\s+(?:bata|confirm|denge))\b|(?:अभी\s*(?:[\u0900-\u097F]+\s*){0,3}(?:तय|फाइनल|कन्फर्म)\s*नहीं|बाद\s*में\s*(?:बता|कन्फर्म|देंगे))/i;
  for (const r of reqs) {
    if (r.status !== "confirmed") continue;
    const desc = String(r.description || "");
    if (DEFERRAL_CHECK_RE.test(desc)) {
      pushIssue({
        id: `unresolved_fact_${r.id}`,
        severity: "high",
        kind: "unresolved_as_fact",
        title: `Unresolved deferral marked as confirmed: ${r.title}`,
        detail: "This requirement still contains a deferral or undecided wording, so it should remain pending until a concrete value is supplied.",
        affected_values: [desc.slice(0, 140)],
        sources: evidenceLinks(r),
        proposed_correction: "Mark this item as unclear/pending and keep the clarification question open until the actual value is provided.",
        target_tab: "review",
        target_filter: "confirmed",
        target_id: r.id,
        action_label: "Correct status",
      });
    } else if (/whatsapp/i.test(r.title || "") && /\bnumber\b/i.test(r.title || "")) {
      const hasPhone = /(?:\+?\d[\d\s\-()]{6,18}\d)/.test(desc.replace(/(?:₹|rs\.?|inr|\$)\s*[\d,]+/gi, " "));
      if (!hasPhone) {
        pushIssue({
          id: `unresolved_wa_${r.id}`,
          severity: "high",
          kind: "unresolved_as_fact",
          title: `Missing WhatsApp number marked as confirmed: ${r.title}`,
          detail: "No usable destination phone number was found in this confirmed WhatsApp detail.",
          affected_values: [desc.slice(0, 140)],
          sources: evidenceLinks(r),
          proposed_correction: "Supply a usable WhatsApp phone number or reopen this item as pending.",
          target_tab: "clarify",
          action_label: "Reopen question",
        });
      }
    }
  }

  const highCount = issues.filter((i) => i.severity === "high").length;
  const draft = issues.length > 0;
  const summary = !draft
    ? "No issues detected. The brief, instructions, and deliverables are consistent and ready to export."
    : `${issues.length} issue(s) found (${highCount} high priority). You can still export this brief as a clearly marked Draft.`;

  return {
    draft,
    ready: !draft,
    checked_at: new Date().toISOString(),
    checked_rev: p.rev ?? 0,
    issue_count: issues.length,
    high_count: highCount,
    summary,
    issues,
  };
}
