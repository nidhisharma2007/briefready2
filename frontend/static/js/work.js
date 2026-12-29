const draftStore = new Map();
const editStore = new Map();
let activeRequestEpoch = 0;
let lastMutationSeq = 0;
let hintTimer;
let p,
  tab = "request",
  briefPane = "proposal",
  statusInfo,
  projects = [],
  filter = "confirmed",
  allEvidence = [],
  drafts = {},
  edits = {},
  saveTimer,
  saving,
  cy,
  savedGraphView = null,
  graphUserInteracted = false,
  graphFullscreen = false,
  programmaticViewport = false,
  listMode = false,
  graphLayoutMode = "auto",
  focusedNodeId = "",
  openQuestionEditorId = "",
  questionErrors = {},
  requestError = "",
  hiddenReviewProposals = new Set(),
  recorder,
  busy = false,
  modalSubmit,
  lastRenderedProjectId = "",
  lastRenderedTab = "",
  lastRenderedBriefPane = "",
  lastRenderedFilter = "",
  lastProgressValue = null,
  lastProgressProjectId = "",
  progressRaf = 0;
const wsReducedMotion =
  typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : { matches: false };
const dialog = $("#dialog"),
  content = $("#content"),
  live = () => statusInfo.configured.length && statusInfo.mode === "gemini" && !p.demo;
const projectPath = () => "projects/" + p.id;
let lastFocusedEl = null;
let lastFocusedKey = null;
function modal(title, html, submit, wide = false) {
  if (!dialog.open && document.activeElement instanceof HTMLElement) {
    lastFocusedEl = document.activeElement;
    lastFocusedKey =
      lastFocusedEl.dataset?.act
        ? { act: lastFocusedEl.dataset.act, id: lastFocusedEl.dataset.id || "" }
        : null;
  }
  $("#modal-title").textContent = title;
  $("#modal").innerHTML = html;
  modalSubmit = submit;
  dialog.classList.toggle("wide", wide);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  icons();
  dialog.querySelector("textarea,input:not([type=hidden]),button:not([data-act=close])")?.focus();
}
dialog.addEventListener("close", () => {
  if (lastFocusedEl && lastFocusedEl.isConnected) {
    lastFocusedEl.focus();
  } else if (lastFocusedKey?.act) {
    const selector = `[data-act="${CSS.escape(lastFocusedKey.act)}"]${lastFocusedKey.id ? `[data-id="${CSS.escape(lastFocusedKey.id)}"]` : ""}`;
    const fallback = document.querySelector(selector) || $("#content");
    fallback?.focus();
  }
  lastFocusedEl = null;
  lastFocusedKey = null;
});
function form(title, fields, save, label = "Save changes") {
  modal(
    title,
    `<form id="edit-form">${fields}<div class="actions justify-content-end mt-3">${button("close", "Cancel")}<button class="action tiny blue">${label}</button></div></form>`,
    save,
  );
}
const field = (
  key,
  label,
  value = "",
  multi = false,
  limit = 4000,
  optional = false,
) =>
  `<label class="field">${label}${multi ? `<textarea name="${key}" rows="4" maxlength="${limit}" ${optional ? "" : "required"}>${esc(value)}</textarea>` : `<input name="${key}" maxlength="${limit}" value="${esc(value)}" ${optional ? "" : "required"}>`}</label>`;
const select = (key, label, choices, current) =>
  `<label class="field">${label}<select name="${key}">${choices.map(([k, t]) => `<option value="${esc(k)}" ${k === current ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
function activity(text) {
  $("#saved").hidden = !!text;
  $("#progress").hidden = !text;
  $("#task").textContent = text || "";
  $("#workhead").classList.toggle("working", !!text);
}
function showError(e) {
  if (dialog.open) {
    let n = $(".issue", dialog);
    if (!n) {
      n = document.createElement("div");
      n.className = "issue";
      n.role = "alert";
      $("#modal").prepend(n);
    }
    n.textContent = e.message;
    dialog.scrollTop = 0;
  } else notify(e.message, true);
}
async function perform(fn, el) {
  if (busy) return;
  busy = true;
  if (el) el.disabled = true;
  try {
    await fn();
  } catch (e) {
    showError(e);
  } finally {
    busy = false;
    activity();
    if (el) el.disabled = false;
  }
}
const drawerQuery =
  typeof window.matchMedia === "function"
    ? window.matchMedia("(max-width: 1024px)")
    : { matches: false, addEventListener() {}, addListener() {} };
function syncSidebarA11y() {
  const shell = $("#shell");
  const rail = $("#rail");
  const unfold = $("#unfold");
  const railToggle = $("#rail-toggle");
  const isDrawerMode = drawerQuery.matches;
  const drawerOpen = shell.classList.contains("drawer");
  const desktopOpen = !shell.classList.contains("collapsed");
  const isOpen = isDrawerMode ? drawerOpen : desktopOpen;
  if (unfold) {
    unfold.setAttribute("aria-expanded", String(isOpen));
    unfold.setAttribute(
      "aria-label",
      isDrawerMode
        ? drawerOpen ? "Close navigation menu" : "Open navigation menu"
        : desktopOpen ? "Collapse sidebar" : "Expand sidebar",
    );
  }
  if (railToggle) {
    railToggle.setAttribute("aria-expanded", String(isOpen));
    railToggle.setAttribute(
      "aria-label",
      isDrawerMode ? "Close navigation menu" : "Collapse sidebar",
    );
  }
  if (rail) {
    if (isDrawerMode && drawerOpen) {
      rail.setAttribute("role", "dialog");
      rail.setAttribute("aria-modal", "true");
    } else {
      rail.removeAttribute("role");
      rail.removeAttribute("aria-modal");
    }
  }
  document.body.classList.toggle("drawer-open", isDrawerMode && drawerOpen);
}
function closeDrawer(restoreFocus = false) {
  const shell = $("#shell");
  const wasOpen = shell.classList.contains("drawer");
  if (!wasOpen) return;
  shell.classList.remove("drawer");
  syncSidebarA11y();
  if (restoreFocus && drawerQuery.matches) $("#unfold")?.focus();
}
function sidebar() {
  const shell = $("#shell");
  const isDrawerMode = drawerQuery.matches;
  if (isDrawerMode) {
    const opening = !shell.classList.contains("drawer");
    shell.classList.toggle("drawer", opening);
    syncSidebarA11y();
    if (opening) {
      requestAnimationFrame(() => ($("#rail-toggle") || $("#rail button"))?.focus());
    } else {
      $("#unfold")?.focus();
    }
  } else {
    shell.classList.toggle("collapsed");
    syncSidebarA11y();
  }
}
drawerQuery.addEventListener?.("change", () => {
  if (!drawerQuery.matches) $("#shell").classList.remove("drawer");
  syncSidebarA11y();
});
syncSidebarA11y();
function recent() {
  const q = $("#search").value.toLowerCase();
  $("#recents").innerHTML =
    projects
      .filter((x) => x.title.toLowerCase().includes(q))
      .map((x) => {
        const isActive = x.id === p.id;
        return `<button type="button" class="recent${isActive ? " active" : ""}" data-act="open" data-id="${esc(x.id)}" title="${esc(x.title)}"${isActive ? ' aria-current="true"' : ""}>${icon("file")}<span class="recent-label">${esc(x.title)}</span></button>`;
      })
      .join("") || '<small class="recents-empty">No matching projects</small>';
  icons();
}
function saved(text = "Saved") {
  $("#saved").innerHTML =
    icon(text === "Saved" ? "circle-check" : "cloud") + " " + esc(text);
  icons();
}
let statusRefreshPromise = null;
function refreshStatusInBackground() {
  if (statusRefreshPromise) return statusRefreshPromise;
  statusRefreshPromise = api("settings/models")
    .then((next) => {
      if (next && typeof next === "object") {
        statusInfo = next;
        mode();
      }
    })
    .catch(() => {})
    .finally(() => {
      statusRefreshPromise = null;
    });
  return statusRefreshPromise;
}

function mode() {
  const isLive = Boolean(statusInfo.configured.length && statusInfo.mode === "gemini" && !p.demo);
  const provEl = $("#provider");
  if (provEl) {
    if (isLive) {
      provEl.hidden = false;
      provEl.innerHTML = icon("radio") + " Live AI";
    } else {
      // Continue silently in Local rules on ordinary project screens; accurate mode/diagnostics remain in Settings.
      provEl.hidden = true;
      provEl.innerHTML = "";
    }
  }
  $("#mode").innerHTML =
    (p.demo
      ? '<div class="banner">Demo Mode — Example data. Live AI analysis is not connected.</div>'
      : "") +
    (p.dirty && p.analysis && tab !== "request"
      ? '<div class="banner warn">Request changed since analysis. ' +
        button("go", "Review request", "", "request", "linkish") +
        "</div>"
      : "");
}
function notifyChange(res, fallbackMsg = "Updated") {
  const lc = res?.last_change;
  if (lc?.history_id && !lc.redo_available) {
    notify(lc.summary || fallbackMsg, false, {
      label: "Undo",
      onClick: () => perform(() => action("undo-entry", lc.history_id)),
    });
  } else if (lc?.history_id && lc.redo_available) {
    notify(lc.summary || fallbackMsg, false, {
      label: "Redo",
      onClick: () => perform(() => action("redo-entry", lc.history_id)),
    });
  } else {
    notify(fallbackMsg);
  }
}
function triggerClassAnimation(el, className) {
  if (!el || wsReducedMotion.matches) return;
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
}
function animateReadinessProgress() {
  const bar = $("#insights progress");
  if (!bar) return;
  const target = Number(bar.getAttribute("value")) || 0;
  if (progressRaf) {
    cancelAnimationFrame(progressRaf);
    progressRaf = 0;
  }
  const sameProject = lastProgressProjectId === p.id;
  const from = sameProject && lastProgressValue !== null ? lastProgressValue : target;
  lastProgressProjectId = p.id;
  lastProgressValue = target;
  if (wsReducedMotion.matches || from === target) {
    bar.value = target;
    return;
  }
  const start = performance.now();
  const duration = 380;
  bar.value = from;
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    bar.value = from + (target - from) * eased;
    if (t < 1 && bar.isConnected) {
      progressRaf = requestAnimationFrame(tick);
    } else {
      bar.value = target;
      progressRaf = 0;
    }
  };
  progressRaf = requestAnimationFrame(tick);
}
function render() {
  if (cy) {
    cy.destroy();
    cy = null;
  }
  const projectChanged = lastRenderedProjectId !== p.id;
  const tabChanged = lastRenderedTab !== tab;
  const paneChanged = tab === "brief" && lastRenderedBriefPane !== briefPane;
  const filterChanged = tab === "review" && !tabChanged && !projectChanged && lastRenderedFilter !== filter;
  allEvidence = [];
  $("#name").textContent = p.title;
  mode();
  for (const b of $$("#steps button"))
    b.setAttribute("aria-current", b.dataset.id === tab ? "page" : "false");
  content.innerHTML =
    tab !== "request" && !p.analysis
      ? `<div class="panel empty"><h2>Start with the request</h2><p>Analyse your notes to unlock this step. You can generate a brief with open questions.</p>${button("go", "Go to request", "arrow-left", "request", "action blue")}</div>`
      : {
          request: requestView,
          review: reviewView,
          relationships: graphView,
          clarify: clarifyView,
          brief: briefView,
        }[tab]();
  renderInsights();
  animateReadinessProgress();
  if (projectChanged || tabChanged || paneChanged) {
    triggerClassAnimation(content, "br-view-enter");
    if (projectChanged || tabChanged) {
      triggerClassAnimation($("#insights"), "br-fade-enter");
    }
  } else if (filterChanged && !wsReducedMotion.matches) {
    // content.innerHTML was just replaced, so adding the class starts the animation without forced reflows.
    for (const card of $$(".req, .empty", content)) {
      card.classList.add("br-list-enter");
    }
  }
  lastRenderedProjectId = p.id;
  lastRenderedTab = tab;
  lastRenderedBriefPane = briefPane;
  lastRenderedFilter = filter;
  if (tab === "relationships" && p.analysis) {
    graph();
    $("#edge-filter").onchange = () => {
      savedGraphView = null;
      graphUserInteracted = false;
      graph();
    };
    $("#find-node").oninput = () => {
      savedGraphView = null;
      graphUserInteracted = false;
      graph();
    };
    const layoutEl = $("#graph-layout");
    if (layoutEl) {
      layoutEl.onchange = () => {
        graphLayoutMode = layoutEl.value || "auto";
        savedGraphView = null;
        graphUserInteracted = false;
        graph();
      };
    }
  }
  if (tab === "brief") $$("textarea[data-section]").forEach(resize);
  const thread = $(".thread");
  if (thread) thread.scrollTop = thread.scrollHeight;
  const index = projects.findIndex((x) => x.id === p.id);
  if (index !== -1) projects[index].title = p.title;
  recent();
  saved(syncStatusLabel());
}
const getUnsyncedBriefSections = (includeSupporting = false) =>
  (p?.brief || []).filter(
    (s) =>
      (includeSupporting || !s.supporting) &&
      (s.changed ||
        (Array.isArray(s.pending_fact_updates) && s.pending_fact_updates.length) ||
        (s.draft_diverged && s.id !== "title")),
  );
