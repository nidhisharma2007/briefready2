const steps = ["request", "review", "relationships", "clarify", "brief"];
const labels = {
  confirmed: "Confirmed",
  unclear: "Unclear",
  missing: "Missing",
  inferred: "Assumptions",
  excluded: "Exclusions",
  conflicting: "Conflicts",
  rejected: "Rejected",
};
const symbols = {
  confirmed: "circle-check",
  unclear: "circle-help",
  missing: "circle-alert",
  inferred: "lightbulb",
  excluded: "circle-minus",
  conflicting: "triangle-alert",
  rejected: "ban",
};
const when = (t) =>
  new Date(t).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const button = (
  act,
  label,
  ico = "",
  id = "",
  cl = "action tiny",
  title = "",
) =>
  `<button type="button" class="${cl}" data-act="${act}" data-id="${esc(id)}" ${title ? 'title="' + esc(title) + '" aria-label="' + esc(title) + '"' : ""}>${ico ? icon(ico) : ""}${esc(label)}</button>`;
const tool = (act, ico, title, id = "") =>
  button(act, "", ico, id, "tool", title);
const badge = (status, text) =>
  `<span class="badge-label ${status}">${icon(symbols[status] || "circle")}${esc(text || labels[status] || status)}</span>`;
const heading = (title, desc, actions = "") =>
  `<div class="viewhead"><div><h1>${esc(title)}</h1><p>${esc(desc)}</p></div><div class="actions">${actions}</div></div>`;
const item = (list, id) => list.find((v) => v.id === id);
const sourceName = (s) =>
  s.original_name || s.filename || s.kind + " " + (p.sources.indexOf(s) + 1);
