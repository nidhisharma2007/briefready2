const $ = (selector, base = document) => base.querySelector(selector),
  $$ = (selector, base = document) =>
    Array.from(base.querySelectorAll(selector));
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icon = (name) => '<i aria-hidden="true" data-lucide="' + name + '"></i>';
const icons = () => {
  if (typeof lucide === "undefined" || typeof lucide.createIcons !== "function") {
    return;
  }
  try {
    lucide.createIcons({
      attrs: { "aria-hidden": "true", "stroke-width": 1.85 },
    });
  } catch {
    /* keep UI interactive if icon rendering fails */
  }
};
let noticeTimer;
function notify(msg, error = false, action = null) {
  const el = $("#notice");
  if (!el) return;
  el.textContent = msg;
  if (action && action.label && typeof action.onClick === "function") {
    const sep = document.createTextNode(" · ");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "linkish";
    btn.textContent = action.label;
    btn.style.marginLeft = "4px";
    btn.style.color = "inherit";
    btn.style.textDecoration = "underline";
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      el.className = "";
      clearTimeout(noticeTimer);
      action.onClick();
    });
    el.appendChild(sep);
    el.appendChild(btn);
  }
  el.setAttribute("role", error ? "alert" : "status");
  el.setAttribute("aria-live", error ? "assertive" : "polite");
  el.className = error ? "visible error" : "visible";
  clearTimeout(noticeTimer);
  const timeoutMs = error ? 7300 : action ? 7500 : 2900;
  noticeTimer = setTimeout(() => (el.className = ""), timeoutMs);
}
function clearNotice() {
  clearTimeout(noticeTimer);
  const el = $("#notice");
  if (!el) return;
  el.className = "";
  el.textContent = "";
}
const requestApi = window.briefReadyCloud ||
  ((path, options) => fetch("/api/" + path, options));
const workspaceHref = window.briefReadyCloud ? "workspace.html" : "/workspace";
const assetsHref = window.briefReadyCloud ? "assets/" : "/assets/";
function isInFrame() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}
function syncCsrfFromResponse(response) {
  const tokenEl = $("meta[name=csrf-token]");
  const freshToken = response?.headers?.get?.("X-CSRF-Token") || "";
  if (freshToken && tokenEl) tokenEl.content = freshToken;
  return freshToken;
}
function clientHeaders(extra = {}) {
  const tokenEl = $("meta[name=csrf-token]");
  const headers = { "X-CSRF-Token": tokenEl?.content || "", ...extra };
  if (isInFrame()) headers["X-BR-Frame"] = "1";
  return headers;
}
async function api(path, method = "GET", body, rev, retried = false) {
  const tokenEl = $("meta[name=csrf-token]");
  const sentToken = tokenEl?.content || "";
  const headers = clientHeaders();
  if (rev !== undefined) headers["If-Match"] = String(rev);
  let payload = body;
  if (payload !== undefined && !(payload instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(payload);
  }
  let response;
  try {
    response = await requestApi(path, {
      method,
      headers,
      body: payload,
      credentials: "same-origin",
    });
  } catch {
    throw Error("Connection interrupted. Your input is still here. Try again.");
  }
  const freshToken = syncCsrfFromResponse(response);
  if (
    response.status === 403 &&
    !retried &&
    freshToken &&
    freshToken !== sentToken &&
    method !== "GET"
  ) {
    return api(path, method, body, rev, true);
  }
  const value = await response.json().catch(() => null);
  if (!response.ok || !value) {
    const cookiesBlocked =
      response.status === 403 &&
      retried &&
      Boolean(freshToken && sentToken && freshToken !== sentToken);
    const err = Error(
      cookiesBlocked
        ? "Your browser is blocking session cookies. Allow cookies for this site or open it in a normal tab, then refresh."
        : value?.error?.message ||
            "Unable to complete the request. Refresh and try again.",
    );
    err.status = response.status;
    err.code = value?.error?.code || "";
    err.details = value?.error?.details || null;
    throw err;
  }
  return value;
}
icons();