const syncStatusLabel = () => {
  if (Object.keys(edits || {}).length) return "Saving…";
  if ((p?.brief || []).length && getUnsyncedBriefSections(false).length > 0) return "Draft saved";
  return (p?.brief || []).length ? "All sections synchronized" : "Saved";
};
const toSinglePara = (txt) =>
  String(txt || "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
let exportInFlight = false;
function workspacePath() {
  const suffix = p.id + "/" + tab;
  return window.briefReadyCloud ? workspaceHref + "#" + suffix : workspaceHref + "/" + suffix;
}
function workspaceLocation() {
  return window.briefReadyCloud
    ? location.hash.slice(1).split("/")
    : location.pathname.split("/").slice(2);
}
function navigate(next, push = true) {
  if (recorder) throw Error("Stop recording before changing tabs.");
  if (tab !== next) {
    briefPane = "proposal";
    if (graphFullscreen) {
      graphFullscreen = false;
      document.body.classList.remove("graph-fs-open");
    }
  }
  tab = next;
  closeDrawer(false);
  if (push) history.pushState({}, "", workspacePath());
  render();
  window.scrollTo(0, 0);
}
async function openProject(id, options = {}, step = "request", push = true) {
  if (recorder) throw Error("Stop recording first.");
  clearTimeout(saveTimer);
  clearNotice();
  const epoch = ++activeRequestEpoch;
  let next;
  let targetStep = steps.includes(step) ? step : "request";
  let shouldPush = push;
  if (id) {
    try {
      next = await api("projects/" + id);
    } catch (err) {
      if (err?.status !== 404) throw err;
      const existing = (await api("projects")).projects[0]?.id;
      next = existing
        ? await api("projects/" + existing)
        : await api("projects", "POST", options);
      targetStep = next.analysis ? targetStep : "request";
      shouldPush = false;
    }
  } else {
    next = await api("projects", "POST", options);
  }
  const recentList = (await api("projects")).projects;
  if (epoch !== activeRequestEpoch) return;
  projects = recentList;
  p = next;
  briefPane = "proposal";
  if (!draftStore.has(p.id)) draftStore.set(p.id, {});
  if (!editStore.has(p.id)) editStore.set(p.id, {});
  drafts = draftStore.get(p.id);
  openQuestionEditorId = "";
  questionErrors = {};
  requestError = "";
  hiddenReviewProposals = new Set();
  edits = editStore.get(p.id);
  filter = "confirmed";
  listMode = false;
  graphLayoutMode = "auto";
  focusedNodeId = "";
  savedGraphView = null;
  graphUserInteracted = false;
  graphFullscreen = false;
  document.body.classList.remove("graph-fs-open");
  $("#search").value = "";
  navigate(targetStep, shouldPush);
  if (!shouldPush) history.replaceState({}, "", workspacePath());
}
async function boot() {
  statusInfo = await api("settings/models");
  const qs = new URLSearchParams(location.search),
    [id, part] = workspaceLocation();
  let choose = id || undefined;
  const demo = qs.has("demo") || (!id && !qs.has("new") && statusInfo.demo);
  if (!choose && !demo && !qs.has("new"))
    choose = (await api("projects")).projects[0]?.id;
  const opts = { demo };
  if (qs.get("category")) opts.title = qs.get("category");
  await openProject(choose, opts, part || (demo ? "review" : "request"), false);
}
function resize(el) {
  el.style.height = "auto";
  el.style.height = el.scrollHeight + 3 + "px";
}
function openSaveConflictModal(changes, latest) {
  const keys = Object.keys(changes);
  const rowsHtml = keys
    .map((k) => {
      const sec = item(latest.brief || [], k);
      return `<div class="panel mb-2"><small><b>${esc(sec?.title || k)} · Your unsaved draft</b></small><p class="preserve mb-1">${esc(changes[k])}</p><small><b>Latest saved version (v${esc(latest.rev)})</b></small><p class="preserve mb-0">${esc(sec?.text || "")}</p></div>`;
    })
    .join("");
  modal(
    "Newer version saved — compare drafts",
    `<p>A newer revision was saved before your edit could finish. Your unsaved draft is preserved below.</p>${rowsHtml}<div class="actions justify-content-end mt-3">${button("reload-latest-brief", "Use latest saved", "refresh-cw", latest.id, "action tiny")}${button("overwrite-brief-draft", "Retry saving my draft", "save", latest.id, "action tiny blue")}${button("close", "Keep editing")}</div>`,
    null,
    true,
  );
  $("#modal [data-act=reload-latest-brief]")?.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    p = latest;
    for (const k of keys) delete edits[k];
    dialog.close();
    render();
    notify("Loaded latest saved revision");
  });
  $("#modal [data-act=overwrite-brief-draft]")?.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    p = latest;
    dialog.close();
    perform(() => flush().then(() => notify("Changes saved")));
  });
}
async function flush(mode = "draft") {
  clearTimeout(saveTimer);
  if (saving) await saving;
  if (!p || !Object.keys(edits).length) return;
  const targetPid = p.id;
  const targetRev = p.rev;
  const epoch = activeRequestEpoch;
  const targetEdits = edits;
  const changes = { ...edits };
  saving = api("projects/" + targetPid + "/brief", "PATCH", { sections: changes, mode }, targetRev)
    .then((project) => {
      for (const [k, v] of Object.entries(changes)) {
        if (targetEdits[k] === v) delete targetEdits[k];
      }
      if (epoch !== activeRequestEpoch || !p || p.id !== targetPid) return;
      if (typeof project.rev === "number" && project.rev >= p.rev) {
        p = project;
      }
      saved(syncStatusLabel());
      if (tab === "brief" && !Object.keys(edits).length) {
        render();
      }
    })
    .catch(async (e) => {
      if (epoch === activeRequestEpoch && p?.id === targetPid) {
        saved("Retry save");
        if (e?.status === 409) {
          try {
            const latest = await api("projects/" + targetPid);
            if (epoch === activeRequestEpoch && p?.id === targetPid) {
              openSaveConflictModal(changes, latest);
            }
          } catch {
            // Leave draft intact for manual retry.
          }
        }
      }
      throw e;
    })
    .finally(() => (saving = null));
  await saving;
  if (p?.id === targetPid && epoch === activeRequestEpoch && Object.keys(edits).length) {
    await flush(mode);
  }
}
async function mutate(path, body = {}, method = "POST", redraw = true) {
  const targetPid = p.id;
  const epoch = activeRequestEpoch;
  const seq = ++lastMutationSeq;
  let result;
  try {
    result = await api("projects/" + targetPid + path, method, body, p.rev);
  } catch (err) {
    if (err?.status === 404 && (path === "" || path === "/messages" || path === "/analyse" || path === "/assistant")) {
      if (epoch !== activeRequestEpoch) return null;
      const savedDraft = drafts.message || "";
      const savedAssistant = drafts.assistant || "";
      await openProject(null, {}, "request", false);
      if (savedDraft) drafts.message = savedDraft;
      if (savedAssistant) drafts.assistant = savedAssistant;
      render();
      notify("Previous session reset — opened a fresh project.");
      return null;
    }
    throw err;
  }
  if (epoch !== activeRequestEpoch || !p || p.id !== targetPid) {
    return null;
  }
  if (typeof result?.rev === "number" && typeof p.rev === "number" && result.rev < p.rev) {
    return null;
  }
  if (seq < lastMutationSeq && result?.rev === p.rev) {
    return null;
  }
  p = result;
  if (redraw) render();
  if (redraw && !wsReducedMotion.matches) {
    const qMatch = path.match(/^\/questions\/([^/]+)/);
    if (qMatch) {
      triggerClassAnimation(content.querySelector(`[data-qid="${CSS.escape(qMatch[1])}"]`), "br-status-changed");
    } else if (/^\/(requirements|conflicts|changes)\//.test(path)) {
      const selCard = content.querySelector(".filters .filter-chip.selected");
      triggerClassAnimation(selCard, "br-status-changed");
    }
  }
  if (result?.last_change?.history_id && !path.includes("/undo") && !path.includes("/redo")) {
    notifyChange(result);
  }
  return result;
}
const NON_CLIENT_KINDS = new Set(["suggestion", "assistant_question", "assistant"]);
function hasAnalysableContext(project) {
  return (project?.sources || []).some(
    (s) => !s.removed && !s.reply && !NON_CLIENT_KINDS.has(s.kind),
  );
}
function setRequestError(msg = "") {
  requestError = msg;
  const errEl = $("#request-error");
  const compEl = errEl?.previousElementSibling?.classList?.contains("composer")
    ? errEl.previousElementSibling
    : $(".composer");
  const msgEl = $("#message");
  if (errEl) {
    errEl.textContent = msg;
    errEl.hidden = !msg;
  }
  if (compEl) compEl.classList.toggle("has-error", Boolean(msg));
  if (msgEl) {
    if (msg) {
      msgEl.setAttribute("aria-invalid", "true");
      msgEl.setAttribute("aria-describedby", "request-error");
    } else {
      msgEl.removeAttribute("aria-invalid");
      msgEl.removeAttribute("aria-describedby");
    }
  }
}
async function send() {
  let text = drafts.message;
  if (!text?.trim()) {
    setRequestError("Write a message first.");
    const msgEl = $("#message");
    if (msgEl) msgEl.focus();
    return;
  }
  setRequestError("");
  const res = await mutate("/messages", { text }, "POST", false);
  if (res && text === drafts.message) drafts.message = "";
  render();
}
function openSource(s, e = {}, candidateIdx = null) {
  let text = e.page && s.pages?.[e.page - 1] ? s.pages[e.page - 1] : s.text;
  const activeCand =
    candidateIdx !== null && e.candidates?.[candidateIdx] ? e.candidates[candidateIdx] : null;
  const startOff = activeCand ? activeCand.start : e.start;
  const endOff = activeCand ? activeCand.end : e.end;
  const chars = Array.from(text || "");
  let passage =
    startOff != null && endOff != null
      ? esc(chars.slice(0, startOff).join("")) +
        "<mark>" +
        esc(chars.slice(startOff, endOff).join("")) +
        "</mark>" +
        esc(chars.slice(endOff).join(""))
      : esc(text);
  const loc = [
    e.page ? "Page " + e.page : "",
    (activeCand?.paragraph ?? e.paragraph) ? "Para " + (activeCand?.paragraph ?? e.paragraph) : "",
    (activeCand?.line ?? e.line) ? "Line " + (activeCand?.line ?? e.line) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const linkedReq = e._reqId ? item(p.analysis?.requirements || [], e._reqId) : null;
  const verifText = e.ambiguous
    ? "Ambiguous — multiple occurrences"
    : e.verification || "";
  const candButtons =
    e.ambiguous && e.candidates?.length
      ? `<div class="panel mb-3"><b>Select matching occurrence</b><p><small>This quote appears ${e.candidates.length} times. Choose the right passage:</small></p><div class="actions">${e.candidates
          .map(
            (c, i) =>
              `<button type="button" class="chip${(candidateIdx ?? 0) === i ? " selected" : ""}" data-cand-src="${esc(allEvidence.indexOf(e))}" data-cand-idx="${i}">Line ${c.line} · Para ${c.paragraph}</button>`,
          )
          .join("")}</div></div>`
      : "";
  const reqSummary = linkedReq
    ? `<div class="panel mb-3"><small><b>Requirement</b> · ${esc(linkedReq.title)} (${esc(linkedReq.status)})${linkedReq.edit_support?.status ? " · Edit check: " + esc(linkedReq.edit_support.status) : ""}</small>${linkedReq.reason ? `<p><small>${esc(linkedReq.reason)}</small></p>` : ""}${linkedReq.edit_support?.reason ? `<p><small><b>Supported vs edited:</b> ${esc(linkedReq.edit_support.reason)}</small></p>` : ""}${linkedReq.original_wording && linkedReq.original_wording !== linkedReq.description ? `<p><small><b>Original quote wording:</b> “${esc(linkedReq.original_wording)}”</small></p>` : ""}</div>`
    : "";
  modal(
    sourceName(s) + (loc ? " · " + loc : ""),
    `<p>${when(s.at)}${s.rev ? " · v" + s.rev : ""}${verifText ? " · " + esc(verifText) : ""}${e.index_unit ? " · " + esc(e.index_unit) : ""}${s.removed ? " · Archived source" : ""}</p>
 ${reqSummary}
 ${candButtons}
 ${s.kind === "image" ? `<img class="source-img" ${window.briefReadyCloud ? "" : 'src="/api/' + projectPath() + '/attachments/' + s.id + '"'} alt="Uploaded visual source"><p>Image interpretation · OCR may contain errors</p>` : ""}
 ${s.filename ? `<a class="action tiny mb-3" ${window.briefReadyCloud ? "" : 'href="/api/' + projectPath() + '/attachments/' + s.id + '"'} download>Download original</a>` : ""}
 <div class="preserve">${passage}</div>`,
  );
  for (const btn of $$("[data-cand-idx]", dialog)) {
    btn.onclick = () => openSource(s, e, Number(btn.dataset.candIdx));
  }
  if (window.briefReadyCloud && s.filename) {
    const download = $("a[download]", dialog);
    const image = $(".source-img", dialog);
    download.textContent = "Loading attachment…";
    requestApi(projectPath() + "/attachments/" + s.id, {
      credentials: "same-origin",
      headers: typeof clientHeaders === "function" ? clientHeaders() : {},
    }).then(async (response) => {
      if (!response.ok) throw Error("Could not load this attachment.");
      const blob = await response.blob();
      if (!dialog.open || !download.isConnected) return;
      const url = URL.createObjectURL(blob);
      if (image) image.src = url;
      download.href = url;
      download.download = s.filename;
      download.textContent = "Download original";
      dialog.addEventListener("close", () => URL.revokeObjectURL(url), {once:true});
    }).catch(showError);
  }
  $("mark", dialog)?.scrollIntoView({ block: "center" });
}
async function copyText(value) {
  if (!value) throw Error("There is nothing to copy yet.");
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
      throw Error("Clipboard API unavailable");
    }
    await navigator.clipboard.writeText(value);
    notify("Copied to clipboard");
    return true;
  } catch {
    modal(
      "Select and copy text",
      '<p><small>Automatic clipboard copy is unavailable in this browser context. Select and copy manually below.</small></p><textarea rows="10" class="w-100">' +
        esc(value) +
        "</textarea>",
    );
    $("textarea", dialog)?.select();
    return false;
  }
}
const checklistText = () =>
  (p.deliverables || [])
    .filter(isDeliverableActive)
    .map(
      (d) =>
        (d.done ? "[x] " : "[ ] ") +
        d.title +
        " (" +
        (d.scope_status || d.status) +
        (d.needs_review ? ", needs review" : "") +
        ") — " +
        d.description,
    )
    .join("\n");