const verifLabels = {
  exact: "Exact quote",
  contextual: "Contextual match",
  partial: "Partial / ambiguous",
  insufficient: "Insufficient evidence",
  manual_confirmed: "Manual confirmation",
};
const sourceButtons = (refs, reqId = "") =>
  (refs || [])
    .map((e) => {
      if (!e) return "";
      const s = item(p.sources, e.source);
      if (!s) return "";
      const index = allEvidence.push({ ...e, _reqId: reqId }) - 1;
      const loc = [
        e.page ? "Page " + e.page : "",
        e.paragraph ? "Para " + e.paragraph : "",
        e.line ? "Line " + e.line : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const vTag = e.ambiguous
        ? " · Ambiguous match"
        : e.verification && e.verification !== "exact"
          ? " · " + (verifLabels[e.verification] || e.verification)
          : "";
      const candCount = e.ambiguous && e.candidates?.length ? ` · ${e.candidates.length} matches` : "";
      return `<button class="proof" data-act="source" data-id="${index}"><span>${icon("quote")} ${esc(sourceName(s))}${loc ? " · " + loc : ""}${esc(vTag)}${esc(candCount)}${s.removed ? " · Archived" : ""} ${icon("arrow-up-right")}</span>${e.visual ? "Visual interpretation" : esc(e.quote)}</button>`;
    })
    .join("");
const isDeliverableActive = (d) => {
  if (!d || d.status === "rejected" || d.superseded) return false;
  if (d.manual && d.needs_review) return true;
  const ids = Array.isArray(d.related_reqs) && d.related_reqs.length ? d.related_reqs : d.related ? [d.related] : [];
  if (ids.length && p?.analysis?.requirements) {
    const dead = ids.some((rid) => {
      const linked = item(p.analysis.requirements, rid);
      return !linked || linked.status === "excluded" || linked.status === "rejected";
    });
    if (dead) return false;
  }
  return true;
};
const nodes = () => [
  ...p.analysis.requirements.filter((r) => r.status !== "rejected"),
  ...(p.deliverables || []).filter(isDeliverableActive),
];
function renderInsights() {
  let a = p.analysis;
  const rd = a?.readiness;
  const score = rd ? rd.score : a?.score ?? 0;
  const capHtml = rd?.cap_reason
    ? `<p class="readiness-cap"><small class="conflicting"><b>${rd.capped ? `Capped at ${rd.cap_limit}%` : "Blocked"}</b> — ${esc(rd.cap_reason)}</small></p>`
    : "";
  const nextHtml = rd?.next_action
    ? `<div class="readiness-next"><small>Next best step</small>${button(
        "readiness-jump",
        rd.next_action.label,
        "arrow-right",
        JSON.stringify({
          tab: rd.next_action.tab,
          filter: rd.next_action.filter || "",
          req_id: rd.next_action.req_id || "",
          question_id: rd.next_action.question_id || "",
        }),
        "linkish",
        rd.next_action.reason || rd.next_action.label,
      )}</div>`
    : "";
  const deductionsHtml = rd?.deductions?.length
    ? `<div class="mb-2">${rd.deductions
        .map(
          (d) =>
            `<div class="bar area">${button(
              "readiness-jump",
              d.label,
              d.action_tab === "clarify" ? "messages-square" : "arrow-right",
              JSON.stringify({
                tab: d.action_tab || "review",
                filter: d.action_filter || "",
                req_id: d.req_id || "",
                question_id: d.question_id || "",
              }),
              "linkish",
              d.reason,
            )} <span class="${d.points === 0 ? "proposed" : d.action_filter === "conflicting" ? "conflicting" : d.action_filter || "unclear"}">${d.points === 0 ? "review" : `${d.points} pts`}</span></div>`,
        )
        .join("")}</div>`
    : "";
  const blockersHtml = rd?.blockers?.length
    ? `<div class="mb-2"><small><b>Unresolved blockers</b></small>${rd.blockers
        .map(
          (b) =>
            `<div class="bar area">${button(
              "readiness-jump",
              b.title,
              "triangle-alert",
              JSON.stringify({
                tab: b.action_tab || "review",
                filter: b.action_filter || "conflicting",
                req_id: b.req_id || "",
                question_id: b.question_id || "",
              }),
              "linkish",
              b.reason,
            )}</div>`,
        )
        .join("")}</div>`
    : "";
  const areaRowsHtml = Array.isArray(rd?.area_details) && rd.area_details.length
    ? rd.area_details
        .map((ad) => {
          const targetPayload = JSON.stringify({
            tab: ad.question_id && ad.status !== "defined" ? "clarify" : "review",
            filter: ad.status === "defined" ? "confirmed" : ad.status,
            req_id: ad.req_id || "",
            question_id: ad.question_id || "",
          });
          const areaLabel = ad.note && ad.status !== "defined" ? `${ad.area} — ${ad.note}` : ad.area;
          return `<div class="bar area">${button("readiness-jump", ad.area, "", targetPayload, "linkish area-link", areaLabel)} <span class="${ad.status === "defined" ? "confirmed" : ad.status}">${esc(ad.status)}</span></div>`;
        })
        .join("")
    : Object.entries(a?.areas || {})
        .map(
          ([k, v]) =>
            `<div class="bar area">${esc(k)} <span class="${v === "defined" ? "confirmed" : v}">${esc(v)}</span></div>`,
        )
        .join("");
  let readiness = a
    ? `<section class="panel"><div class="bar"><h3>Brief readiness</h3><strong class="percent">${score}%</strong></div>
 <progress max="100" value="${score}" aria-label="Brief readiness ${score} percent"></progress>
 <p>${esc(rd?.summary || `${Object.values(a.areas).filter((v) => v === "defined").length} of ${Object.keys(a.areas).length} areas defined. Each counts equally.`)}</p>
 ${capHtml}
 ${nextHtml}
 <details${rd?.blocked ? " open" : ""}><summary>See breakdown</summary>${blockersHtml}${deductionsHtml}${areaRowsHtml}<p>Clarify open areas to improve completeness. Pending answers and manually closed questions never inflate readiness. This score doesn’t predict project success.</p>${button("go", "See questions", "messages-square", "clarify")}</details></section>`
    : "";
  let memory = `<details class="panel" open><summary>What you have told us</summary>${
    Object.entries(p.memory || {})
      .map(
        ([key, group]) =>
          `<div class="memory"><b>${esc(key)}</b>${(group || []).map((v) => (v.evidence ? button("source", v.text, "link-2", allEvidence.push(v.evidence) - 1, "memory-link") : `<span>${esc(v.text)}</span>`)).join("")}</div>`,
      )
      .join("") ||
    "<p>Your notes and their sources will appear here as you add details.</p>"
  }</details>`;
  let roles = a
    ? `<section class="panel"><h3>Perspectives</h3>${(a.perspectives || []).map((x) => `<details class="role"><summary>${esc(x.name)}</summary><p>${esc(x.why)}</p>${esc(x.finding)}${(x.related || []).map((id) => button("node", item(a.requirements || [], id)?.title || id, "link", id, "memory-link")).join("")}</details>`).join("")}</section>`
    : "";
  let privacy = `<div class="info">${icon("shield-check")}<span>Guest projects belong to this browser session. Export a copy before clearing your cookies.</span></div>`;
  $("#insights").innerHTML =
    readiness + (tab === "request" ? memory + roles : roles + memory) + privacy;
}
function attachments(reply) {
  return p.sources
    .filter(
      (s) => s.filename && !s.removed && !!s.reply === reply && !s.submitted,
    )
    .map(
      (s) => {
        const badgeText =
          s.kind === "image"
            ? s.text ? "OCR · unverified" : "Vision unavailable"
            : s.kind === "transcript"
              ? "Transcribed"
              : s.extraction_method === "pdf_text"
                ? `PDF · ${s.page_count || 1} pg extracted`
                : s.extraction_method === "docx_xml"
                  ? "DOCX text extracted"
                  : "Text extracted";
        return `<div class="attach">${button("file", s.original_name || s.filename, s.kind === "image" ? "image" : "paperclip", s.id, "filebtn")}<small>${esc(badgeText)}</small>${tool("remove", "x", "Remove attachment", s.id)}</div>`;
      },
    )
    .join("");
}
function composer(reply = false) {
  const field = reply ? "reply" : "message";
  const reqErr =
    !reply && typeof requestError === "string" && requestError ? requestError : "";
  const errHtml = !reply
    ? `<div id="request-error" class="issue request-error" role="alert"${reqErr ? "" : " hidden"}>${esc(reqErr)}</div>`
    : "";
  return `<div class="composer${reqErr ? " has-error" : ""}">
 <textarea id="${field}" aria-label="${reply ? "Client reply" : "Project request"}"${reqErr ? ' aria-invalid="true" aria-describedby="request-error"' : ""} rows="${reply ? 4 : 5}" maxlength="20000" placeholder="${reply ? "Paste a reply from your client…" : "Describe your project, paste a conversation, or add a follow-up…"}">${esc(drafts[field])}</textarea>
 ${attachments(reply)}
 <div class="bar"><div class="actions">${button("upload", "Attach", "paperclip", field, "minor")}${statusInfo.speech && !p.demo ? tool("record", recorder ? "square" : "mic", "Record or stop voice note", field) : ""}</div>
 ${reply ? button("submit-reply", "Review reply", "arrow-right", "", "action tiny blue") : button("send", "Add message", "arrow-up", "", "action tiny", "Save this text to the conversation without analysing yet")}</div>
 </div>${errHtml}<div class="formats">Supported files: TXT · MD · Text-based PDF · DOCX · up to ${statusInfo.max_mb} MB per file (scanned PDFs &amp; images require pasting text${statusInfo.vision ? " or live vision" : ""})${statusInfo.speech && !p.demo ? " · Audio is sent for transcription on upload." : ""}</div>`;
}
function requestView() {
  let conversation = p.sources.filter(
    (s) => !s.filename && !s.reply && !s.removed,
  );
  const fileCount = p.sources.filter(
    (s) => s.filename && !s.removed && !s.reply,
  ).length;
  const reqCount = (p.analysis?.requirements || []).filter(
    (r) => r.status !== "rejected",
  ).length;
  const overviewText = (p.brief || []).find((s) => s.id === "overview")?.text || "";
  const clippedOverview =
    overviewText.length > 150 ? overviewText.slice(0, 148).trim() + "…" : overviewText;
  const statusLabel = p.demo
    ? "Example demo"
    : p.dirty && p.analysis
      ? "Needs re-analysis"
      : p.analysis
        ? "Analysed"
        : "Draft";
  const overviewGrid =
    conversation.length || fileCount || p.analysis
      ? `<div class="ws-summary-grid" aria-label="Project summary">
          <section class="ws-summary-card">
            <div class="ws-card-head">${icon("folder-open")}<span>Project overview</span></div>
            <div class="ws-card-title">${esc(p.title)}</div>
            <div class="ws-card-meta">${esc(p.analysis?.domain || "Unanalysed project")} · ${esc(statusLabel)}</div>
            ${clippedOverview ? `<p class="ws-card-copy">${esc(clippedOverview)}</p>` : ""}
          </section>
          <section class="ws-summary-card">
            <div class="ws-card-head">${icon("layers")}<span>Information collected</span></div>
            <dl class="ws-stats-row">
              <div><dt>Messages</dt><dd>${conversation.length}</dd></div>
              <div><dt>Attachments</dt><dd>${fileCount}</dd></div>
              ${p.analysis ? `<div><dt>Requirements</dt><dd>${reqCount}</dd></div>` : ""}
              ${(p.hints || []).length ? `<div><dt>Suggestions</dt><dd>${p.hints.length}</dd></div>` : ""}
            </dl>
          </section>
        </div>`
      : "";
  const analyseHint = live()
    ? "Add message saves notes here. Analyse Project builds the brief and may share this material with Gemini."
    : "Add message saves notes here. Analyse Project builds your structured brief.";
  return (
    heading(
      "Project request",
      "Add the original request and any details you already have.",
    ) +
    overviewGrid +
    (conversation.length
      ? `<section class="thread">${conversation.map((s) => `<article class="message"><div class="bar"><b>${esc(s.kind === "message" ? "You" : s.kind === "suggestion" ? "Assistant question" : s.kind)}${s.hint ? " · " + esc(s.hint) : ""}</b><small>${when(s.at)}</small></div><div class="preserve">${esc(s.text)}</div></article>`).join("")}</section>`
      : `<div class="intro"><div class="spark">${icon("sparkles")}</div><div><h2>What are you building?</h2><p>Start with a rough idea — you can fill in gaps later.</p></div></div>`) +
    composer() +
    `<div class="analyse-row"><p>${analyseHint}</p>${button("analyse", "Analyse Project", "sparkles", "", "action blue analyse-btn")}</div>` +
    '<div id="live-hint" aria-live="polite"></div>' +
    (p.hints?.length
      ? `<section class="panel suggestions"><h3>Details worth adding</h3>${p.hints.map((h) => `<div class="bar"><span>${esc(h.text)}</span>${button("answer", "Answer", "", h.id, "linkish")}${tool("add-hint", "plus", "Add question to conversation", h.id)}${tool("dismiss", "x", "Dismiss suggestion", h.id)}</div>`).join("")}</section>`
      : "") +
    (!p.analysis && !p.demo
      ? button(
          "demo",
          "Explore an example project",
          "play",
          "",
          "minor demo-link",
        )
      : "")
  );
}
function conflictKindLabel(r) {
  if (r.conflict_kind === "possible_dependency") return "Possible dependency problem";
  return "Verified contradiction";
}
function findConflictForEdge(edge) {
  if (edge.conflict_id) {
    const direct = item(p.analysis?.requirements || [], edge.conflict_id);
    if (direct && direct.status === "conflicting") return direct;
  }
  return (p.analysis?.requirements || []).find(
    (r) =>
      r.status === "conflicting" &&
      (r.id === edge.source ||
        r.id === edge.target ||
        (r.sides?.a?.id && [edge.source, edge.target].includes(r.sides.a.id) &&
          r.sides?.b?.id && [edge.source, edge.target].includes(r.sides.b.id))),
  );
}
function normalizeCompareText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[\s.,;:!?“”"'`—–-]+/g, " ")
    .trim();
}
function originKindLabel(r) {
  if (!r) return "";
  if (r.manual || r.manual_confirmed || r.origin === "brief_edit" || r.origin === "conflict_resolution") {
    return "User decision";
  }
  if (r.origin === "reply_approval" || r.approved) return "Client reply";
  if (r.status === "inferred" && !(r.evidence || []).some((e) => !e.visual)) {
    return "AI suggestion (unconfirmed)";
  }
  return r.status === "missing" ? "" : "Client statement";
}
function conflictStatusLabel(r) {
  if (r.conflict_status === "awaiting_clarification" || r.asked_client) return "Awaiting client clarification";
  if (r.conflict_status === "resolved" || r.resolved_conflict) return "Resolved";
  if (r.conflict_status === "superseded") return "Superseded";
  return "Unresolved";
}
function requirement(r, actions = true) {
  const vLabel =
    r.manual_confirmed
      ? "Manual confirmation"
      : r.status === "missing"
        ? ""
        : verifLabels[r.verification_status] || "";
  const originLbl = originKindLabel(r);
  // Avoid repeating conflictKindLabel in both badge and tag metadata
  const tags = [
    r.area,
    originLbl,
    r.polarity === "optional" ? "Optional" : "",
    r.kept ? "Kept as possibility" : "",
    r.phase ? "Phase: " + r.phase : "",
    r.role ? "Role: " + r.role : "",
    vLabel,
  ]
    .filter(Boolean)
    .join(" · ");
  const titleNorm = normalizeCompareText(r.title);
  const descNorm = normalizeCompareText(r.description);
  const hasDistinctDesc = Boolean(r.description && descNorm !== titleNorm);
  const shortExplanation = hasDistinctDesc
    ? r.description
    : r.reason && normalizeCompareText(r.reason) !== titleNorm
      ? r.reason
      : "";
  const firstEvidence = Array.isArray(r.evidence) && r.evidence.length ? r.evidence[0] : null;
  const firstEvidenceIdx = firstEvidence ? allEvidence.push({ ...firstEvidence, _reqId: r.id }) - 1 : -1;
  const hasEvidence = firstEvidenceIdx >= 0 && Boolean(item(p.sources, firstEvidence.source));

  const editSupportNote =
    r.edit_support && r.edit_support.status
      ? `<p><small><b>Edited check (${esc(r.edit_support.status)})</b> · ${esc(r.edit_support.reason)}</small></p>`
      : "";
  const origDiffers =
    r.manual && r.original_wording && normalizeCompareText(r.original_wording) !== descNorm
      ? `<p><small><b>Original wording</b> · “${esc(r.original_wording)}”</small></p>`
      : "";
  const normalizedDistinct =
    r.normalized &&
    normalizeCompareText(r.normalized) !== descNorm &&
    normalizeCompareText(r.normalized) !== titleNorm
      ? `<p><small><b>Meaning</b> · ${esc(r.normalized)}</small></p>`
      : "";
  const reasonDistinct =
    r.reason &&
    normalizeCompareText(r.reason) !== descNorm &&
    normalizeCompareText(r.reason) !== normalizeCompareText(shortExplanation) &&
    normalizeCompareText(r.reason) !== normalizeCompareText(r.incompatibility)
      ? `<p>${esc(r.reason)}</p>`
      : "";
  const impactDistinct =
    r.impact && normalizeCompareText(r.impact) !== normalizeCompareText(r.reason)
      ? `<p><small><b>Potential impact</b> · ${esc(r.impact)}</small></p>`
      : "";
  let conflictSidesHtml = "";
  if (r.status === "conflicting" && (r.sides?.a || r.sides?.b)) {
    const affectedNames = [
      ...new Set([
        ...(r.affected_ids || []),
        ...(p.analysis?.relationships || [])
          .filter((e) => [r.id, r.sides?.a?.id, r.sides?.b?.id].includes(e.source) || [r.id, r.sides?.a?.id, r.sides?.b?.id].includes(e.target))
          .flatMap((e) => [e.source, e.target]),
      ]),
    ]
      .filter((id) => id && id !== r.id)
      .map((id) => item(nodes(), id)?.title || item(p.analysis?.requirements || [], id)?.title)
      .filter(Boolean);
    const sideBlock = (lbl, side, sideKey) => {
      if (!side) return "";
      const recency =
        r.newer_side === sideKey ? " · Newer" : r.newer_side && r.newer_side !== "unknown" ? " · Earlier" : "";
      const appTag =
        side.approved || (sideKey === "a" ? r.a_approved : r.b_approved) ? " · Previously approved" : "";
      return `<div class="panel mb-2"><small><b>${lbl}</b> · ${esc(side.title)} (${esc(side.status)})${side.phase ? " · Phase: " + esc(side.phase) : ""}${side.role ? " · Role: " + esc(side.role) : ""}${esc(recency)}${esc(appTag)}</small>${normalizeCompareText(side.description) !== normalizeCompareText(side.title) ? `<p class="preserve mb-1">${esc(side.description)}</p>` : ""}${sourceButtons(side.evidence || [], side.id || r.id)}</div>`;
    };
    conflictSidesHtml = `<div class="mt-2"><p><small><b>Status</b> · ${esc(conflictStatusLabel(r))}</small></p>${sideBlock("Statement A", r.sides.a, "a")}${sideBlock("Statement B", r.sides.b, "b")}${r.incompatibility ? `<p><small><b>Why they conflict</b> · ${esc(r.incompatibility)}</small></p>` : ""}${affectedNames.length ? `<p><small><b>Affected items</b> · ${esc(affectedNames.join(", "))}</small></p>` : ""}</div>`;
  }
  const resolvedNote =
    r.resolved_conflict && r.resolution
      ? `<p><small><b>Resolution</b> · ${esc(r.resolution.label)} — ${esc(r.resolution.reason)}</small></p>`
      : "";
  const legacyNote = r.legacy_exclusion_review
    ? `<p><small><b>Needs review</b> · ${esc(r.review_reason || "Legacy exclusion lacks an explicit client negation — verify before treating as ruled out.")}</small></p>`
    : "";
  const evidenceBtnsHtml = !conflictSidesHtml ? sourceButtons(r.evidence || [], r.id) : "";
  const detailsInner = [
    resolvedNote,
    r.vague_phrase ? `<p><small><b>Vague phrase</b> · “${esc(r.vague_phrase)}”</small></p>` : "",
    normalizedDistinct,
    r.conditions ? `<p><small><b>Condition</b> · ${esc(r.conditions)}</small></p>` : "",
    origDiffers,
    editSupportNote,
    r.rejected_reason && !r.resolved_conflict ? `<p><small><b>Rejection reason</b> · ${esc(r.rejected_reason)}</small></p>` : "",
    reasonDistinct,
    impactDistinct,
    r.manual_confirmed && !(r.evidence || []).length ? `<p><small>Manually confirmed by editor — no client quote attached.</small></p>` : "",
    evidenceBtnsHtml,
  ]
    .filter(Boolean)
    .join("");
  const detailsHtml = detailsInner
    ? `<details class="req-details"${!actions ? " open" : ""}><summary>${evidenceBtnsHtml ? "Evidence &amp; details" : "Details &amp; rationale"}</summary><div class="req-details-body">${detailsInner}</div></details>`
    : "";
  const showQuestion =
    r.question &&
    ["missing", "inferred", "unclear", "conflicting"].includes(r.status) &&
    normalizeCompareText(r.question) !== normalizeCompareText(shortExplanation);
  const headerTools = actions
    ? `<div class="actions req-tools">${hasEvidence ? tool("source", "quote", "View source evidence", String(firstEvidenceIdx)) : ""}${tool("impact", "git-fork", "View impact", r.id)}${tool("edit-req", "pencil", "Edit requirement", r.id)}</div>`
    : "";
  const isCompactDesc = shortExplanation.length > 220 && actions;
  const descHtml = shortExplanation
    ? `<p class="preserve${isCompactDesc ? " req-summary-text" : ""}">${esc(shortExplanation)}</p>`
    : "";
  const quoteText =
    firstEvidence && !firstEvidence.visual && firstEvidence.quote
      ? String(firstEvidence.quote).trim()
      : "";
  const quoteNorm = normalizeCompareText(quoteText);
  const showInlineQuote =
    actions &&
    hasEvidence &&
    Boolean(quoteText) &&
    r.status !== "conflicting" &&
    quoteNorm !== titleNorm &&
    quoteNorm !== descNorm &&
    quoteNorm !== normalizeCompareText(shortExplanation);
  const inlineQuoteHtml = showInlineQuote
    ? `<blockquote class="req-quote"><button type="button" class="linkish text-start w-100 p-0" data-act="source" data-id="${firstEvidenceIdx}" title="View highlighted source passage"><span class="req-quote-src">${icon("quote")} ${esc(sourceName(item(p.sources, firstEvidence.source)))}</span><p class="preserve mb-0">${esc(quoteText.length > 260 ? quoteText.slice(0, 258).trim() + "…" : quoteText)}</p></button></blockquote>`
    : "";
  return `<article class="panel req" data-reqid="${esc(r.id)}"><div class="bar req-head"><div class="req-meta">${badge(r.status, r.status === "conflicting" ? conflictKindLabel(r) : "")} ${tags ? `<small class="req-tags">${esc(tags)}</small>` : ""}</div>${headerTools}</div>
 <h3>${esc(r.title)}</h3>${legacyNote}${descHtml}${inlineQuoteHtml}
 ${conflictSidesHtml}
 ${showQuestion ? `<p class="req-question"><b>${esc(r.question)}</b></p>` : ""}
 ${detailsHtml}
 ${r.status === "conflicting" && actions ? '<div class="actions req-footer-actions mt-3">' + button("resolve-conflict", "Resolve conflict", "git-branch", r.id, "action tiny blue") + button("focus-node", "View in graph", "workflow", r.id) + "</div>" : ""}
 ${r.status === "inferred" && actions ? '<div class="actions req-footer-actions mt-3">' + button("confirm", "Confirm", "check", r.id) + button("keep", "Keep as possibility", "lightbulb", r.id) + button("reject-req", "Reject", "x", r.id) + "</div>" : ""}</article>`;
}
function reviewView() {
  const a = p.analysis;
  const activeReqs = (a.requirements || []).filter((r) => r.status !== "rejected");
  const confirmedCount = activeReqs.filter((r) => r.status === "confirmed").length;
  const attentionItems = activeReqs.filter((r) =>
    ["unclear", "missing", "conflicting"].includes(r.status),
  );
  const conflictCount = activeReqs.filter((r) => r.status === "conflicting").length;
  const filterKeys = Object.keys(labels).filter(
    (key) => key !== "rejected" || a.requirements.some((v) => v.status === key),
  );
  const overviewStrip = activeReqs.length
    ? `<div class="ws-summary-strip" aria-label="Requirement overview">
        <div class="ws-strip-item">${icon("list-checks")}<span><b>${activeReqs.length}</b> active requirement${activeReqs.length === 1 ? "" : "s"}</span></div>
        <div class="ws-strip-item">${icon("circle-check")}<span><b>${confirmedCount}</b> confirmed</span></div>
        <div class="ws-strip-item">${icon("circle-alert")}<span><b>${attentionItems.length}</b> needing attention${conflictCount ? ` (${conflictCount} conflict${conflictCount === 1 ? "" : "s"})` : ""}</span></div>
      </div>`
    : "";
  return (
    heading(
      "Requirement review",
      a.domain,
      button("go", "View brief", "file-text", "brief"),
    ) +
    `<div class="filters" data-count="${filterKeys.length}" role="group" aria-label="Filter requirements by status">${filterKeys
      .map((k) => {
        const count = a.requirements.filter((r) => r.status === k).length;
        const isSel = filter === k;
        return `<button type="button" class="chip filter-chip${isSel ? " selected " + k : ""}" data-act="filter" data-id="${esc(k)}" aria-pressed="${isSel}">${icon(symbols[k])}<span class="chip-label">${esc(labels[k])}</span><span class="chip-count">${count}</span></button>`;
      })
      .join("")}</div>` +
    overviewStrip +
    (a.requirements
      .filter((r) => r.status === filter)
      .map((r) => requirement(r))
      .join("") ||
      `<div class="panel empty">No ${labels[filter].toLowerCase()} items in this project.</div>`)
  );
}
function dedupeEdges(rawEdges) {
  const byKey = new Map();
  for (const e of rawEdges || []) {
    const key = `${e.source}|${e.target}|${e.type}`;
    const prev = byKey.get(key);
    if (!prev || (prev.status !== "confirmed" && e.status === "confirmed")) {
      byKey.set(key, e);
    }
  }
  return [...byKey.values()];
}
const EDGE_LABELS = {
  dependency: "prerequisite",
  impact: "impacts",
  delivery: "delivers",
  shared: "shared",
  conflict: "conflict",
};
const EDGE_SHORT_LABELS = {
  delivery: "delivers",
  dependency: "prereq",
  impact: "impact",
  shared: "shared",
  conflict: "conflict",
};
const GRAPH_LAYOUT_LABELS = {
  auto: "Auto layout",
  flow: "Flow (top-down)",
  cluster: "Cluster (spaced)",
  grid: "Grid",
};
function isTouchGraphUI() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse), (max-width: 720px)").matches
  );
}
function canHoverGraph() {
  return (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function" ||
    window.matchMedia("(hover: hover) and (pointer: fine)").matches
  );
}
function fitGraphViewport(targetEls = null) {
  if (!cy) return;
  const els = targetEls && targetEls.length ? targetEls : cy.elements();
  if (!els || !els.length) return;
  const w = cy.width() || 360;
  const h = cy.height() || 360;
  const isCompact = w < 520;
  const pad = isCompact ? 18 : 28;
  const minInitialZoom = isCompact ? 0.68 : 0.62;
  const maxInitialZoom = 1.08;
  programmaticViewport = true;
  try {
    if (els.nodes().length <= 1) {
      cy.zoom(Math.min(1, maxInitialZoom));
      cy.center(els);
      return;
    }
    cy.fit(els, pad);
    const z = cy.zoom();
    if (z < minInitialZoom) {
      const bb = els.boundingBox();
      cy.zoom(minInitialZoom);
      const renderedW = bb.w * minInitialZoom;
      const renderedH = bb.h * minInitialZoom;
      const panX =
        renderedW + pad * 2 <= w
          ? (w - renderedW) / 2 - bb.x1 * minInitialZoom
          : pad - bb.x1 * minInitialZoom;
      const panY =
        renderedH + pad * 2 <= h
          ? (h - renderedH) / 2 - bb.y1 * minInitialZoom
          : pad - bb.y1 * minInitialZoom;
      cy.pan({ x: panX, y: panY });
    } else if (z > maxInitialZoom) {
      cy.zoom(maxInitialZoom);
      cy.center(els);
    }
  } finally {
    programmaticViewport = false;
  }
}
function graphView() {
  const allNodes = nodes();
  const allEdges = dedupeEdges(p.analysis?.relationships || []);
  const inferredCount = allEdges.filter((e) => e.status === "inferred").length;
  const conflictReqs = (p.analysis?.requirements || []).filter((r) => r.status === "conflicting");
  const conflictEdgeCount = allEdges.filter((e) => e.type === "conflict").length;
  const conflictCount = conflictReqs.length;
  const focused = focusedNodeId ? item(allNodes, focusedNodeId) : null;
  const isFs = typeof graphFullscreen !== "undefined" && graphFullscreen;
  const touchHint = isTouchGraphUI()
    ? "Tap any item for details · Drag to pan"
    : "Hover any item to highlight its links";
  const focusBar = focused
    ? `<div class="bar mb-2"><small><b>Focused on:</b> ${esc(focused.title)} and direct connections</small>${button("focus-clear", "Show full overview", "maximize-2", "", "action tiny blue")}</div>`
    : "";
  const conflictNote = conflictEdgeCount !== conflictCount ? ` (${conflictEdgeCount} conflict links)` : "";
  const countsBar = `<div class="bar graph-counts-bar mb-2"><small>${allNodes.length} items · ${allEdges.length} links · ${inferredCount} inferred · ${conflictCount} conflict${conflictCount === 1 ? "" : "s"}${conflictNote}</small><small>${focused ? "Concentric ring around focused item" : touchHint}</small></div>`;
  const legendBar = listMode
    ? ""
    : `<div class="graph-legend" aria-label="Graph legend">
        <span class="graph-legend-item"><span class="graph-swatch" style="background:#f3fbf8;border-color:#22a479"></span>Confirmed</span>
        <span class="graph-legend-item"><span class="graph-swatch" style="background:#fff9ee;border-color:#e7a024"></span>Unclear</span>
        <span class="graph-legend-item"><span class="graph-swatch" style="background:#fff4f4;border-color:#eb6268"></span>Missing</span>
        <span class="graph-legend-item"><span class="graph-swatch" style="background:#f7f3ff;border-color:#9264e9"></span>Assumed</span>
        <span class="graph-legend-item"><span class="graph-swatch" style="background:#fff4eb;border-color:#ed7826"></span>Conflict</span>
        <span class="graph-legend-item"><span class="graph-swatch" style="background:#f3f5f8;border-color:#98a2b6"></span>Excluded</span>
        <span class="graph-legend-sep" aria-hidden="true"></span>
        <span class="graph-legend-item"><span class="graph-line-sample solid"></span>Verified</span>
        <span class="graph-legend-item"><span class="graph-line-sample dashed"></span>Inferred</span>
        <span class="graph-legend-item"><span class="graph-line-sample conflict"></span>Conflict</span>
      </div>`;
  const currentLayout = typeof graphLayoutMode === "string" && GRAPH_LAYOUT_LABELS[graphLayoutMode] ? graphLayoutMode : "auto";
  const layoutSelect = listMode
    ? ""
    : `<select id="graph-layout" aria-label="Graph layout">${Object.entries(GRAPH_LAYOUT_LABELS)
        .map(([k, lbl]) => `<option value="${k}"${k === currentLayout ? " selected" : ""}>${esc(lbl)}</option>`)
        .join("")}</select>`;
  const fsBtn = listMode
    ? ""
    : `<button type="button" class="tool" data-act="toggle-fullscreen" title="${isFs ? "Exit fullscreen" : "Fullscreen graph"}" aria-label="${isFs ? "Exit fullscreen" : "Fullscreen graph"}" aria-pressed="${isFs}">${icon(isFs ? "shrink" : "expand")}</button>`;
  const graphToolBtns = listMode
    ? ""
    : `<div class="graph-tool-btns">${tool("zoom-in", "plus", "Zoom in")}${tool("zoom-out", "minus", "Zoom out")}${tool("fit", "maximize", "Fit graph")}${fsBtn}</div>`;
  const verifiedCount = allEdges.filter((e) => e.status === "confirmed").length;
  const depEdges = allEdges.filter((e) => e.type === "dependency" || e.type === "impact").slice(0, 3);
  const relSummaryGrid = `<div class="ws-summary-grid cols-3" aria-label="Relationship summary">
    <section class="ws-summary-card">
      <div class="ws-card-head">${icon("git-fork")}<span>Connection types</span></div>
      <dl class="ws-stats-row">
        <div><dt>Verified</dt><dd>${verifiedCount}</dd></div>
        <div><dt>Inferred</dt><dd>${inferredCount}</dd></div>
        <div><dt>Conflicts</dt><dd>${conflictCount}</dd></div>
      </dl>
    </section>
    <section class="ws-summary-card">
      <div class="ws-card-head">${icon("arrow-right-left")}<span>Dependency highlights</span></div>
      ${
        depEdges.length
          ? `<ul class="ws-card-list">${depEdges
              .map((e) => {
                const sTitle = item(allNodes, e.source)?.title || e.source;
                const tTitle = item(allNodes, e.target)?.title || e.target;
                return `<li>${esc(sTitle)} <span class="ws-list-sep">→</span> ${esc(tTitle)}</li>`;
              })
              .join("")}</ul>`
          : `<p class="ws-card-copy">No dependency connections identified yet.</p>`
      }
    </section>
    <section class="ws-summary-card">
      <div class="ws-card-head">${icon("triangle-alert")}<span>Potential conflicts</span></div>
      ${
        conflictReqs.length
          ? `<ul class="ws-card-list">${conflictReqs
              .slice(0, 3)
              .map((r) => `<li>${esc(r.title)}</li>`)
              .join("")}</ul>`
          : `<p class="ws-card-copy">No conflicting items identified.</p>`
      }
    </section>
  </div>`;
  return (
    heading(
      "Relationships",
      "Select a requirement or connection to explore prerequisites, impacts, inferred links, and conflicts.",
      `<button type="button" class="action tiny graph-view-toggle" data-act="toggle-list" aria-pressed="${listMode}">${icon(listMode ? "workflow" : "list")}${listMode ? "Graph view" : "List view"}</button>`,
    ) +
    `<div class="panel graph-panel${isFs ? " graph-fullscreen" : ""}">${focusBar}${countsBar}<div class="actions graph-tools"><input id="find-node" type="search" aria-label="Search nodes" placeholder="Search nodes"><select id="edge-filter" aria-label="Relationship type">${["all", "dependency", "impact", "shared", "conflict", "delivery"].map((k) => '<option value="' + k + '">' + (k === "all" ? "All relationships" : EDGE_LABELS[k] || k) + "</option>").join("")}</select>${layoutSelect}${graphToolBtns}</div>${legendBar}
 <div id="map"></div><div id="map-detail"></div></div>` +
    relSummaryGrid
  );
}
function openEdgeModal(edge) {
  const srcName = item(nodes(), edge.source)?.title || edge.source;
  const tgtName = item(nodes(), edge.target)?.title || edge.target;
  const conflictReq = edge.type === "conflict" ? findConflictForEdge(edge) : null;
  const verifLabel = edge.status === "confirmed" ? "Verified relationship" : "Inferred relationship";
  modal(
    `${srcName} → ${tgtName}`,
    `<p><small><b>Direction</b> · ${esc(srcName)} (prerequisite / source) → ${esc(tgtName)} (downstream / target)</small></p>
 <p>${badge(edge.type === "conflict" ? "conflicting" : edge.status === "confirmed" ? "confirmed" : "inferred", verifLabel)} <small>${esc(EDGE_LABELS[edge.type] || edge.type)}${edge.conflict_kind ? " · " + esc(edge.conflict_kind === "possible_dependency" ? "Possible dependency problem" : "Verified contradiction") : ""}</small></p>
 <p>${esc(edge.reason)}</p>
 ${sourceButtons(edge.evidence || [])}
 <div class="actions mt-3">${conflictReq ? button("resolve-conflict", "Resolve conflict", "git-branch", conflictReq.id, "action tiny blue") : ""}${button("focus-node", "Focus source", "focus", edge.source)}${button("focus-node", "Focus target", "focus", edge.target)}</div>`,
  );
}
function graph() {
  if (cy) {
    if (!focusedNodeId) {
      savedGraphView = { zoom: cy.zoom(), pan: cy.pan() };
    }
    cy.destroy();
  }
  cy = null;
  const kind = $("#edge-filter").value;
  const q = $("#find-node").value.trim().toLowerCase();
  const layoutSelect = $("#graph-layout");
  const mode = layoutSelect ? layoutSelect.value : (typeof graphLayoutMode === "string" ? graphLayoutMode : "auto");
  const allNodes = nodes();
  const allEdges = dedupeEdges(p.analysis.relationships || []);
  let matching = allNodes.filter((n) => n.title.toLowerCase().includes(q));
  if (focusedNodeId && !allNodes.some((n) => n.id === focusedNodeId)) {
    focusedNodeId = "";
  }
  const edges = allEdges.filter((e) => {
    if (kind !== "all" && e.type !== kind) return false;
    if (focusedNodeId) {
      if (e.source !== focusedNodeId && e.target !== focusedNodeId) return false;
    }
    return matching.some((n) => e.source === n.id || e.target === n.id);
  });
  const ids = new Set(edges.flatMap((e) => [e.source, e.target]));
  if (focusedNodeId) ids.add(focusedNodeId);
  const visible = allNodes.filter((n) => {
    if (focusedNodeId) return ids.has(n.id) && (!q || matching.includes(n) || n.id === focusedNodeId);
    return (
      ids.has(n.id) ||
      ((q || !edges.length || listMode) && kind === "all" && matching.includes(n))
    );
  });
  const host = $("#map");
  host.innerHTML = "";
  $("#map-detail").textContent = "";
  host.className = listMode ? "map-list" : "";
  const edgeTitle = (e) =>
    (item(allNodes, e.source)?.title || e.source) +
    " → " +
    (item(allNodes, e.target)?.title || e.target);
  if (!visible.length) {
    host.textContent = allNodes.length
      ? "No matching relationships. Try another search or filter."
      : "No requirements or deliverables to display yet.";
    return;
  }
  if (listMode) {
    const nodesHtml = visible
      .map((n) => {
        const prereqCnt = allEdges.filter((e) => e.target === n.id).length;
        const downCnt = allEdges.filter((e) => e.source === n.id).length;
        const conflictBtn =
          n.status === "conflicting"
            ? button("resolve-conflict", "Resolve conflict", "git-branch", n.id, "action tiny blue")
            : "";
        return `<article class="panel req"><div class="bar"><div><b>${esc(n.title)}</b><br><small>${esc(n.status)}${n.area ? " · " + esc(n.area) : ""} · ${prereqCnt} prerequisite${prereqCnt === 1 ? "" : "s"} · ${downCnt} downstream</small></div><div class="actions">${button("node", "Inspect", "eye", n.id)}${button("focus-node", "Focus", "focus", n.id)}${button("impact", "Impact", "git-fork", n.id)}${conflictBtn}</div></div></article>`;
      })
      .join("");
    const edgesHtml = edges
      .map((e) => {
        const conflictReq = e.type === "conflict" ? findConflictForEdge(e) : null;
        return `<article class="req panel"><h3>${esc(edgeTitle(e))}</h3><small>${esc(EDGE_LABELS[e.type] || e.type)} · ${e.status === "confirmed" ? "verified" : "inferred"} · prerequisite → downstream</small><p>${esc(e.reason)}</p>${sourceButtons(e.evidence || [])}<div class="actions mt-2">${conflictReq ? button("resolve-conflict", "Resolve conflict", "git-branch", conflictReq.id, "action tiny blue") : ""}${button("focus-node", "Focus source", "focus", e.source)}${button("focus-node", "Focus target", "focus", e.target)}</div></article>`;
      })
      .join("");
    host.innerHTML = nodesHtml + (edgesHtml ? `<h3 class="mt-3">Connections (${edges.length})</h3>${edgesHtml}` : "");
    icons();
    return;
  }
  const statusStyles = {
    confirmed: { border: "#22a479", bg: "#f3fbf8" },
    unclear: { border: "#e7a024", bg: "#fff9ee" },
    missing: { border: "#eb6268", bg: "#fff4f4" },
    inferred: { border: "#9264e9", bg: "#f7f3ff" },
    excluded: { border: "#98a2b6", bg: "#f3f5f8" },
    conflicting: { border: "#ed7826", bg: "#fff4eb" },
    proposed: { border: "#4e72f1", bg: "#f3f6ff" },
    pending: { border: "#e7a024", bg: "#fff9ee" },
    blocked: { border: "#ed7826", bg: "#fff4eb" },
  };
  const edgeColors = {
    conflict: "#ed7826",
    delivery: "#22a479",
    dependency: "#4e72f1",
    impact: "#64748b",
    shared: "#8b5cf6",
  };
  const delivIds = new Set((p.deliverables || []).map((d) => d.id));
  const denseGraph = edges.length > 12;
  const containerW = host.clientWidth || 720;
  const containerH = host.clientHeight || 480;
  const containerAspect = containerW / Math.max(containerH, 1);

  const makeGridLayout = (count) => {
    const idealCols = Math.round(Math.sqrt(count * Math.max(0.55, Math.min(2.2, containerAspect)) * 0.92));
    const cols = Math.max(1, Math.min(count, idealCols));
    return {
      name: "grid",
      cols,
      padding: 24,
      avoidOverlap: true,
      avoidOverlapPadding: 20,
      nodeDimensionsIncludeLabels: true,
      condense: true,
    };
  };

  let layoutConfig;
  if (visible.length <= 1 || edges.length === 0 || mode === "grid") {
    layoutConfig = makeGridLayout(visible.length);
  } else if (focusedNodeId && mode === "auto") {
    layoutConfig = {
      name: "concentric",
      padding: 32,
      minNodeSpacing: 34,
      avoidOverlap: true,
      nodeDimensionsIncludeLabels: true,
      concentric: (node) => (node.id() === focusedNodeId ? 10 : 2),
      levelWidth: () => 2,
    };
  } else if (mode === "flow" || (mode === "auto" && visible.length <= 14)) {
    layoutConfig = {
      name: "breadthfirst",
      directed: true,
      spacingFactor: containerW < 520 ? 1.1 : 1.18,
      padding: 26,
      avoidOverlap: true,
      nodeDimensionsIncludeLabels: true,
      maximal: false,
    };
  } else {
    layoutConfig = {
      name: "cose",
      animate: false,
      padding: 28,
      nodeRepulsion: 120000,
      idealEdgeLength: 130,
      edgeElasticity: 100,
      nestingFactor: 1.1,
      gravity: 0.55,
      numIter: 500,
      nodeOverlap: 26,
      componentSpacing: 52,
      avoidOverlap: true,
      nodeDimensionsIncludeLabels: true,
    };
  }

  const graphReducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const graphTransitionDur = graphReducedMotion ? "0ms" : "200ms";

  cy = cytoscape({
    container: host,
    minZoom: 0.3,
    maxZoom: 2.5,
    wheelSensitivity: 0.22,
    userZoomingEnabled: true,
    userPanningEnabled: true,
    boxSelectionEnabled: false,
    layout: layoutConfig,
    elements: [
      ...visible.map((n) => {
        const st = statusStyles[n.status] || { border: "#4e72f1", bg: "#f6f8ff" };
        const isDeliv = delivIds.has(n.id);
        const subParts = [n.status];
        if (isDeliv) subParts.push("deliverable");
        else if (n.phase) subParts.push(n.phase);
        const shortTitle = n.title.length > 44 ? n.title.slice(0, 42).trim() + "…" : n.title;
        return {
          data: {
            id: n.id,
            label: `${shortTitle}\n${subParts.join(" · ")}`,
            borderColor: st.border,
            bgColor: st.bg,
            kind: isDeliv ? "deliverable" : "requirement",
          },
        };
      }),
      ...edges.map((e, i) => ({
        data: {
          ...e,
          id: "edge-" + i,
          label: (EDGE_SHORT_LABELS[e.type] || e.type) + (e.status === "inferred" ? " · inf" : ""),
          lineColor: edgeColors[e.type] || "#97abcc",
        },
      })),
    ],
    style: [
      {
        selector: "node",
        style: {
          label: "data(label)",
          "font-size": 13,
          "line-height": 1.32,
          "text-wrap": "wrap",
          "text-max-width": 170,
          "font-family": '"Helvetica Neue", Helvetica, Arial, system-ui, sans-serif',
          "font-weight": 500,
          "text-valign": "center",
          "text-halign": "center",
          "background-color": "data(bgColor)",
          "border-color": "data(borderColor)",
          "border-width": 2.2,
          color: "#142449",
          shape: "round-rectangle",
          width: 196,
          height: 84,
          padding: 12,
          "overlay-padding": 6,
          "transition-property": "opacity, border-width, border-color",
          "transition-duration": graphTransitionDur,
          "transition-timing-function": "ease-in-out",
        },
      },
      {
        selector: 'node[kind="deliverable"]',
        style: {
          shape: "cut-rectangle",
          "border-width": 2.5,
        },
      },
      {
        selector: "edge",
        style: {
          label: "data(label)",
          "font-size": 10.5,
          "text-rotation": "autorotate",
          "text-opacity": denseGraph ? 0 : 0.9,
          "text-background-opacity": denseGraph ? 0 : 0.95,
          "text-background-color": "#ffffff",
          "text-background-padding": 3,
          "text-background-shape": "roundrectangle",
          color: "#435574",
          "line-color": "data(lineColor)",
          width: 2.1,
          "overlay-padding": 10,
          "arrow-scale": 1.05,
          "target-arrow-shape": "triangle",
          "target-arrow-color": "data(lineColor)",
          "curve-style": "bezier",
          "control-point-step-size": 44,
          "edge-distances": "node-position",
          "source-distance-from-node": 2,
          "target-distance-from-node": 3,
          "transition-property": "opacity, width, text-opacity, text-background-opacity",
          "transition-duration": graphTransitionDur,
          "transition-timing-function": "ease-in-out",
        },
      },
      {
        selector: 'edge[type="conflict"]',
        style: {
          width: 2.8,
          "text-opacity": 0.95,
          "text-background-opacity": 0.96,
          color: "#9a3f06",
          "font-weight": 600,
        },
      },
      {
        selector: 'edge[status="inferred"]',
        style: { "line-style": "dashed" },
      },
      {
        selector: "node.highlighted",
        style: { "border-width": 3.4, opacity: 1 },
      },
      {
        selector: "edge.highlighted",
        style: {
          width: 2.8,
          opacity: 1,
          "text-opacity": 1,
          "text-background-opacity": 0.98,
        },
      },
      {
        selector: ".dimmed",
        style: { opacity: 0.2 },
      },
      {
        selector: ":selected",
        style: { "border-width": 3.8, "border-color": "#2257fa", "line-color": "#2257fa", "text-opacity": 1, "text-background-opacity": 0.98 },
      },
    ],
  });

  // In auto layout, avoid ultra-wide single-row trees that waste vertical canvas and shrink nodes.
  if (mode === "auto" && !focusedNodeId && visible.length > 3 && layoutConfig.name === "breadthfirst") {
    const bb = cy.elements().boundingBox();
    const layoutAspect = bb.w / Math.max(bb.h, 1);
    if (layoutAspect > Math.max(2.15, containerAspect * 1.55)) {
      cy.layout(makeGridLayout(visible.length)).run();
    }
  }

  // Hover highlights a node and its immediate connections on pointer devices only.
  const clearHighlight = () => {
    if (!cy) return;
    cy.elements().removeClass("dimmed highlighted");
  };
  if (canHoverGraph()) {
    cy.on("mouseover", "node", (evt) => {
      const target = evt.target;
      const neighborhood = target.closedNeighborhood();
      cy.elements().addClass("dimmed");
      neighborhood.removeClass("dimmed").addClass("highlighted");
    });
    cy.on("mouseout", "node", clearHighlight);
    cy.on("mouseover", "edge", (evt) => {
      const edge = evt.target;
      cy.elements().addClass("dimmed");
      edge.removeClass("dimmed").addClass("highlighted");
      edge.connectedNodes().removeClass("dimmed").addClass("highlighted");
    });
    cy.on("mouseout", "edge", clearHighlight);
  }

  cy.on("tap", "node", (evt) => nodeInfo(evt.target.id()));
  cy.on("tap", "edge", (evt) => openEdgeModal(evt.target.data()));
  cy.on("zoom pan", () => {
    if (programmaticViewport || !cy) return;
    graphUserInteracted = true;
    savedGraphView = { zoom: cy.zoom(), pan: cy.pan() };
  });

  if (focusedNodeId) {
    const focusEl = cy.getElementById(focusedNodeId);
    if (focusEl && focusEl.length) {
      focusEl.select();
      fitGraphViewport(cy.elements());
    }
  } else if (q) {
    const matchedEls = cy.nodes().filter((ele) => matching.some((m) => m.id === ele.id()));
    if (matchedEls.length) {
      matchedEls.select();
      fitGraphViewport(matchedEls);
    }
  } else if (
    savedGraphView &&
    graphUserInteracted &&
    savedGraphView.zoom >= 0.3 &&
    savedGraphView.zoom <= 2.5
  ) {
    programmaticViewport = true;
    try {
      cy.zoom(savedGraphView.zoom);
      cy.pan(savedGraphView.pan);
    } finally {
      programmaticViewport = false;
    }
  } else {
    fitGraphViewport(cy.elements());
  }
  const detailParts = [];
  const touchUI = isTouchGraphUI();
  if (focusedNodeId) {
    detailParts.push(
      touchUI
        ? "Showing focused node with direct connections. Tap Show full overview to see all items."
        : "Showing focused node in a concentric ring with direct neighbors. Click Show full overview to see all items.",
    );
  } else if (denseGraph) {
    detailParts.push(
      touchUI
        ? "Edge labels hide on busy graphs — tap any node or line for details. Drag to pan, pinch to zoom."
        : "Edge labels hide automatically on busy graphs — hover or click any node or line to inspect details.",
    );
  } else if (touchUI) {
    detailParts.push("Tap any node or line for details. Drag to pan, pinch or use +/− to zoom.");
  }
  detailParts.push(
    edges.length
      ? "Rounded rectangles are requirements; cut-corner boxes are deliverables."
      : "No dependencies identified. These items are independent in the current analysis.",
  );
  $("#map-detail").textContent = detailParts.join(" ");
}
function nodeInfo(id) {
  const n = item(nodes(), id) || item(p.analysis.requirements, id);
  if (!n) return;
  const allRels = p.analysis.relationships || [];
  const prerequisites = allRels.filter((e) => e.target === id);
  const downstream = allRels.filter((e) => e.source === id);
  const edgeItem = (e, otherId) => {
    const conflictReq = e.type === "conflict" ? findConflictForEdge(e) : null;
    const otherTitle = item(nodes(), otherId)?.title || otherId;
    return `<p><b>${esc(otherTitle)}</b> · <small>${esc(e.type)} · ${e.status === "confirmed" ? "verified" : "inferred"}</small><br>${esc(e.reason)}${conflictReq ? `<br>${button("resolve-conflict", "Resolve conflict", "git-branch", conflictReq.id, "linkish")}` : ""}</p>`;
  };
  const actionsHtml = `<div class="actions mb-3">${button("focus-node", "Focus connections", "focus", id, "action tiny")}${button("impact", "View impact", "git-fork", id, "action tiny")}${n.status === "conflicting" ? button("resolve-conflict", "Resolve conflict", "git-branch", id, "action tiny blue") : ""}</div>`;
  modal(
    n.title,
    actionsHtml +
      requirement(n, false) +
      "<h3>Prerequisites (incoming)</h3>" +
      (prerequisites.map((e) => edgeItem(e, e.source)).join("") || "<p>No prerequisites linked.</p>") +
      "<h3>Possible downstream impacts (outgoing)</h3>" +
      (downstream.map((e) => edgeItem(e, e.target)).join("") || "<p>No downstream impacts linked.</p>"),
  );
}
function questionStatusLabel(q) {
  if (q.status === "manually_closed" || (q.status === "answered" && q.closure_type === "manual_closed")) {
    return "Manually closed";
  }
  if (q.status === "answered") return "Answered with evidence";
  if (q.status === "partial") return "Partially answered";
  return "Open";
}
const replyClassLabels = {
  clearly_answers: "Clearly answers question",
  partially_answers: "Partially answers question",
  new_requirement: "New requirement",
  changes_requirement: "Changes earlier requirement",
  contradicts_decision: "Contradicts existing decision",
  does_not_answer: "Does not answer question (saved as pending)",
};
function renderProposalCard(c, inline = false) {
  const affectedNames = [
    c.before?.title || c.title,
    ...(p.analysis?.relationships || [])
      .filter((e) => [e.source, e.target].includes(c.related))
      .map((e) => item(nodes(), e.source === c.related ? e.target : e.source)?.title),
  ]
    .filter(Boolean)
    .join(", ");
  const reviewHidden =
    typeof hiddenReviewProposals !== "undefined" && hiddenReviewProposals.has(c.id);
  const isUnanswered = c.reply_classification === "does_not_answer";
  const actionsHtml =
    c.decision === "pending"
      ? `<div class="actions mt-3">${isUnanswered ? "" : button("accept", "Accept", "check", c.id, "action tiny blue")}${button("edit-change", isUnanswered ? "Enter value & accept" : "Edit and accept", "pencil", c.id)}${button("reject", isUnanswered ? "Dismiss" : "Reject", "x", c.id)}${button("cancel-review", "Keep pending", "", c.id, "minor")}</div>`
      : "";
  if (c.decision === "pending" && reviewHidden && !inline) {
    return `<article class="panel req"><small>pending (review paused) · ${esc(c.area)}</small><h4>${esc(c.title)}</h4><div class="actions mt-2">${button("resume-review", "Resume review", "eye", c.id, "action tiny")}</div></article>`;
  }
  const statusText = c.decision === "undone" ? "undone (not applied)" : c.decision;
  const clsText = c.reply_classification ? replyClassLabels[c.reply_classification] || c.reply_classification : "";
  const briefSecs = Array.isArray(c.affected_sections) && c.affected_sections.length ? c.affected_sections.join(", ") : "";
  const conflictFlag = c.conflict ? `<p><small class="conflicting"><b>Conflict alert</b> · This reply contradicts a settled requirement. Accepting replaces the earlier choice explicitly and records history.</small></p>` : "";
  const previousText = !c.before || c.before.status === "missing" || !c.before.description ? "Not provided" : c.before.description;
  const missingHint = isUnanswered && c.missing_explanation ? `<p><small><b>Still needed</b> · ${esc(c.missing_explanation)}</small></p>` : "";
  return `<article class="${inline ? "panel mt-3" : "panel req"}" data-proposal="${esc(c.id)}"><small>${esc(statusText)} · ${esc(c.area)}${clsText ? " · " + esc(clsText) : ""}${c.question_id ? " · linked inline answer" : ""}</small><h3>${esc(c.title)}</h3>${conflictFlag}${missingHint}<p><b>Previous</b> · ${esc(previousText)}</p><p><b>Proposed</b> · ${esc(c.description)} (${esc(c.status)})</p><p><b>Rationale</b> · ${esc(c.reason)}</p><p><b>Potential impact</b> · ${esc(c.impact)}</p><p><b>Affected items</b> · ${esc(affectedNames)}${briefSecs ? `<br><b>Brief sections</b> · ${esc(briefSecs)}` : ""}</p>${sourceButtons(c.evidence ? [c.evidence] : [])}${actionsHtml}</article>`;
}
function clarifyView() {
  let changes = p.changes.slice().reverse();
  let questions = p.questions.filter((q) => q.status !== "removed");
  const openEditorId = typeof openQuestionEditorId !== "undefined" ? openQuestionEditorId : "";
  const qErrors = typeof questionErrors !== "undefined" ? questionErrors : {};
  const hiddenSet = typeof hiddenReviewProposals !== "undefined" ? hiddenReviewProposals : new Set();
  const submittedReplies = p.sources.filter((s) => s.reply && s.submitted);
  const answeredCount = questions.filter((q) => q.status === "answered" || q.status === "manually_closed").length;
  const openCount = questions.length - answeredCount;
  const highPriorityOpen = questions.filter(
    (q) =>
      String(q.priority || "").toLowerCase() === "high" &&
      q.status !== "answered" &&
      q.status !== "manually_closed",
  );
  const clarifySummary =
    questions.length || submittedReplies.length
      ? `<div class="ws-summary-grid" aria-label="Clarification overview">
          <section class="ws-summary-card">
            <div class="ws-card-head">${icon("messages-square")}<span>Clarification overview</span></div>
            <dl class="ws-stats-row">
              <div><dt>Total</dt><dd>${questions.length}</dd></div>
              <div><dt>Answered</dt><dd>${answeredCount}</dd></div>
              <div><dt>Unanswered</dt><dd>${openCount}</dd></div>
            </dl>
          </section>
          <section class="ws-summary-card">
            <div class="ws-card-head">${icon("circle-alert")}<span>Priority &amp; replies</span></div>
            <dl class="ws-stats-row">
              <div><dt>High priority open</dt><dd>${highPriorityOpen.length}</dd></div>
              <div><dt>Client replies</dt><dd>${submittedReplies.length}</dd></div>
            </dl>
          </section>
        </div>`
      : "";
  const clarifyActions =
    button("copy-questions", "Copy all", "copy") +
    (answeredCount > 0 ? " " + button("reopen-all", "Reopen all", "rotate-ccw", "", "minor") : "");
  return (
    heading(
      "Client clarification",
      "Review the client’s reply before applying any changes.",
      clarifyActions,
    ) +
    clarifySummary +
    `<section class="panel clarify-reply-panel"><div class="bar clarify-reply-head"><h3>Client reply</h3><small>Changes are proposed for review before updating the brief</small></div>${composer(true)}</section>
 <div id="proposals">${changes.map((c) => renderProposalCard(c, false)).join("")}</div>
 <details class="panel original-replies"><summary>Original replies <small class="reply-count">${submittedReplies.length}</small></summary><div class="original-replies-list">${
   submittedReplies
     .map((s) =>
       button("file", s.filename || s.text, "quote", s.id, "memory-link"),
     )
     .join("") || '<p class="mb-0">No replies yet.</p>'
 }</div></details>
 <div class="clarify-questions-head"><h2>Questions</h2><small>${questions.length} active</small></div>${
   questions
     .map((q) => {
       const linkedReq = item(p.analysis.requirements, q.related);
       const isClosed = q.status === "answered" || q.status === "manually_closed";
       const statusLbl = questionStatusLabel(q);
       const isExpanded = openEditorId === q.id;
       const draftVal = drafts["q_" + q.id] || "";
       const errMsg = qErrors[q.id] || "";
       const responses = Array.isArray(q.responses) ? q.responses : [];
       const qHist = Array.isArray(q.history) ? q.history : [];
       const pendingLinked = p.changes.filter(
         (c) => c.decision === "pending" && c.question_id === q.id && !hiddenSet.has(c.id),
       );
       const closedHint =
         q.status === "manually_closed"
           ? `<p class="q-note"><small><b>Note:</b> Manually closed without approved client evidence (${esc(q.manual_close_reason || "no reason recorded")}). The linked requirement is not auto-confirmed and readiness is unchanged.</small></p>`
           : "";
       const followUpHtml = q.follow_up
         ? `<p class="q-followup"><small><b>Follow-up needed:</b> ${esc(q.follow_up)}</small></p>`
         : "";
       const answerHistoryHtml = qHist.length
         ? `<details class="req-details mt-2"><summary><small>Answer history (${qHist.length})</small></summary><div class="req-details-body">${qHist
             .slice()
             .reverse()
             .map((ev) => {
               const reqName = ev.linked_req_title || linkedReq?.title || "General question";
               const histBtn = ev.history_id
                 ? " " + button("open-history-entry", "View in History", "history", ev.history_id, "linkish")
                 : "";
               return `<div class="panel mb-2"><small><b>${esc(ev.decision || ev.event)}</b> · ${esc(ev.source_label || "Client reply")} · ${when(ev.at)} · ${esc(reqName)}</small>${ev.question_text ? `<p><small><b>Original question:</b> ${esc(ev.question_text)}</small></p>` : ""}${ev.answer_text ? `<p><small><b>Original answer:</b> “${esc(ev.answer_text)}”</small></p>` : ""}${ev.interpretation ? `<p><small><b>Interpretation:</b> ${esc(ev.interpretation)}</small></p>` : ""}${ev.previous_value && ev.proposed_value ? `<p><small><b>Previous:</b> ${esc(ev.previous_value)} → <b>Proposed:</b> ${esc(ev.proposed_value)}</small></p>` : ""}${ev.user_edit ? `<p><small><b>User edit:</b> ${esc(ev.user_edit)}</small></p>` : ""}${histBtn}</div>`;
             })
             .join("")}</div></details>`
         : responses.length
           ? `<details class="req-details mt-2" ${!isClosed ? "open" : ""}><summary><small>Earlier responses (${responses.length})</small></summary><div class="req-details-body">${responses
               .map(
                 (r) =>
                   `<p><small><b>${esc(r.kind)}${r.decision && r.decision !== "unresolved" ? " · " + esc(r.decision) : ""}</b>: “${esc(r.text)}”${r.note ? " — " + esc(r.note) : ""}</small></p>`,
               )
               .join("")}</div></details>`
           : "";
       const choicesHtml =
         Array.isArray(q.answer_choices) && q.answer_choices.length
           ? `<div class="actions q-choice-chips mb-2" role="group" aria-label="Suggested answer options">${q.answer_choices
               .map(
                 (choice) =>
                   `<button type="button" class="minor" data-act="pick-choice" data-id="${esc(q.id)}" data-choice="${esc(choice)}">${esc(choice)}</button>`,
               )
               .join("")}</div>`
           : "";
       const inlineEditorHtml = isExpanded
         ? `<div class="panel q-inline-editor mt-3" data-inline-editor="${esc(q.id)}">
 <label class="field" for="ans_${esc(q.id)}">Your answer<small class="q-editor-question">Automatically paired with: “${esc(q.text)}”</small>
 ${choicesHtml}
 <textarea id="ans_${esc(q.id)}" data-answer="${esc(q.id)}" rows="3" maxlength="4000"${errMsg ? ` aria-invalid="true" aria-describedby="ans_err_${esc(q.id)}"` : ""} placeholder="Enter the client's answer (e.g. 20 January 2027, ₹35,000, or a follow-up detail)">${esc(draftVal)}</textarea></label>
 ${errMsg ? `<div id="ans_err_${esc(q.id)}" class="issue q-inline-error" role="alert">${esc(errMsg)}</div>` : ""}
 <small class="q-editor-note">${linkedReq ? "Linked to " + esc(linkedReq.title) + " · " : ""}Changes are proposed for your approval before updating the brief.</small>
 <div class="actions q-editor-actions mt-2"><button type="button" class="action tiny blue" data-act="save-answer" data-id="${esc(q.id)}"${!draftVal.trim() ? " disabled" : ""}>${icon("arrow-right")}Review answer</button>${button("cancel-answer", "Cancel", "x", q.id, "minor")}</div>
</div>`
         : "";
       const answerBtn = !isClosed
         ? button("open-answer", responses.length ? "Add follow-up" : "Answer question", "message-square-plus", q.id, "action tiny blue")
         : button("open-answer", "Add follow-up", "message-square-plus", q.id, "minor");
       const pendingHtml = pendingLinked.map((c) => renderProposalCard(c, true)).join("");
       const decisionNote =
         q.last_decision === "rejected"
           ? "Last proposal rejected"
           : q.last_decision === "approved"
             ? "Last proposal accepted"
             : q.last_decision === "undone"
               ? "Last proposal undone"
               : "";
       const impactTagsHtml =
         Array.isArray(q.impact_tags) && q.impact_tags.length
           ? q.impact_tags.map((t) => `<small class="q-linked">${esc(t)}</small>`).join("")
           : "";
       const priorityKey = String(q.priority || "medium").toLowerCase();
       return `<article class="panel req q-card" data-qid="${esc(q.id)}"><div class="q-meta"><span class="q-priority priority-${esc(priorityKey)}">${esc(q.priority)} priority</span><span class="q-status status-${esc(q.status)}">${esc(statusLbl)}</span>${linkedReq ? `<small class="q-linked">${esc(linkedReq.title)}</small>` : ""}${impactTagsHtml}${decisionNote ? `<small class="q-decision">${esc(decisionNote)}</small>` : ""}</div><h3 class="q-title">${esc(q.text)}</h3><p class="q-reason">${esc(q.reason)}</p>${closedHint}${followUpHtml}${answerHistoryHtml}${inlineEditorHtml}${pendingHtml}<div class="q-actions"><div class="q-actions-primary">${answerBtn}${button("answered", isClosed ? "Reopen" : "Mark answered", "check", q.id)}</div><div class="q-actions-secondary">${button("simplify", "Simplify", "", q.id, "minor")}${tool("edit-q", "pencil", "Edit question", q.id)}${tool("copy-q", "copy", "Copy question", q.id)}${tool("regenerate", "refresh-cw", "Regenerate question", q.id)}</div><div class="q-actions-danger">${button("remove-q", "", "trash-2", q.id, "tool tool-danger", "Remove question")}</div></div></article>`;
     })
     .join("") || '<div class="panel empty">No questions to resolve.</div>'
 }`
  );
}
function checklist(preview = false) {
  const rowsAll = (p.deliverables || []).filter(isDeliverableActive);
  const supersededRows = (p.deliverables || []).filter((d) => !isDeliverableActive(d));
  const reqTitleList = (d) => {
    const ids = Array.isArray(d.related_reqs) && d.related_reqs.length ? d.related_reqs : d.related ? [d.related] : [];
    const names = ids.map((rid) => item(p.analysis?.requirements || [], rid)?.title).filter(Boolean);
    return names.length ? names.join(", ") : "No linked requirement";
  };
  if (preview) {
    if (!rowsAll.length) return "";
    return `<section class="checklist mt-4"><h2>Deliverables checklist</h2><div class="table-responsive"><table class="table table-sm"><thead><tr><th>Done</th><th>Deliverable</th><th>Scope status</th><th>Description</th></tr></thead><tbody>${rowsAll.map((d) => `<tr><td>${d.done ? "Yes" : "No"}</td><td><b>${esc(d.title)}</b>${d.needs_review ? " (needs review)" : ""}</td><td>${esc(d.scope_status || d.status)}</td><td>${esc(d.description || "")}</td></tr>`).join("")}</tbody></table></div></section>`;
  }
  const historicalHtml = supersededRows.length
    ? `<details class="mt-3"><summary><small>Superseded / excluded items (${supersededRows.length} · historical)</small></summary>${supersededRows.map((d) => `<div class="output"><input type="checkbox" disabled ${d.done ? "checked" : ""} aria-label="Historical ${esc(d.title)}"><div><b>${esc(d.title)}</b><p>${esc(d.description)}</p><small>${esc(d.superseded_reason || "Linked requirement is no longer active.")}${d.done ? " · Completion state retained for restoration" : ""}</small></div></div>`).join("")}</details>`
    : "";
  const statusLabels = {
    confirmed: "Confirmed",
    blocked: "Blocked by conflict",
    proposed: "Proposed",
    pending: "Pending clarification / review",
  };
  return `<section class="checklist"><div class="bar"><h2>Deliverables checklist</h2>${tool("copy-check", "copy", "Copy checklist") + button("new-output", "Add", "plus")}</div>
 ${
   ["confirmed", "blocked", "proposed", "pending"]
     .map((st) => {
       let rows = rowsAll.filter((d) => d.status === st);
       return rows.length
         ? `<h3>${statusLabels[st]}</h3>${rows.map((d) => `<div class="output"><input type="checkbox" aria-label="Complete ${esc(d.title)}" data-done="${d.id}" ${d.done ? "checked" : ""}><div><b>${esc(d.title)}</b>${d.needs_review ? ` <small><b>· Needs review</b></small>` : ""}<p>${esc(d.description)}</p><small>${esc(reqTitleList(d))}${d.manual ? " · Manual item" : ""}${d.review_reason ? " · " + esc(d.review_reason) : ""}</small></div>${tool("edit-output", "pencil", "Edit deliverable", d.id) + tool("remove-output", "trash-2", "Remove deliverable", d.id)}</div>`).join("")}`
         : "";
     })
     .join("") || "<p>No deliverables yet.</p>"
 }${historicalHtml}</section>`;
}
function sectionTools(s) {
  if (s.id === "instruction") {
    return (
      tool("copy-section", "copy", "Copy project instruction", s.id) +
      tool(
        "regen-section",
        "refresh-cw",
        "Compare with latest generated details",
        s.id,
      ) +
      (live() ? tool("rewrite", "sparkles", "Rewrite with AI", s.id) : "") +
      tool(
        "copy-document",
        "files",
        "Copy the full proposal with all sections",
        s.id,
      )
    );
  }
  return (
    tool("copy-section", "copy", "Copy section", s.id) +
    tool("regen-section", "refresh-cw", "Review generated section", s.id) +
    (live() && !["request", "references"].includes(s.id)
      ? tool("rewrite", "sparkles", "Rewrite with AI", s.id)
      : "")
  );
}
function briefView(preview = false, snapshot = null) {
  const view = preview ? "proposal" : briefPane;
  const isSectionUnsynced = (s) =>
    Boolean(
      s &&
        !s.supporting &&
        (s.changed ||
          (Array.isArray(s.pending_fact_updates) && s.pending_fact_updates.length) ||
          (s.draft_diverged && s.id !== "title")),
    );
  const unsyncedSections = (p.brief || []).filter(isSectionUnsynced);
  const hasDraftIssues =
    unsyncedSections.length > 0 ||
    (p.analysis?.requirements || []).some((r) => ["conflicting", "missing", "unclear"].includes(r.status)) ||
    (p.changes || []).some((c) => c.decision === "pending");
  const activeDeliverables = (p.deliverables || []).filter(isDeliverableActive);
  const doneDeliverables = activeDeliverables.filter((d) => d.done).length;
  const noteSectionsCount = (p.brief || []).filter((s) => s.supporting).length;
  const briefStatusLabel = unsyncedSections.length
    ? "Draft — updates pending"
    : hasDraftIssues
      ? "Draft — open details remain"
      : (p.brief || []).length
        ? "All sections synchronized"
        : "Not generated yet";
  const briefSummary = preview
    ? ""
    : `<div class="ws-summary-grid" aria-label="Brief overview">
        <section class="ws-summary-card">
          <div class="ws-card-head">${icon("file-text")}<span>Brief overview</span></div>
          <div class="ws-card-title">${esc(p.title)}</div>
          <div class="ws-card-meta">${p.analysis?.domain ? esc(p.analysis.domain) + " · " : ""}${esc(briefStatusLabel)}</div>
        </section>
        <section class="ws-summary-card">
          <div class="ws-card-head">${icon("list-checks")}<span>Completion summary</span></div>
          <dl class="ws-stats-row">
            <div><dt>Checklist</dt><dd>${doneDeliverables}/${activeDeliverables.length}</dd></div>
            <div><dt>Notes sections</dt><dd>${noteSectionsCount}</dd></div>
            <div><dt>Pending edits</dt><dd>${unsyncedSections.length}</dd></div>
          </dl>
        </section>
      </div>`;
  const toolbar = preview
    ? ""
    : heading(
        "Final brief",
        "Edit any section directly. Draft edits save automatically and stay separate from committed scope until synchronized.",
      ) +
      briefSummary +
      '<div class="brief-switch" role="group" aria-label="Final brief views">' +
      [
        ["proposal", "Proposal", "file-text"],
        ["notes", "Notes & sources", "notebook-text"],
        ["checklist", "Checklist", "list-checks"],
      ]
        .map(
          ([key, name, ico]) =>
            `<button data-act="brief-pane" data-id="${key}" aria-pressed="${view === key}">${icon(ico)}${name}</button>`,
        )
        .join("") +
      "</div>";
  if (view === "checklist")
    return toolbar + '<div class="paper">' + checklist() + "</div>";
  const notes = view === "notes";
  const controls = preview
    ? ""
    : `<div class="actions toolbar brief-toolbar${notes ? " notes-pane-toolbar" : ""}">` +
      (notes
        ? '<div class="toolbar-primary">' +
          button("check-brief", "Check brief", "shield-alert", "", "action tiny blue") +
          button("copy-notes", "Copy notes", "copy") +
          '</div><div class="toolbar-exports">' +
          button("pdf", "PDF with notes", "download") +
          button("docx", "DOCX with notes", "download") +
          "</div>"
        : '<div class="toolbar-primary">' +
          button("check-brief", "Check brief", "shield-alert", "", "action tiny blue") +
          button("preview", "Preview", "eye") +
          button(
            "copy-brief",
            "Copy brief",
            "copy",
            "",
            "action tiny",
            "Copy brief as a single project instruction",
          ) +
          '</div><div class="toolbar-exports">' +
          button("pdf", "PDF", "download") +
          button("docx", "DOCX", "download") +
          "</div>") +
      "</div>";
  const draftBanner =
    unsyncedSections.length && !preview
      ? `<div class="banner warn">Draft saved — ${unsyncedSections.length} section(s) not yet synchronized with committed details (${esc(unsyncedSections.map((s) => s.title).join(", "))}). Review before copying or exporting.</div>`
      : hasDraftIssues && !preview
        ? `<div class="banner">Draft status — pending details or conflicts remain. You can still export this as a marked Draft.</div>`
        : !preview && (p.brief || []).length
          ? `<div class="banner">All sections synchronized.</div>`
          : "";
  const sections = preview && snapshot
    ? snapshot.sections
    : (p.brief || []).filter((s) => !!s.supporting === notes);
  const sectionsHTML = sections
    .map((s) => {
      const hasFactUpdates = !preview && Array.isArray(s.pending_fact_updates) && s.pending_fact_updates.length > 0;
      const isInstruction = s.id === "instruction";
      const instHint =
        isInstruction && !preview
          ? '<p class="brief-section-hint">Single copy-paste paragraph summarizing the agreed brief.</p>'
          : "";
      return `<section class="section${isInstruction ? " section-instruction" : ""}" data-brief-section="${esc(s.id)}"><div class="bar section-head"><h3>${esc(s.title)}</h3>${preview ? "" : `<div class="section-tools">${sectionTools(s)}</div>`}</div>
 ${instHint}
 ${s.previous && !preview && !s.changed ? button("previous-instruction", "Compare previous draft", "git-compare", s.id, "linkish") : ""}
 ${s.changed && !preview ? button("regen-section", "Project updated · Compare (Keep mine / Use updated / Merge)", "git-compare", s.id, "linkish") : ""}
 ${hasFactUpdates ? button("reconcile-section", `Draft saved · Review ${s.pending_fact_updates.length} change(s) (Apply / Keep / Merge)`, "git-compare", s.id, "linkish") : ""}
 ${preview ? '<div class="preserve text-break brief-preview-text">' + esc(s.text) + "</div>" : `<textarea rows="1" data-section="${s.id}" aria-label="${esc(s.title)}">${esc(edits[s.id] ?? s.text)}</textarea>`}</section>`;
    })
    .join("");
  const pendingPreviewHtml =
    preview && snapshot?.pending_decisions?.length
      ? `<section class="section mt-4"><h3>Pending decisions (separate from agreed commitments)</h3><ul>${snapshot.pending_decisions.map((pd) => `<li><b>[${esc(pd.label)}] ${esc(pd.title)}:</b> ${esc(pd.detail || "")}</li>`).join("")}</ul></section>`
      : "";
  const previewExtra = preview ? pendingPreviewHtml + checklist(true) : "";
  const isDraftDoc = preview && snapshot ? snapshot.draft : hasDraftIssues;
  const previewWarnBanner =
    preview && snapshot?.draft
      ? `<div class="banner warn mb-3">DRAFT — ${snapshot.draft_info?.issue_count || 0} open check(s) remain. Pending items are listed separately from agreed commitments.</div>`
      : "";
  return (
    toolbar +
    draftBanner +
    previewWarnBanner +
    controls +
    `<div class="paper brief-paper ${notes ? "notes-pane" : ""}"><div class="paperhead"><img width="22" height="22" src="${assetsHref}images/mark.svg" alt="">BriefReady <small>${notes ? "Project notes" : isDraftDoc ? "Draft project brief" : "Project brief"}</small></div>${sectionsHTML || "<p>There are no supporting notes yet.</p>"}${previewExtra}</div>`
  );
}