function settings() {
  const s = statusInfo;
  const stateMsg =
    s.configured.length && s.mode === "gemini"
      ? "Live Gemini AI is active. If tokens or quota run out, BriefReady continues directly in Local rules mode."
      : s.configured.length
        ? "Running in Local rules mode. BriefReady checks Gemini again automatically later or when you click Test connection."
        : "Running in Local rules mode. No Gemini API key is configured on this server. Click Test connection to check availability.";
  modal(
    "Connection settings",
    `<p>${esc(stateMsg)}</p>
 ${
   s.configured.length
     ? select(
         "provider",
         "Provider",
         s.configured.map((v) => [v, v]),
         s.provider,
       )
     : ""
 }
 ${button("test", "Test connection", "radio", "", "action blue tiny")}
 ${
   s.models?.length
     ? select(
         "model",
         "Active model",
         s.models.map((v) => [v, v]),
         s.selected,
       ) + button("model", "Use model", "check")
     : ""
 }
 <hr><p>${s.speech ? "Audio transcription configured." : "Speech transcription is not configured."}</p>
 <p>Live analysis, question editing, rewrites and assistant requests use Gemini when available and fall back to Local rules automatically on quota or service errors.</p>
 ${button("demo", "Open a separate demo", "play")}`,
  );
}
let cachedSuggestionsKey = "";
let cachedSuggestions = [];
async function assistant(reuseSuggestions = false) {
  let suggestions = cachedSuggestions;
  const sKey = `${p?.id || ""}:${p?.analysis?.requirements?.length || 0}:${(p?.questions || []).length}:${(p?.deliverables || []).length}`;
  if (!reuseSuggestions || cachedSuggestionsKey !== sKey) {
    try {
      suggestions = (await api(projectPath() + "/assistant/suggestions")).prompts || [];
      cachedSuggestionsKey = sKey;
      cachedSuggestions = suggestions;
    } catch {
      suggestions = ["Summarize this project", "What information is missing?"];
    }
  }
  const historyHtml = (p.assistant || [])
    .map((row) => {
      const refsHtml = (row.references || [])
        .map((ref) => {
          if (ref.kind === "evidence" && ref.source) {
            const idx = allEvidence.push({ source: ref.source, quote: ref.quote || "", line: ref.line, paragraph: ref.paragraph, _reqId: ref.req_id || "" }) - 1;
            return button("source", ref.label || "Evidence", "quote", String(idx), "chip");
          }
          if (ref.kind === "requirement" && ref.req_id) {
            return button("node", ref.label || "Requirement", "link", ref.req_id, "chip");
          }
          if (ref.kind === "question") {
            return button("open-question-close", ref.label || "Question", "messages-square", ref.q_id || "", "chip");
          }
          return "";
        })
        .filter(Boolean)
        .join("");
      const hintBtn = row.proposal_hint
        ? `<div class="actions mt-2">${button("propose-from-assistant", row.proposal_hint.label || "Open Client clarification", "arrow-right", row.proposal_hint.suggested_text || "", "action tiny blue")}</div>`
        : "";
      const revTag = typeof row.checked_rev === "number" ? ` <small class="muted">· rev v${esc(row.checked_rev)}</small>` : "";
      return `<article class="panel mb-2"><b>${esc(row.text)}</b>${revTag}<p class="preserve mb-1">${esc(row.answer)}</p>${row.details ? `<details class="mb-1"><summary><small>Show details</small></summary><p class="preserve"><small>${esc(row.details)}</small></p></details>` : ""}${refsHtml ? `<div class="actions mt-1">${refsHtml}</div>` : ""}${hintBtn}</article>`;
    })
    .join("");
  const suggHtml = suggestions.length
    ? `<div class="actions mb-2">${suggestions.map((s) => button("assistant-suggest", s, "sparkles", s, "chip")).join("")}</div>`
    : "";
  modal(
    "Project Assistant (Read-only)",
    `<p><small>${live() ? "Gemini may receive active project context while live mode is active." : "Local guidance grounded strictly in this project."} This assistant is read-only and never modifies approved project state.</small></p>
 ${suggHtml}
 <section class="chat">${historyHtml || "<p><small>Ask about summaries, confirmed scope with proof, conflicts, dependencies, recent changes, or developer handover.</small></p>"}</section>
 <form id="edit-form">${field("text", "Ask about this project", drafts.assistant || "", true, 2000)}<button class="action blue tiny">Ask assistant</button></form>`,
    async (values) => {
      activity("Working…");
      const wasLive = live();
      await mutate("/assistant", { text: values.text, tab }, "POST", false);
      if (wasLive) refreshStatusInBackground();
      drafts.assistant = "";
      await assistant(true);
      return true;
    },
    true,
  );
  const chat = $(".chat", dialog);
  if (chat) chat.scrollTop = chat.scrollHeight;
  const ta = $("textarea", dialog);
  if (ta) ta.oninput = (e) => (drafts.assistant = e.target.value);
}
async function upload(files, reply) {
  const allowedExts = new Set(
    (statusInfo?.attachments || [".txt", ".md", ".pdf", ".docx"]).map((x) =>
      String(x).toLowerCase().replace(/^\./, ""),
    ),
  );
  const maxMb = Number(statusInfo?.max_mb || 15);
  const maxBytes = maxMb * 1024 * 1024;
  const errors = [];
  let uploadedCount = 0;
  for (const file of files) {
    const rawName = String(file?.name || "file");
    const ext = rawName.includes(".") ? rawName.split(".").pop().toLowerCase() : "";
    if (!allowedExts.has(ext)) {
      errors.push(`${rawName}: unsupported file type (.${ext || "unknown"}). Use TXT, MD, text-based PDF, or DOCX.`);
      continue;
    }
    if (!file.size || file.size <= 0) {
      errors.push(`${rawName}: file is empty.`);
      continue;
    }
    if (file.size > maxBytes) {
      errors.push(`${rawName}: exceeds the ${maxMb} MB file size limit.`);
      continue;
    }
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("reply", String(reply));
      activity(`Uploading ${rawName}…`);
      await mutate("/attachments", body);
      uploadedCount++;
    } catch (err) {
      errors.push(`${rawName}: ${err?.message || "upload failed"}`);
    }
  }
  if (errors.length) {
    const prefix = uploadedCount > 0 ? `Uploaded ${uploadedCount} file(s). Skipped: ` : "";
    notify(prefix + errors.join(" · "), true);
  }
}
async function record(id) {
  if (recorder) {
    recorder.stop();
    return;
  }
  if (!navigator.mediaDevices || !window.MediaRecorder)
    throw Error(
      "Recording requires HTTPS or a local browser with microphone support.",
    );
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let chunks = [];
  recorder = new MediaRecorder(stream);
  const recording = recorder;
  recording.ondataavailable = (e) => chunks.push(e.data);
  const timer = setTimeout(() => {
    if (recording.state === "recording") recording.stop();
  }, 180000);
  recording.onstop = async () => {
    clearTimeout(timer);
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    render();
    const ctx = new AudioContext({ sampleRate: 16000 });
    try {
      const data = await ctx.decodeAudioData(
        await new Blob(chunks).arrayBuffer(),
      );
      const pcm = data.getChannelData(0),
        buf = new ArrayBuffer(44 + pcm.length * 2),
        v = new DataView(buf);
      const str = (o, s) =>
        [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
      const u = (o, x) => v.setUint32(o, x, true);
      str(0, "RIFF");
      u(4, buf.byteLength - 8);
      str(8, "WAVEfmt ");
      u(16, 16);
      u(20, 65537);
      u(24, data.sampleRate);
      u(28, data.sampleRate * 2);
      u(32, 1048578);
      str(36, "data");
      u(40, pcm.length * 2);
      pcm.forEach((n, i) =>
        v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, n)) * 32767, true),
      );
      await perform(() =>
        upload(
          [new File([buf], "voice.wav", { type: "audio/wav" })],
          id === "reply",
        ),
      );
    } catch {
      notify("Unable to process recording. Try uploading an audio file.", true);
    } finally {
      ctx.close();
    }
  };
  recording.start();
  render();
  notify("Recording · Press stop to transcribe");
}
function safeScrollTo(left, top) {
  try {
    window.scrollTo({ left, top, behavior: "auto" });
  } catch {
    window.scrollTo(left, top);
  }
}
async function action(act, id, el = null) {
  if (act === "close") {
    dialog.close();
    return;
  }
  if (act === "sidebar") {
    sidebar();
    return;
  }
  if (act === "retry") {
    await boot();
    return;
  }
  if (!p) return;
  // Write on the click itself so browsers retain clipboard permission during an autosave.
  if (act === "copy-brief" || act === "copy-section") {
    const key = act === "copy-brief" ? "instruction" : id;
    const hasPendingEdits = Object.keys(edits).length > 0;
    const unsynced = getUnsyncedBriefSections(false);
    const sec = item(p.brief || [], key);
    if (act === "copy-brief" && (hasPendingEdits || unsynced.length > 0)) {
      await flush("explicit");
      const unsyncedAfter = getUnsyncedBriefSections(false);
      const instrAfter = item(p.brief || [], "instruction");
      if (unsyncedAfter.length > 0) {
        const first = unsyncedAfter[0];
        const firstHasFact = Array.isArray(first.pending_fact_updates) && first.pending_fact_updates.length > 0;
        modal(
          "Unsynchronized draft edits before copying brief",
          `<p>The following section(s) differ from committed details or Final Project Instruction:</p>
           <ul>${unsyncedAfter.map((s) => `<li><b>${esc(s.title)}</b></li>`).join("")}</ul>
           <div class="panel mb-2"><small><b>Current instruction draft (single paragraph)</b></small><p class="preserve">${esc(toSinglePara(instrAfter?.text || ""))}</p></div>
           <div class="panel mb-3"><small><b>Synchronized generated instruction (single paragraph)</b></small><p class="preserve">${esc(toSinglePara(instrAfter?.generated || ""))}</p></div>
           <div class="actions">${button("copy-choice-mine", "Copy current draft", "copy", "instruction", "action tiny")}${button("copy-choice-updated", "Use synchronized & copy", "check", "instruction", "action tiny blue")}${button(firstHasFact ? "reconcile-section" : "regen-section", "Review " + first.title, "git-compare", first.id, "action tiny")}${button("close", "Cancel")}</div>`,
        );
        return;
      }
      await copyText(toSinglePara(instrAfter?.text || sec?.text || ""));
      return;
    }
    const rawVal = edits[key] ?? sec?.text ?? "";
    await copyText(act === "copy-brief" ? toSinglePara(rawVal) : rawVal);
    await flush("explicit");
    return;
  }
  await flush("explicit");
  const req = p.analysis?.requirements || [],
    q = item(p.questions, id);
  const change = (path, data) => mutate(path, data, "PATCH");
  switch (act) {
    case "go":
      navigate(id);
      break;
    case "open":
      await openProject(id);
      break;
    case "new":
    case "demo":
      dialog.close();
      await openProject(
        null,
        { demo: act === "demo" },
        act === "demo" ? "review" : "request",
      );
      break;
    case "rename":
      form(
        "Rename project",
        field("title", "Project name", p.title, false, 100),
        (v) => change("", v),
      );
      break;
    case "delete":
      form(
        "Delete project?",
        `<p>This permanently deletes “${esc(p.title)}”, its history and all its attachments.</p>`,
        async () => {
          await api(projectPath(), "DELETE", {}, p.rev);
          draftStore.delete(p.id);
          editStore.delete(p.id);
          await openProject(projects.find((v) => v.id !== p.id)?.id);
        },
        "Delete project",
      );
      break;
    case "open-history-entry":
    case "history": {
      const highlightId = act === "open-history-entry" ? id : "";
      const nameOf = (rid) =>
        item(p.analysis?.requirements || [], rid)?.title ||
        item(p.deliverables || [], rid)?.title ||
        item(p.brief || [], String(rid || "").replace(/^brief:/, ""))?.title ||
        "";
      const rows = (p.history || [])
        .map((h) => {
          const affectedNames = (h.affected || []).map(nameOf).filter(Boolean).join(", ");
          const statusLabel = h.decision_status ? ` · ${h.decision_status}` : "";
          const undoneTag = h.undone ? " · undone" : "";
          const isHighlighted = highlightId && h.id === highlightId;
          const canUndo =
            !h.undone &&
            h.type !== "undo" &&
            h.type !== "redo" &&
            h.type !== "analysis" &&
            h.type !== "reject";
          const canRedo = h.type === "undo" && !h.redone;
          const undoLabel =
            h.type === "conflict_resolution" && h.decision_status === "resolved"
              ? "Undo & reopen conflict"
              : "Undo";
          const actBtn = canUndo
            ? button("undo-entry", undoLabel, "undo-2", h.id, "action tiny")
            : canRedo
              ? button("redo-entry", "Redo / Reapply", "redo-2", h.id, "action tiny blue")
              : "";
          const titleDisplay = h.requirement_title || nameOf(h.requirement) || "Project update";
          return `<article class="req panel${isHighlighted ? " active" : ""}" data-hid="${esc(h.id)}"><small>${when(h.at)} · ${esc(h.type.replace(/_/g, " "))}${esc(statusLabel)}${esc(undoneTag)}</small><h3>${esc(titleDisplay)}</h3><p>${esc(h.reason)}</p>${affectedNames ? `<p><small><b>Affected</b> · ${esc(affectedNames)}</small></p>` : ""}<p><b>Before</b> · ${esc(h.before?.description || h.before?.status || "Not specified")}${h.before?.status && h.before?.description ? " (" + esc(h.before.status) + ")" : ""}</p><p><b>After</b> · ${esc(h.after?.description || h.after?.status || "")}${h.after?.status && h.after?.description ? " (" + esc(h.after.status) + ")" : ""}</p>${sourceButtons(h.source)}<div class="actions mt-2">${actBtn}</div></article>`;
        })
        .join("");
      modal(
        "Change history",
        rows || "<p>Edits, approved replies, answers, and reversals will appear here.</p>",
        null,
        true,
      );
      if (highlightId) {
        setTimeout(() => {
          $("#modal [data-hid=\"" + CSS.escape(highlightId) + "\"]")?.scrollIntoView({ block: "center" });
        }, 40);
      }
      break;
    }
    case "undo-entry": {
      const targetId = id;
      try {
        const res = await mutate("/history/" + targetId + "/undo", {}, "POST");
        if (res) {
          if (dialog.open) dialog.close();
          notifyChange(res, "Change undone");
        }
      } catch (err) {
        if (err?.code === "FIELD_CONFLICT" && Array.isArray(err.details?.conflicts) && err.details.conflicts.length) {
          const rowsHtml = err.details.conflicts
            .map(
              (c) =>
                `<div class="panel mb-2"><small><b>Field: ${esc(c.field)}</b></small><p><b>Current value:</b> ${esc(String(c.current || "Not set"))}</p><p><b>Set by this change:</b> ${esc(String(c.entry_after || "Not set"))}</p><p><b>Would restore to:</b> ${esc(String(c.entry_before || "Not set"))}</p></div>`,
            )
            .join("");
          form(
            "Field changed after this decision",
            `<p>The same field was edited later. Review the comparison before undoing. Unrelated changes will be preserved.</p>${rowsHtml}`,
            async () => {
              const res = await mutate("/history/" + targetId + "/undo", { confirm_overwrite: true }, "POST");
              if (res) notifyChange(res, "Change undone");
            },
            "Confirm undo",
          );
          break;
        }
        throw err;
      }
      break;
    }
    case "redo-entry": {
      const targetId = id;
      try {
        const res = await mutate("/history/" + targetId + "/redo", {}, "POST");
        if (res) {
          if (dialog.open) dialog.close();
          notifyChange(res, "Change reapplied");
        }
      } catch (err) {
        if (err?.code === "FIELD_CONFLICT" && Array.isArray(err.details?.conflicts) && err.details.conflicts.length) {
          const rowsHtml = err.details.conflicts
            .map(
              (c) =>
                `<div class="panel mb-2"><small><b>Field: ${esc(c.field)}</b></small><p><b>Current value:</b> ${esc(String(c.current || "Not set"))}</p><p><b>Would reapply:</b> ${esc(String(c.entry_before || "Not set"))}</p></div>`,
            )
            .join("");
          form(
            "Field changed after undo",
            `<p>This field was modified after being undone. Review the comparison before reapplying.</p>${rowsHtml}`,
            async () => {
              const res = await mutate("/history/" + targetId + "/redo", { confirm_overwrite: true }, "POST");
              if (res) notifyChange(res, "Change reapplied");
            },
            "Confirm reapply",
          );
          break;
        }
        throw err;
      }
      break;
    }
    case "restore": {
      const h = item(p.history || [], id);
      if (!h) break;
      try {
        await change("/requirements/" + h.requirement, {
          restore: id,
          reason: "Restored previous version",
        });
        dialog.close();
        notify("Version restored");
      } catch (err) {
        if (err?.code === "DEPENDENTS_CONFLICT" && err?.details?.dependents?.length) {
          const itemsHtml = err.details.dependents
            .map(
              (d) =>
                `<li><b>${esc(d.title)}</b> · ${esc(d.type)} (${when(d.at)}) — ${esc(d.reason)}</li>`,
            )
            .join("");
          form(
            "Dependent changes found",
            `<p>Restoring this earlier version may overwrite or affect later changes:</p><ul>${itemsHtml}</ul><p>A new restore event will be added to history without deleting earlier entries.</p>`,
            async () => {
              await change("/requirements/" + h.requirement, {
                restore: id,
                reason: "Restored previous version after reviewing dependent changes",
                confirm_overwrite: true,
              });
              notify("Version restored");
            },
            "Confirm restore",
          );
          break;
        }
        throw err;
      }
      break;
    }
    case "settings":
      statusInfo = await api("settings/models");
      settings();
      break;
    case "test":
    case "model":
      activity("Verifying connection…");
      statusInfo = await api(
        "settings/" + (act === "test" ? "test-connection" : "models"),
        "POST",
        {
          provider:
            act === "test"
              ? $("select[name=provider]")?.value || statusInfo.provider
              : statusInfo.provider,
          model: act === "model" ? $("select[name=model]")?.value || "" : "",
        },
      );
      render();
      settings();
      $("#modal").insertAdjacentHTML(
        "afterbegin",
        statusInfo.test_ok === true || (statusInfo.test_ok === undefined && statusInfo.mode === "gemini")
          ? '<b class="confirmed">Connection verified</b>'
          : `<b>${esc(statusInfo.test_reason || "Local rules mode active.")}</b>`,
      );
      break;
    case "assistant":
      await assistant();
      break;
    case "assistant-suggest":
      drafts.assistant = id;
      if ($("textarea[name=text]", dialog)) {
        $("textarea[name=text]", dialog).value = id;
        $("textarea[name=text]", dialog).focus();
      }
      break;
    case "propose-from-assistant":
      drafts.reply = id;
      dialog.close();
      navigate("clarify");
      notify("Drafted in Client clarification — review before submitting.");
      break;
    case "copy-choice-mine": {
      const sec = item(p.brief || [], id);
      if (sec) {
        const val = edits[id] ?? sec.text;
        await copyText(id === "instruction" ? toSinglePara(val) : val);
      }
      dialog.close();
      break;
    }
    case "copy-choice-updated": {
      const sec = item(p.brief || [], id);
      if (sec) {
        const val = sec.generated || sec.text;
        await copyText(id === "instruction" ? toSinglePara(val) : val);
        delete edits[id];
        await change("/brief", { sections: { [id]: null } });
      }
      dialog.close();
      break;
    }
    case "reconcile-section": {
      const sec = item(p.brief || [], id);
      if (!sec) break;
      const updates = Array.isArray(sec.pending_fact_updates) ? sec.pending_fact_updates : [];
      const rowsHtml = updates
        .map((u) => {
          const targetSelect = u.ambiguous && Array.isArray(u.candidate_ids)
            ? `<div class="mt-1"><small><b>Choose which requirement to update:</b></small><select name="target_${esc(u.id)}" class="form-select form-select-sm mt-1"><option value="">Select requirement…</option>${u.candidate_ids.map((cid, idx) => `<option value="${esc(cid)}">${esc(u.candidate_labels?.[idx] || cid)}</option>`).join("")}</select></div>`
            : "";
          return `<div class="panel mb-2">
            <small><b>${esc(u.ambiguous ? "Ambiguous match" : u.req_title)}${u.phase ? " · " + esc(u.phase) : ""}${u.role ? " · " + esc(u.role) : ""}</b></small>
            <p class="mb-1"><small><b>Original committed value:</b> ${esc(u.old_value || u.old_desc)}</small></p>
            <p class="mb-1"><small><b>Proposed value (user decision):</b> ${esc(u.new_value || u.proposed_desc)}</small></p>
            <small>${esc(u.reason)} Applying records a user decision and never fabricates a client quote.</small>
            ${targetSelect}
          </div>`;
        })
        .join("");
      modal(
        "Review fact update · " + sec.title,
        `${rowsHtml || `<div class="panel mb-2"><p class="preserve">${esc(sec.text)}</p></div>`}
         <form id="edit-form">
           ${field("merged", "Merge text (optional — edit freely before applying)", edits[id] ?? sec.text, true, 40000, true)}
           <div class="actions justify-content-end mt-2">
             ${button("reconcile-keep", "Keep original", "x", id, "action tiny")}
             ${button("reconcile-apply", "Apply update", "check", id, "action tiny blue")}
             <button class="action tiny">Merge</button>
           </div>
         </form>`,
        async (v) => {
          delete edits[id];
          await mutate("/brief/reconcile", { section_id: id, action: "merge", merged_text: v.merged }, "POST");
          notify("Merged text saved and synchronized");
        },
        true,
      );
      $("#modal [data-act=reconcile-keep]")?.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        perform(async () => {
          delete edits[id];
          await mutate("/brief/reconcile", { section_id: id, action: "keep_original" }, "POST");
          dialog.close();
          notify("Kept original committed details");
        });
      });
      $("#modal [data-act=reconcile-apply]")?.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        perform(async () => {
          const target_req_ids = {};
          for (const u of updates) {
            if (u.ambiguous) {
              const sel = $(`#modal select[name="target_${u.id}"]`);
              if (sel?.value) target_req_ids[u.id] = sel.value;
            }
          }
          delete edits[id];
          await mutate("/brief/reconcile", { section_id: id, action: "apply", target_req_ids }, "POST");
          dialog.close();
          notify("Applied user decision and synchronized sections");
        });
      });
      break;
    }
    case "check-brief": {
      const report = await api(projectPath() + "/brief/check");
      const itemsHtml = report.issues.length
        ? report.issues
            .map((iss) => {
              const secObj = iss.target_section ? item(p.brief || [], iss.target_section) : null;
              const hasFactUpdates = Boolean(secObj && Array.isArray(secObj.pending_fact_updates) && secObj.pending_fact_updates.length);
              const targetBtn = iss.target_question_id
                ? button("open-question-close", iss.action_label || "Open question", "message-square", iss.target_question_id, "linkish")
                : iss.target_section
                  ? button(
                      hasFactUpdates ? "reconcile-section-close" : "regen-section-close",
                      iss.action_label || "Compare section",
                      "git-compare",
                      iss.target_section,
                      "linkish",
                    )
                  : iss.target_pane === "checklist"
                    ? button("brief-pane-close", iss.action_label || "Open checklist", "list-checks", "checklist", "linkish")
                    : iss.target_filter
                      ? button("review-filter-close", iss.action_label || "Review", "arrow-right", iss.target_filter, "linkish")
                      : iss.target_tab === "clarify"
                        ? button("go-close", iss.action_label || "Open clarification", "messages-square", "clarify", "linkish")
                        : "";
              const affectedHtml =
                Array.isArray(iss.affected_values) && iss.affected_values.length
                  ? `<p><small><b>Affected values:</b> ${iss.affected_values.map((v) => esc(v)).join(" · ")}</small></p>`
                  : "";
              const sourcesHtml =
                Array.isArray(iss.sources) && iss.sources.length
                  ? `<p><small><b>Sources:</b> ${iss.sources.map((s) => `“${esc(s.quote || s.label)}”`).join(" · ")}</small></p>`
                  : "";
              const correctionHtml = iss.proposed_correction
                ? `<p><small><b>Proposed fix:</b> ${esc(iss.proposed_correction)}</small></p>`
                : "";
              return `<article class="panel req mb-2"><div class="bar"><div>${badge(iss.severity === "high" ? "conflicting" : iss.severity === "medium" ? "unclear" : "inferred", iss.severity)} <small>${esc(iss.kind.replace(/_/g, " "))}</small></div>${targetBtn}</div><h4>${esc(iss.title)}</h4><p>${esc(iss.detail)}</p>${affectedHtml}${sourcesHtml}${correctionHtml}</article>`;
            })
            .join("")
        : `<p><b>Ready to export.</b> No discrepancies, conflicts, or missing critical details were found.</p>`;
      modal(
        report.draft ? "Check brief · Draft issues found" : "Check brief · Ready",
        `<p>${esc(report.summary)} <small>(Checked rev v${esc(report.checked_rev ?? p.rev ?? 0)})</small></p>${itemsHtml}<div class="actions mt-3">${button("check-brief", "Rerun check", "refresh-cw", "", "action tiny blue")}${button("close", "Close")}</div>`,
        null,
        true,
      );
      break;
    }
    case "reconcile-section-close":
      dialog.close();
      navigate("brief");
      await action("reconcile-section", id);
      break;
    case "regen-section-close":
      dialog.close();
      navigate("brief");
      await action("regen-section", id);
      break;
    case "open-question-close":
      dialog.close();
      navigate("clarify");
      if (id) {
        setTimeout(() => {
          const el = content.querySelector(`[data-qid="${CSS.escape(id)}"]`);
          el?.scrollIntoView({ block: "center", behavior: "smooth" });
        }, 60);
      }
      break;
    case "brief-pane-close":
      dialog.close();
      briefPane = id;
      navigate("brief");
      break;
    case "review-filter-close":
      dialog.close();
      if (id && labels[id]) filter = id;
      navigate("review");
      break;
    case "go-close":
      dialog.close();
      navigate(id);
      break;
    case "send":
      await send();
      break;
    case "upload":
      $("#files").accept =
        ".txt,.md,.pdf,.docx" +
        (statusInfo.vision && !p.demo ? ",.png,.jpg,.jpeg,.webp" : "") +
        (statusInfo.speech && !p.demo ? ",.wav,.mp3,.m4a" : "");
      $("#files").dataset.target = id;
      $("#files").click();
      break;
    case "remove":
      await mutate("/attachments/" + id, {}, "DELETE");
      break;
    case "record":
      await record(id);
      break;
    case "file": {
      const s = item(p.sources || [], id);
      if (s) openSource(s);
      break;
    }
    case "source": {
      const e = allEvidence[id];
      const s = e ? item(p.sources || [], e.source) : null;
      if (s) openSource(s, e);
      break;
    }
    case "draft-answer":
      $("#message").focus();
      $("#message").setRangeText(
        "\n" + id + " · ",
        $("#message").value.length,
        $("#message").value.length,
        "end",
      );
      $("#message").dispatchEvent(new Event("input", { bubbles: true }));
      break;
    case "draft-dismiss":
      drafts.hidden = [...(drafts.hidden || []), id];
      showHint();
      break;
    case "add-hint": {
      const h = item(p.hints || [], id);
      if (!h) break;
      await mutate("/messages", {
        text: h.text,
        suggestion: true,
      });
      break;
    }
    case "dismiss":
      await change("", { dismiss: id });
      break;
    case "answer": {
      const h = item(p.hints || [], id);
      if (!h) break;
      form(
        "Answer a suggestion",
        field("text", esc(h.text), "", true),
        async (v) => {
          await mutate("/messages", { text: v.text, hint: id });
        },
        "Add answer",
      );
      break;
    }
    case "analyse": {
      const draftMsg = drafts.message || "";
      if (!draftMsg.trim() && !hasAnalysableContext(p)) {
        setRequestError("Add a project request or attachment first.");
        const msgEl = $("#message");
        if (msgEl) msgEl.focus();
        break;
      }
      setRequestError("");
      if (draftMsg.trim()) {
        await send();
      }
      activity("Analysing…");
      const wasLive = live();
      const res = await mutate("/analyse", {}, "POST", false);
      if (!res) break;
      if (wasLive) refreshStatusInBackground();
      filter = p.analysis?.requirements?.some((r) => r.status === "confirmed")
        ? "confirmed"
        : p.analysis?.requirements?.[0]?.status || "confirmed";
      navigate("review");
      break;
    }
    case "filter":
      filter = id;
      render();
      break;
    case "review-filter":
      if (id && labels[id]) filter = id;
      navigate("review");
      break;
    case "readiness-jump": {
      let target = {};
      try {
        target = JSON.parse(id || "{}");
      } catch {
        target = {};
      }
      if (target.tab === "clarify") {
        navigate("clarify");
        if (target.question_id) {
          setTimeout(() => {
            const el = content.querySelector(`[data-qid="${CSS.escape(target.question_id)}"]`);
            el?.scrollIntoView({ block: "center", behavior: "smooth" });
          }, 60);
        }
      } else if (target.tab === "brief") {
        navigate("brief");
      } else {
        if (target.filter && labels[target.filter]) filter = target.filter;
        navigate("review");
        if (target.req_id) {
          setTimeout(() => {
            const el = content.querySelector(`[data-reqid="${CSS.escape(target.req_id)}"]`);
            el?.scrollIntoView({ block: "center", behavior: "smooth" });
          }, 60);
        }
      }
      break;
    }
    case "edit-req": {
      const r = item(req, id);
      if (!r) break;
      const rels = (p.analysis?.relationships || []).filter((e) => e.source === id || e.target === id);
      const linkedReqs = [
        ...new Set(rels.flatMap((e) => [e.source, e.target]).filter((x) => x !== id)),
      ]
        .map((x) => item(nodes(), x)?.title)
        .filter(Boolean);
      const linkedDelivs = (p.deliverables || []).filter((d) => d.related === id).map((d) => d.title);
      const linkedQs = (p.questions || []).filter((q) => q.status === "open" && q.related === id).length;
      const impactSummary =
        linkedReqs.length || linkedDelivs.length || linkedQs
          ? `<div class="panel mb-3"><small><b>Impact preview</b> · Changes may affect ${linkedReqs.length ? esc(linkedReqs.join(", ")) : "no other requirements"}${linkedDelivs.length ? ` · Deliverables: ${esc(linkedDelivs.join(", "))}` : ""}${linkedQs ? ` · ${linkedQs} open question(s)` : ""}</small></div>`
          : "";
      form(
        "Edit requirement",
        impactSummary +
          field("title", "Title", r.title, false, 180) +
          field("description", "Description", r.description, true) +
          field("reason", "Change reason", "Edited during review", false, 500),
        (v) => change("/requirements/" + id, v),
      );
      break;
    }
    case "focus-node":
      focusedNodeId = id;
      savedGraphView = null;
      graphUserInteracted = false;
      if (dialog.open) dialog.close();
      navigate("relationships");
      break;
    case "focus-clear":
      focusedNodeId = "";
      savedGraphView = null;
      graphUserInteracted = false;
      render();
      break;
    case "impact": {
      const info = await api(projectPath() + "/requirements/" + id + "/impact");
      const targetReq = item(p.analysis?.requirements || [], id);
      const reqList = info.affected_requirements
        .map((x) => `<li><b>${esc(x.title)}</b> (${esc(x.status)} · ${esc(x.area)})</li>`)
        .join("");
      const delivList = info.affected_deliverables
        .map((d) => `<li><b>${esc(d.title)}</b> (${esc(d.status)}${d.done ? " · done" : ""})</li>`)
        .join("");
      const qList = info.affected_questions
        .map((q) => `<li>${esc(q.text)} <small>(${esc(q.status)} · ${esc(q.priority)})</small></li>`)
        .join("");
      const conflictItems = [...info.prerequisites, ...info.downstream].filter((e) => e.type === "conflict");
      const inferredCount = [...info.prerequisites, ...info.downstream].filter((e) => e.edge_status !== "confirmed").length;
      modal(
        "Impact · " + info.requirement.title,
        `<p><small><b>Preview only</b> — no requirements, links, or deliverables change until you approve or resolve.</small></p>
 <p>${esc(info.summary)} <small>(${info.prerequisites.length} prerequisite${info.prerequisites.length === 1 ? "" : "s"} · ${info.downstream.length} downstream · ${inferredCount} inferred · ${conflictItems.length} conflict${conflictItems.length === 1 ? "" : "s"})</small></p>
 ${info.prerequisites.length ? `<h4>Prerequisites (incoming)</h4><ul>${info.prerequisites.map((e) => `<li><b>${esc(e.title)}</b> · ${esc(EDGE_LABELS[e.type] || e.type)} (${e.edge_status === "confirmed" ? "verified" : "inferred"}) — ${esc(e.reason)}</li>`).join("")}</ul>` : ""}
 ${info.downstream.length ? `<h4>Downstream impacts (outgoing)</h4><ul>${info.downstream.map((e) => `<li><b>${esc(e.title)}</b> · ${esc(EDGE_LABELS[e.type] || e.type)} (${e.edge_status === "confirmed" ? "verified" : "inferred"}) — ${esc(e.reason)}</li>`).join("")}</ul>` : ""}
 ${reqList ? `<h4>Affected requirements</h4><ul>${reqList}</ul>` : ""}
 ${delivList ? `<h4>Affected deliverables</h4><ul>${delivList}</ul>` : ""}
 ${qList ? `<h4>Linked questions</h4><ul>${qList}</ul>` : ""}
 ${targetReq?.evidence?.length ? sourceButtons(targetReq.evidence) : ""}
 <div class="actions mt-3">${button("focus-node", "Focus in graph", "focus", id, "action tiny blue")}${targetReq?.status === "conflicting" ? button("resolve-conflict", "Resolve conflict", "git-branch", id, "action tiny") : ""}${button("close", "Close")}</div>`,
      );
      break;
    }
    case "resolve-conflict": {
      const c = item(req, id);
      if (!c || c.status !== "conflicting") break;
      const sideA = c.sides?.a;
      const sideB = c.sides?.b;
      const kindLabel = conflictKindLabel(c);
      const clientSideLabel = (side) => {
        if (!side) return "";
        const desc = String(side.description || "").toLowerCase();
        const title = String(side.title || "Option");
        if (side.status === "excluded" || /\b(?:no|not|without|exclude|nahi|nhi|नहीं)\b/i.test(desc)) {
          return `Exclude ${title.toLowerCase()}`;
        }
        if (/\b(?:prepaid|advance|pay online)\b/i.test(desc)) return "Require online prepayment";
        return `Keep ${title}`;
      };
      const cStatus =
        c.conflict_status === "awaiting_clarification" || c.asked_client
          ? "Awaiting client clarification"
          : c.conflict_status === "resolved"
            ? "Resolved"
            : "Unresolved";
      const recencyA = c.newer_side === "a" ? " (Later)" : c.newer_side === "b" ? " (Earlier)" : "";
      const recencyB = c.newer_side === "b" ? " (Later)" : c.newer_side === "a" ? " (Earlier)" : "";
      const appA = sideA?.approved || c.a_approved ? " · Previously approved" : "";
      const appB = sideB?.approved || c.b_approved ? " · Previously approved" : "";
      const sidesHtml = `<div class="panel mb-3"><small><b>${esc(kindLabel)}</b> · ${esc(cStatus)}</small>${c.incompatibility ? `<p><small>${esc(c.incompatibility)}</small></p>` : ""}${sideA ? `<p class="mb-1"><b>Statement A${esc(recencyA)}:</b> ${esc(sideA.title)} — ${esc(sideA.description)}${esc(appA)}</p>${sourceButtons(sideA.evidence || [], sideA.id || c.id)}` : ""}${sideB ? `<p class="mb-1 mt-2"><b>Statement B${esc(recencyB)}:</b> ${esc(sideB.title)} — ${esc(sideB.description)}${esc(appB)}</p>${sourceButtons(sideB.evidence || [], sideB.id || c.id)}` : ""}</div>`;
      const choicesHtml = `<fieldset class="mb-3"><legend>Choose how to resolve</legend>
 ${sideA ? `<label class="d-block mb-1"><input type="radio" name="action" value="keep_a"> <span data-side-label="a">Keep A${esc(recencyA)} — ${esc(clientSideLabel(sideA))}</span></label>` : ""}
 ${sideB ? `<label class="d-block mb-1"><input type="radio" name="action" value="keep_b"> <span data-side-label="b">Keep B${esc(recencyB)} — ${esc(clientSideLabel(sideB))}</span></label>` : ""}
 ${sideA && sideB ? `<label class="d-block mb-1"><input type="radio" name="action" value="split_context"> Apply to different phases or roles</label>` : ""}
 <label class="d-block mb-1"><input type="radio" name="action" value="custom"> Enter custom resolution</label>
 <label class="d-block mb-1"><input type="radio" name="action" value="ask_client"> Ask client (keep conflict open)</label>
 </fieldset>
 <div id="res-split" hidden>
   <div class="bar"><small><b>Statement A scope</b></small></div>
   ${field("phase_a", "Phase for A (optional)", "", false, 80, true)}
   ${field("role_a", "User role for A (optional)", "", false, 80, true)}
   <div class="bar"><small><b>Statement B scope</b></small></div>
   ${field("phase_b", "Phase for B (optional)", "", false, 80, true)}
   ${field("role_b", "User role for B (optional)", "", false, 80, true)}
 </div>
 <div id="res-custom" hidden>
   ${field("resolution_text", "Agreed resolution", "", true, 2000, true)}
 </div>
 <div id="res-ask" hidden>
   ${field("question", "Question for the client", c.question || `How should we resolve: ${c.title}?`, true, 1000, true)}
 </div>
 ${field("reason", "Decision reason (optional)", "", false, 500, true)}
 <div id="res-preview" class="panel mb-3"></div>`;
      form(
        "Resolve conflict · " + c.title,
        sidesHtml + choicesHtml,
        async (v) => {
          const res = await mutate("/conflicts/" + id + "/resolve", v, "POST");
          if (res) {
            const stillOpen = (res.analysis?.requirements || []).some((r) => r.id === id && r.status === "conflicting");
            notify(
              v.action === "ask_client"
                ? "Question saved; conflict stays open"
                : stillOpen
                  ? "Decision saved; conflict remains open until incompatibility is resolved"
                  : "Conflict resolved",
            );
          }
        },
        "Apply decision",
      );
      let previewSeq = 0;
      let previewTimer = null;
      const modalRev = p.rev;
      const applyBtn = $('button[type="submit"]', dialog);
      if (applyBtn) applyBtn.disabled = true;
      const collectPayload = () => ({
        action: $('input[name="action"]:checked', dialog)?.value || "",
        phase_a: $('[name="phase_a"]', dialog)?.value || "",
        role_a: $('[name="role_a"]', dialog)?.value || "",
        phase_b: $('[name="phase_b"]', dialog)?.value || "",
        role_b: $('[name="role_b"]', dialog)?.value || "",
        resolution_text: $('[name="resolution_text"]', dialog)?.value || "",
        question: $('[name="question"]', dialog)?.value || "",
        reason: $('[name="reason"]', dialog)?.value || "",
      });
      const renderPreview = (data) => {
        const box = $("#res-preview", dialog);
        if (!box) return;
        const labelA = $('[data-side-label="a"]', dialog);
        const labelB = $('[data-side-label="b"]', dialog);
        if (labelA && data.side_a_label) labelA.textContent = `Keep A — ${data.side_a_label}`;
        if (labelB && data.side_b_label) labelB.textContent = `Keep B — ${data.side_b_label}`;
        if (!data.valid) {
          box.innerHTML = `<small><b>Preview</b> · ${esc(data.error || "Complete the required fields to preview impact.")}</small>`;
          return;
        }
        const blocks = [];
        if (data.open_question) {
          blocks.push(`<li><b>Open question:</b> ${esc(data.open_question)}</li>`);
        }
        if (data.remaining_active?.length) {
          blocks.push(`<li><b>Remains active:</b> ${data.remaining_active.map((x) => `${esc(x.title)} — ${esc(x.description)}${x.conditions ? ` (${esc(x.conditions)})` : ""}`).join("; ")}</li>`);
        }
        if (data.becoming_excluded?.length) {
          blocks.push(`<li><b>Becomes excluded:</b> ${data.becoming_excluded.map((x) => esc(x.text || x.title)).join("; ")}</li>`);
        }
        if (data.becoming_superseded?.length) {
          blocks.push(`<li><b>Superseded:</b> ${data.becoming_superseded.map((x) => esc(x.title)).join("; ")}</li>`);
        }
        if (data.needs_clarification?.length) {
          blocks.push(`<li><b>Needs clarification:</b> ${data.needs_clarification.map((x) => `${esc(x.title)} (${esc(x.question)})`).join("; ")}</li>`);
        }
        if (data.deliverable_changes?.length) {
          blocks.push(`<li><b>Deliverables updated:</b> ${data.deliverable_changes.map((d) => `${esc(d.title)}: ${esc(d.from)} → ${esc(d.to)}${d.needs_review ? " (needs review)" : ""}`).join("; ")}</li>`);
        }
        if (data.incompatible_remaining?.length) {
          blocks.push(`<li><b>Still open (incompatible pair remains):</b> ${data.incompatible_remaining.map((m) => esc(m)).join(" ")}</li>`);
        }
        const stateNote = data.kept_open ? "Conflict stays OPEN" : `Conflict resolved · Projected readiness ${data.score_after ?? ""}%`;
        box.innerHTML = `<small><b>Preview of consequences</b> · ${esc(stateNote)}</small>${blocks.length ? `<ul class="mb-0 mt-1"><small>${blocks.join("")}</small></ul>` : ""}`;
      };
      const updatePreview = (immediate = false) => {
        const chosen = $('input[name="action"]:checked', dialog)?.value || "";
        $("#res-split", dialog).hidden = chosen !== "split_context";
        $("#res-custom", dialog).hidden = chosen !== "custom";
        $("#res-ask", dialog).hidden = chosen !== "ask_client";
        if (applyBtn) applyBtn.disabled = !chosen;
        const box = $("#res-preview", dialog);
        if (!chosen) {
          if (box) box.innerHTML = `<small><b>Preview of consequences</b> · Choose an option above to preview its impact.</small>`;
          return;
        }
        if (box) box.innerHTML = `<small><b>Preview of consequences</b> · Calculating…</small>`;
        const seq = ++previewSeq;
        const run = async () => {
          try {
            const data = await api(
              projectPath() + "/conflicts/" + id + "/preview",
              "POST",
              collectPayload(),
            );
            if (seq === previewSeq && dialog.open && p.rev === modalRev) {
              renderPreview(data);
              if (applyBtn) applyBtn.disabled = !data.valid;
            }
          } catch (err) {
            if (seq === previewSeq && dialog.open && box) {
              box.innerHTML = `<small><b>Preview</b> · ${esc(err.message || "Could not load preview.")}</small>`;
            }
          }
        };
        clearTimeout(previewTimer);
        if (immediate) run();
        else previewTimer = setTimeout(run, 180);
      };
      for (const radio of $$('input[name="action"]', dialog)) {
        radio.onchange = () => updatePreview(true);
      }
      for (const inp of $$('input[type="text"], textarea', dialog)) {
        inp.addEventListener("input", () => updatePreview(false));
      }
      updatePreview(true);
      break;
    }
    case "confirm":
    case "keep":
      await change("/requirements/" + id, {
        status: {
          confirm: "confirmed",
          keep: "inferred",
        }[act],
        reason: act === "confirm" ? "Manually confirmed during review" : "Kept as possibility",
      });
      notify("Review saved");
      break;
    case "reject-req": {
      const r = item(req, id);
      if (!r) break;
      form(
        "Reject assumption",
        `<p>Record why “${esc(r.title)}” is being rejected so the reason stays traceable.</p>` +
          field("reason", "Reason for rejecting", "Not needed for this project", false, 500),
        (v) => change("/requirements/" + id, { status: "rejected", reason: v.reason }),
        "Reject item",
      );
      break;
    }
    case "toggle-list":
      listMode = !listMode;
      if (listMode && graphFullscreen) {
        graphFullscreen = false;
        document.body.classList.remove("graph-fs-open");
      }
      render();
      break;
    case "toggle-fullscreen": {
      graphFullscreen = !graphFullscreen;
      document.body.classList.toggle("graph-fs-open", graphFullscreen);
      const panel = $(".graph-panel");
      if (panel) panel.classList.toggle("graph-fullscreen", graphFullscreen);
      const btn = $('[data-act="toggle-fullscreen"]');
      if (btn) {
        btn.setAttribute("aria-pressed", String(graphFullscreen));
        btn.setAttribute("aria-label", graphFullscreen ? "Exit fullscreen" : "Fullscreen graph");
        btn.setAttribute("title", graphFullscreen ? "Exit fullscreen" : "Fullscreen graph");
        btn.innerHTML = icon(graphFullscreen ? "shrink" : "expand");
        icons();
      }
      requestAnimationFrame(() => {
        if (cy) {
          cy.resize();
          if (!graphUserInteracted) fitGraphViewport();
        }
      });
      break;
    }
    case "node":
      nodeInfo(id);
      break;
    case "fit":
      savedGraphView = null;
      graphUserInteracted = false;
      if (cy) fitGraphViewport();
      break;
    case "zoom-in":
    case "zoom-out":
      if (!cy) break;
      graphUserInteracted = true;
      programmaticViewport = true;
      try {
        const nextLevel = Math.min(
          cy.maxZoom(),
          Math.max(cy.minZoom(), cy.zoom() * (act === "zoom-in" ? 1.25 : 0.8)),
        );
        cy.zoom({
          level: nextLevel,
          renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
        });
        savedGraphView = { zoom: cy.zoom(), pan: cy.pan() };
      } finally {
        programmaticViewport = false;
      }
      break;
    case "submit-reply": {
      const text = drafts.reply || "";
      activity("Reviewing reply…");
      const wasLive = live();
      try {
        await mutate("/clarifications", { text }, "POST", false);
      } catch (err) {
        if (err.code === "AMBIGUOUS_REPLY" && Array.isArray(err.details?.candidates) && err.details.candidates.length) {
          const choices = err.details.candidates
            .map((cand) => `<div class="panel mb-2"><p>${esc(cand.text)}</p>${button("pick-ambiguous-q", "Apply to this question", "check", cand.id, "action tiny blue")}</div>`)
            .join("");
          modal(
            "Which question does this reply answer?",
            `<p>${esc(err.message)}</p><p><small>Your reply: “${esc(text)}”</small></p>${choices}<div class="actions mt-2">${button("close", "Cancel")}</div>`,
          );
          break;
        }
        throw err;
      }
      if (wasLive) refreshStatusInBackground();
      if (drafts.reply === text) drafts.reply = "";
      render();
      $("#proposals")?.scrollIntoView({ block: "start" });
      break;
    }
    case "pick-ambiguous-q": {
      const text = drafts.reply || "";
      if (!text.trim()) {
        dialog.close();
        break;
      }
      dialog.close();
      activity("Reviewing reply…");
      const wasLive = live();
      const res = await api(projectPath() + "/questions/" + id + "/answer", "POST", { text });
      p = res;
      if (wasLive) refreshStatusInBackground();
      if (drafts.reply === text) drafts.reply = "";
      render();
      notify(res.answer_result?.proposal_created ? "Proposal created for selected question" : res.answer_result?.follow_up || "Response recorded");
      break;
    }
    case "open-answer": {
      const prevScrollX = window.scrollX;
      const prevScrollY = window.scrollY;
      openQuestionEditorId = id;
      delete questionErrors[id];
      render();
      safeScrollTo(prevScrollX, prevScrollY);
      requestAnimationFrame(() => {
        const ta = content.querySelector(`textarea[data-answer="${CSS.escape(id)}"]`);
        ta?.focus({ preventScroll: true });
      });
      break;
    }
    case "cancel-answer": {
      const prevScrollX = window.scrollX;
      const prevScrollY = window.scrollY;
      if (openQuestionEditorId === id) openQuestionEditorId = "";
      delete questionErrors[id];
      render();
      safeScrollTo(prevScrollX, prevScrollY);
      requestAnimationFrame(() => {
        const openBtn = content.querySelector(`[data-act="open-answer"][data-id="${CSS.escape(id)}"]`);
        openBtn?.focus({ preventScroll: true });
      });
      break;
    }
    case "save-answer": {
      const prevScrollX = window.scrollX;
      const prevScrollY = window.scrollY;
      const ta = content.querySelector(`textarea[data-answer="${CSS.escape(id)}"]`);
      const text = ta ? ta.value : drafts["q_" + id] || "";
      drafts["q_" + id] = text;
      delete questionErrors[id];
      if (!text.trim()) {
        questionErrors[id] = "Enter an answer before reviewing.";
        render();
        safeScrollTo(prevScrollX, prevScrollY);
        requestAnimationFrame(() => {
          content.querySelector(`textarea[data-answer="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        });
        break;
      }
      const reviewBtn = content.querySelector(`[data-act="save-answer"][data-id="${CSS.escape(id)}"]`);
      if (reviewBtn) {
        reviewBtn.disabled = true;
        reviewBtn.setAttribute("aria-busy", "true");
      }
      activity("Reviewing reply…");
      const wasLive = live();
      try {
        const res = await mutate("/questions/" + id + "/answer", { text: text.trim() }, "POST", false);
        if (!res) break;
        const ansRes = res.answer_result || {};
        delete drafts["q_" + id];
        delete questionErrors[id];
        if (wasLive) refreshStatusInBackground();
        openQuestionEditorId = "";
        render();
        safeScrollTo(prevScrollX, prevScrollY);
        if (ansRes.proposal_created === false) {
          notify(
            ansRes.kind === "partial"
              ? "Saved as partial answer — question remains open for the missing detail."
              : "Saved as pending — question remains open until the required value is provided.",
          );
        } else {
          notify("Proposed update ready for review — approve it to update the brief.");
        }
      } catch (err) {
        // Preserve typed text in drafts["q_" + id] and show error inside this card.
        questionErrors[id] = err.message || "Could not review answer. Please try again.";
        openQuestionEditorId = id;
        render();
        safeScrollTo(prevScrollX, prevScrollY);
        requestAnimationFrame(() => {
          content.querySelector(`textarea[data-answer="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        });
      }
      break;
    }
    case "cancel-review":
      hiddenReviewProposals.add(id);
      render();
      notify("Review paused — proposal remains pending.");
      break;
    case "resume-review":
      hiddenReviewProposals.delete(id);
      render();
      break;
    case "accept":
    case "reject": {
      hiddenReviewProposals.delete(id);
      try {
        const res = await mutate(
          "/changes/" + id + "/" + (act === "accept" ? "approve" : "reject"),
        );
        if (act === "reject") notify("Change rejected");
        else if (res && !res.last_change?.history_id) notify("Project updated");
      } catch (err) {
        if (act === "accept" && err?.code === "CONFLICT" && err?.details?.stale) {
          const d = err.details;
          modal(
            "Proposal is out of date",
            `<p>${esc(err.message)}</p>` +
              `<div class="panel mb-2"><small class="muted">When proposal was created</small><p>${esc(d.expected_before?.description || "Not present")}</p></div>` +
              `<div class="panel mb-2"><small class="muted">Current committed wording</small><p>${esc(d.current?.description || "Removed")}</p></div>` +
              `<div class="panel mb-3"><small class="muted">Proposed update</small><p>${esc(d.proposed?.description || "")}</p></div>` +
              `<div class="actions justify-content-end">${button("close", "Cancel")}<button type="button" class="action tiny" id="stale-refresh">Reload project</button><button type="button" class="action tiny blue" id="stale-reject">Reject stale proposal</button></div>`,
            null,
          );
          $("#stale-refresh")?.addEventListener("click", () => {
            dialog.close();
            perform(() => openProject(p.id, {}, tab));
          });
          $("#stale-reject")?.addEventListener("click", () => {
            dialog.close();
            perform(async () => {
              await mutate("/changes/" + id + "/reject");
              notify("Stale proposal rejected");
            });
          });
          return;
        }
        throw err;
      }
      break;
    }
    case "edit-change": {
      const c = item(p.changes || [], id);
      if (!c) break;
      form(
        "Edit proposal",
        field("description", "Proposed information", c.description, true),
        async (v) => {
          hiddenReviewProposals.delete(id);
          try {
            return await mutate("/changes/" + id + "/approve", v);
          } catch (err) {
            if (err?.code === "CONFLICT" && err?.details?.stale) {
              const d = err.details;
              modal(
                "Proposal is out of date",
                `<p>${esc(err.message)}</p>` +
                  `<div class="panel mb-2"><small class="muted">When proposal was created</small><p>${esc(d.expected_before?.description || "Not present")}</p></div>` +
                  `<div class="panel mb-2"><small class="muted">Current committed wording</small><p>${esc(d.current?.description || "Removed")}</p></div>` +
                  `<div class="panel mb-3"><small class="muted">Your edited update</small><p>${esc(v.description || d.proposed?.description || "")}</p></div>` +
                  `<div class="actions justify-content-end">${button("close", "Cancel")}<button type="button" class="action tiny" id="stale-refresh">Reload project</button><button type="button" class="action tiny blue" id="stale-reject">Reject stale proposal</button></div>`,
                null,
              );
              $("#stale-refresh")?.addEventListener("click", () => {
                dialog.close();
                perform(() => openProject(p.id, {}, tab));
              });
              $("#stale-reject")?.addEventListener("click", () => {
                dialog.close();
                perform(async () => {
                  await mutate("/changes/" + id + "/reject");
                  notify("Stale proposal rejected");
                });
              });
              return;
            }
            throw err;
          }
        },
        "Edit and accept",
      );
      break;
    }
    case "copy-questions":
      await copyText(
        p.questions
          .filter((q) => q.status !== "removed")
          .map((q) => q.text)
          .join("\n"),
      );
      break;
    case "reopen-all":
      form(
        "Reopen all closed questions",
        "<p>This reopens all answered and manually closed questions for follow-up. All earlier answers, history, and approved decisions will remain preserved.</p>",
        async () => {
          const res = await change("/questions/reopen-all", {});
          notify(
            res?.reopened_count
              ? `Reopened ${res.reopened_count} question(s); history and approvals kept.`
              : "No closed questions to reopen.",
          );
        },
        "Reopen all",
      );
      break;
    case "pick-choice": {
      const choiceText = el?.dataset?.choice || "";
      if (!choiceText || !id) break;
      drafts["q_" + id] = choiceText;
      const ta = content.querySelector(`textarea[data-answer="${CSS.escape(id)}"]`);
      if (ta) {
        ta.value = choiceText;
        ta.focus({ preventScroll: true });
      }
      const saveBtn = content.querySelector(`[data-act="save-answer"][data-id="${CSS.escape(id)}"]`);
      if (saveBtn) saveBtn.disabled = !choiceText.trim();
      break;
    }
    case "copy-q":
      if (q) await copyText(q.text);
      break;
    case "edit-q":
      if (!q) break;
      form(
        "Edit question",
        field("text", "Question", q.text, true, 2000),
        (v) => change("/questions/" + id, v),
      );
      break;
    case "remove-q":
      if (!q) break;
      await change("/questions/" + id, { status: "removed" });
      break;
    case "answered": {
      if (!q) break;
      const isClosed = q.status === "answered" || q.status === "manually_closed";
      if (isClosed) {
        await change("/questions/" + id, { status: "open" });
        notify("Question reopened");
        break;
      }
      const linkedReq = q.related ? item(p.analysis?.requirements || [], q.related) : null;
      const hasApprovedEvidence = Boolean(
        linkedReq && ["confirmed", "excluded"].includes(linkedReq.status) && ((linkedReq.evidence || []).length > 0 || linkedReq.approved),
      );
      if (hasApprovedEvidence) {
        await change("/questions/" + id, { status: "answered" });
        notify("Question marked answered with evidence");
        break;
      }
      form(
        "Confirm manual closure",
        `<p>No approved client answer is linked to this question yet. Marking it <b>Manually closed</b> will <b>not</b> confirm the linked requirement, invent a value, or increase readiness.</p>` +
          field("reason", "Reason for closing manually (optional)", "", false, 300, true),
        async (v) => {
          await change("/questions/" + id, {
            status: "answered",
            confirm_manual: true,
            reason: v.reason || "",
          });
          notify("Question manually closed (requirement still unconfirmed)");
        },
        "Confirm manual close",
      );
      break;
    }
    case "simplify":
    case "regenerate": {
      if (!q) break;
      activity("Updating question…");
      const wasLive = live();
      await change("/questions/" + id, { action: act });
      if (wasLive) refreshStatusInBackground();
      break;
    }
    case "brief-pane":
      briefPane = id;
      render();
      break;
    case "preview": {
      const snapshot = await api(projectPath() + "/export/snapshot" + (briefPane === "notes" ? "?include_notes=1" : ""));
      modal("Document preview", briefView(true, snapshot), null, true);
      break;
    }
    case "copy-document": {
      const unsynced = getUnsyncedBriefSections(false);
      if (unsynced.length && id !== "force" && id !== "generated") {
        const first = unsynced[0];
        const firstHasFact = Array.isArray(first.pending_fact_updates) && first.pending_fact_updates.length > 0;
        modal(
          "Out-of-sync sections before copying",
          `<p>The following manual edit(s) differ from committed details or other sections:</p><ul>${unsynced.map((s) => `<li><b>${esc(s.title)}</b></li>`).join("")}</ul><div class="actions">${button("copy-document", "Copy current draft", "copy", "force", "action tiny")}${button("copy-document", "Copy consistent generated", "check", "generated", "action tiny blue")}${button(firstHasFact ? "reconcile-section" : "regen-section", "Review " + first.title, "git-compare", first.id, "action tiny")}${button("close", "Cancel")}</div>`,
        );
        break;
      }
      if (dialog.open && (id === "force" || id === "generated")) dialog.close();
      const mode = id === "generated" ? "?draft_mode=generated" : "";
      const snap = await api(projectPath() + "/export/snapshot" + mode);
      await copyText(snap.full_proposal_text);
      break;
    }
    case "copy-notes": {
      const snap = await api(projectPath() + "/export/snapshot?include_notes=1");
      await copyText(snap.notes_text);
      break;
    }
    case "previous-instruction":
    case "regen-section":
    case "rewrite": {
      const s = item(p.brief || [], id);
      if (!s) break;
      const previous = act === "previous-instruction";
      if (act === "rewrite") activity("Rewriting…");
      let value;
      const rewritePid = p.id;
      const rewriteEpoch = activeRequestEpoch;
      if (act === "rewrite") {
        const wasLive = live();
        const res = await api(projectPath() + "/brief/rewrite", "POST", { id });
        if (wasLive) refreshStatusInBackground();
        if (rewriteEpoch !== activeRequestEpoch || p?.id !== rewritePid) break;
        if (res.review_required && res.candidate) {
          modal(
            "Rewrite held back for review · " + s.title,
            `<p><b>Reason:</b> ${esc(res.reason || "Protected facts changed during rewrite.")}</p>
             <div class="panel mb-2"><small><b>Kept original (safe)</b></small><p class="preserve">${esc(s.text)}</p></div>
             <div class="panel mb-3"><small><b>Blocked rewrite candidate (not applied)</b></small><p class="preserve">${esc(res.candidate)}</p></div>
             <div class="actions">${button("close", "Keep original", "check", "", "action tiny blue")}</div>`,
            null,
            true,
          );
          break;
        }
        if (res.keptOriginal || res.requiresAi) {
          notify(res.reason || "Original text kept to preserve project details.");
          break;
        }
        value = res.text;
      } else {
        value = previous ? s.previous : s.generated;
      }
      const currentVal = edits[id] ?? s.text;
      modal(
        "Compare · " + s.title,
        `<div class="panel mb-2"><small><b>Keep mine (current)</b></small><p class="preserve">${esc(currentVal)}</p></div>
         <div class="panel mb-3"><small><b>${previous ? "Previous draft" : act === "rewrite" ? "AI rewrite" : "Updated generated version"}</b></small><p class="preserve">${esc(value)}</p></div>
         <form id="edit-form">
           ${field("merged", "Merge (optional — edit freely before applying)", currentVal, true, 40000, true)}
           <div class="actions justify-content-end mt-2">
             ${button("keep-mine-section", "Keep mine", "check", id, "action tiny")}
             ${button("use-updated-section", previous ? "Restore previous" : "Use updated version", "refresh-cw", id, "action tiny blue")}
             <button class="action tiny">Apply merged text</button>
           </div>
         </form>`,
        async (v) => {
          const mergedText = String(v.merged || "").trim();
          if (!mergedText) throw Error("Merged text cannot be empty.");
          delete edits[id];
          await change("/brief", { sections: { [id]: mergedText } });
          notify("Merged text saved");
        },
        true,
      );
      $("#modal [data-act=use-updated-section]")?.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        perform(async () => {
          delete edits[id];
          await change("/brief", {
            sections: { [id]: act === "regen-section" ? null : value },
          });
          dialog.close();
          notify("Section updated");
        });
      });
      break;
    }
    case "keep-mine-section": {
      const s = item(p.brief || [], id);
      if (s) {
        await change("/brief", { sections: { [id]: edits[id] ?? s.text } });
        notify("Kept your edit");
      }
      dialog.close();
      break;
    }
    case "copy-check":
      await copyText(checklistText());
      break;
    case "edit-output":
    case "new-output": {
      const d = item(p.deliverables || [], id) || {
        title: "",
        description: "",
        related: "",
        status: "proposed",
      };
      form(
        id ? "Edit deliverable" : "Add deliverable",
        field("title", "Deliverable", d.title, false, 180) +
          field("description", "Description", d.description, true, 4000, true) +
          select(
            "related",
            "Related requirement",
            [["", "None"], ...req.map((r) => [r.id, r.title])],
            d.related,
          ) +
          select(
            "status",
            "Status",
            ["proposed", "pending", "confirmed"].map((k) => [k, k]),
            d.status,
          ),
        (v) =>
          mutate(
            "/deliverables" + (id ? "/" + id : ""),
            v,
            id ? "PATCH" : "POST",
          ),
      );
      break;
    }
    case "remove-output":
      await mutate("/deliverables/" + id, {}, "DELETE");
      break;
    case "pdf":
    case "docx": {
      if (exportInFlight) break;
      const modeParam = id === "generated" ? "generated" : "current";
      const unsynced = getUnsyncedBriefSections(briefPane === "notes");
      if (unsynced.length && id !== "force" && id !== "generated") {
        const first = unsynced[0];
        const firstHasFact = Array.isArray(first.pending_fact_updates) && first.pending_fact_updates.length > 0;
        modal(
          "Unsynchronized sections before export",
          `<p>The following manual edit(s) differ from committed details or other sections:</p><ul>${unsynced.map((s) => `<li><b>${esc(s.title)}</b></li>`).join("")}</ul><p>Choose to export a consistent generated version, export your current draft as marked Draft, or review and reconcile first.</p><div class="actions">${button(act, "Export consistent generated", "download", "generated", "action tiny blue")}${button(act, "Export current draft", "download", "force", "action tiny")}${button(firstHasFact ? "reconcile-section" : "regen-section", "Review " + first.title, "git-compare", first.id, "action tiny")}${button("close", "Cancel")}</div>`,
        );
        break;
      }
      if (dialog.open && (id === "force" || id === "generated")) dialog.close();
      exportInFlight = true;
      const exportBtns = $$('[data-act="pdf"], [data-act="docx"]');
      exportBtns.forEach((btn) => (btn.disabled = true));
      try {
        activity("Preparing download…");
        const qs = new URLSearchParams();
        if (briefPane === "notes") qs.set("include_notes", "1");
        if (modeParam === "generated") qs.set("draft_mode", "generated");
        const query = qs.toString() ? "?" + qs.toString() : "";
        const result = await requestApi(projectPath() + "/export/" + act + query, {
          credentials: "same-origin",
          headers: typeof clientHeaders === "function" ? clientHeaders() : {},
        });
        if (typeof syncCsrfFromResponse === "function") syncCsrfFromResponse(result);
        if (!result.ok) {
          const errPayload = await result.json().catch(() => null);
          throw Error(
            errPayload?.error?.message ||
              "Could not export the document. Please retry.",
          );
        }
        const href = URL.createObjectURL(await result.blob()),
          link = document.createElement("a");
        link.href = href;
        link.download =
          (p.title.replace(/[^\p{L}\p{N} -]/gu, "").trim() || "BriefReady") +
          "." +
          act;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(href), 30000);
      } finally {
        exportInFlight = false;
        exportBtns.forEach((btn) => (btn.disabled = false));
      }
      break;
    }
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  e.preventDefault();
  if (b.dataset.act === "sidebar" || b.dataset.act === "close") {
    action(b.dataset.act, b.dataset.id, b);
    return;
  }
  perform(() => action(b.dataset.act, b.dataset.id, b), b);
});
dialog.addEventListener("submit", (e) => {
  e.preventDefault();
  if (typeof modalSubmit !== "function") {
    dialog.close();
    return;
  }
  const v = Object.fromEntries(new FormData(e.target));
  perform(async () => {
    if (!(await modalSubmit(v))) dialog.close();
  }, e.submitter);
});
$("#files").onchange = (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (files.length && requestError) setRequestError("");
  perform(() => upload(files, e.target.dataset.target === "reply"));
};
$("#search").oninput = recent;
content.addEventListener("input", (e) => {
  const t = e.target;
  if (["message", "reply"].includes(t.id)) drafts[t.id] = t.value;
  if (t.dataset.answer) {
    const qid = t.dataset.answer;
    drafts["q_" + qid] = t.value;
    const submitBtn = content.querySelector(`[data-act="save-answer"][data-id="${CSS.escape(qid)}"]`);
    if (submitBtn && !busy) submitBtn.disabled = !t.value.trim();
    if (questionErrors[qid] && t.value.trim()) {
      delete questionErrors[qid];
      const errEl = content.querySelector(`#ans_err_${CSS.escape(qid)}`);
      if (errEl) errEl.remove();
      t.removeAttribute("aria-invalid");
      t.removeAttribute("aria-describedby");
    }
  }
  if (t.id === "message") {
    if (requestError) setRequestError("");
    clearTimeout(hintTimer);
    hintTimer = setTimeout(showHint, 220);
  }
  if (t.dataset.section) {
    edits[t.dataset.section] = t.value;
    resize(t);
    saved("Saving…");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flush().catch(showError), 380);
  }
});
content.addEventListener("change", (e) => {
  const id = e.target.dataset.done;
  if (id) {
    const el = e.target;
    if (busy) {
      el.checked = !el.checked;
      return;
    }
    perform(async () => {
      try {
        await flush();
        await mutate("/deliverables/" + id, { done: el.checked }, "PATCH");
      } catch (err) {
        el.checked = !el.checked;
        throw err;
      }
    }, el);
  }
});
content.addEventListener("keydown", (e) => {
  if (
    e.key === "Enter" &&
    (e.ctrlKey || e.metaKey) &&
    e.target.id === "message"
  ) {
    perform(send);
    return;
  }
  const ansQid = e.target?.dataset?.answer;
  if (ansQid) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      action("cancel-answer", ansQid);
      return;
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.value.trim()) {
      e.preventDefault();
      const btn = content.querySelector(`[data-act="save-answer"][data-id="${CSS.escape(ansQid)}"]`);
      perform(() => action("save-answer", ansQid), btn);
    }
  }
});
window.addEventListener("beforeunload", (e) => {
  if (Object.keys(edits).length) {
    e.preventDefault();
    e.returnValue = true;
  }
});
$("#saved").style.cursor = "pointer";
$("#saved").addEventListener("click", () => {
  if (Object.keys(edits).length) {
    perform(() => flush().then(() => notify("Changes saved")));
  }
});
window.onpopstate = () => {
  const [id, part] = workspaceLocation();
  perform(async () => {
    await flush();
    await openProject(id, {}, part || "request", false);
  });
};
boot().catch((e) => {
  content.innerHTML =
    "<p>" + esc(e.message) + "</p>" + button("retry", "Retry", "refresh-cw");
  icons();
});
let priorWidth = 0;
let resizeRaf = 0;
if (typeof ResizeObserver === "function") {
  new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (width === priorWidth) return;
    priorWidth = width;
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      if (tab === "brief") $$("textarea[data-section]").forEach(resize);
      if (tab === "relationships" && cy) {
        cy.resize();
        if (!graphUserInteracted) {
          fitGraphViewport();
        }
      }
    });
  }).observe(content);
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !dialog.open) {
    if ($("#shell").classList.contains("drawer")) {
      closeDrawer(true);
      return;
    }
    if (graphFullscreen) {
      graphFullscreen = false;
      document.body.classList.remove("graph-fs-open");
      const panel = $(".graph-panel");
      if (panel) panel.classList.remove("graph-fullscreen");
      const btn = $('[data-act="toggle-fullscreen"]');
      if (btn) {
        btn.setAttribute("aria-pressed", "false");
        btn.setAttribute("aria-label", "Fullscreen graph");
        btn.setAttribute("title", "Fullscreen graph");
        btn.innerHTML = icon("expand");
        icons();
      }
      requestAnimationFrame(() => {
        if (cy) {
          cy.resize();
          if (!graphUserInteracted) fitGraphViewport();
        }
      });
    }
  }
});
document.fonts?.ready?.then(() => $$("textarea[data-section]").forEach(resize));

function showHint() {
  const host = $("#live-hint");
  if (!host) return;
  const draft = drafts.message || "";
  host.innerHTML = "";
  if (draft.trim().length < 10 || p.hints?.length) return;
  const options = [
    [
      "Target audience",
      /audience|target|customer|users|के लिए|ke liye/i,
      "Who is this for?",
    ],
    [
      "Timeline",
      /days|week|month|timeline|by |deadline|दिन|महीने/i,
      "Is there a target date?",
    ],
    ["Budget", /budget|[$₹]|बजट/i, "Is there a budget range?"],
    [
      "Success criteria",
      /success|measur|target|kpi/i,
      "How will the client judge success?",
    ],
  ];
  const hint = options.find(
    ([key, re]) =>
      !drafts.hidden?.includes(key) && !p.memory[key] && !re.test(draft),
  );
  if (hint) {
    const [key, , question] = hint;
    host.innerHTML =
      '<div class="bar panel"><span>' +
      esc(question) +
      "</span>" +
      button("draft-answer", "Add detail", "plus", key, "linkish") +
      tool("draft-dismiss", "x", "Dismiss hint", key) +
      "</div>";
    icons();
  }
}
