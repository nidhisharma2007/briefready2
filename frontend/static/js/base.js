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
const _iconSvgCache = new Map();
const _toPascal = (name) =>
  String(name || "").replace(/(^|[-_])([a-z0-9])/gi, (_, __, ch) => ch.toUpperCase());
const icons = (root) => {
  if (typeof lucide === "undefined" || typeof lucide.createIcons !== "function") {
    return;
  }
  const scope = root && typeof root.querySelectorAll === "function" ? root : document;
  const targets = scope.querySelectorAll("[data-lucide]");
  if (!targets.length) return;
  try {
    const attrs = { "aria-hidden": "true", "stroke-width": 1.85 };
    if (typeof lucide.createElement === "function" && lucide.icons) {
      let missed = false;
      for (let i = 0; i < targets.length; i++) {
        const el = targets[i];
        const raw = el.getAttribute("data-lucide");
        if (!raw) continue;
        let proto = _iconSvgCache.get(raw);
        if (!proto) {
          const def = lucide.icons[_toPascal(raw)];
          if (!def) {
            missed = true;
            continue;
          }
          proto = lucide.createElement(def, {
            ...attrs,
            class: "lucide lucide-" + raw,
          });
          _iconSvgCache.set(raw, proto);
        }
        const clone = proto.cloneNode(true);
        const extraClass = el.getAttribute("class");
        if (extraClass) {
          clone.setAttribute("class", "lucide lucide-" + raw + " " + extraClass);
        }
        if (typeof el.replaceWith === "function") el.replaceWith(clone);
        else if (el.parentNode) el.parentNode.replaceChild(clone, el);
      }
      if (!missed) return;
    }
    lucide.createIcons({ attrs });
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
async function api(path, method = "GET", body, rev, retried = false, timeoutMs = 25000) {
  const tokenEl = $("meta[name=csrf-token]");
  const sentToken = tokenEl?.content || "";
  const headers = clientHeaders();
  if (rev !== undefined) headers["If-Match"] = String(rev);
  let payload = body;
  if (payload !== undefined && !(payload instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(payload);
  }
  const hasAbort = typeof AbortController === "function";
  const controller = hasAbort ? new AbortController() : null;
  let timedOut = false;
  const reqTimeout =
    controller && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          try {
            controller.abort();
          } catch {
            /* noop */
          }
        }, timeoutMs)
      : null;
  let response;
  try {
    const fetchOpts = {
      method,
      headers,
      body: payload,
      credentials: "same-origin",
    };
    if (controller) fetchOpts.signal = controller.signal;
    response = await requestApi(path, fetchOpts);
  } catch {
    throw Error(
      timedOut
        ? "Request timed out. Your input is still here. Try again."
        : "Connection interrupted. Your input is still here. Try again.",
    );
  } finally {
    if (reqTimeout) clearTimeout(reqTimeout);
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
window.addEventListener("pageshow", (evt) => {
  if (!evt?.persisted) return;
  requestApi("settings/status", {
    method: "GET",
    headers: clientHeaders(),
    credentials: "same-origin",
  })
    .then((res) => syncCsrfFromResponse(res))
    .catch(() => {
      /* ignore background sync errors while offline */
    });
});
(function initSmoothDetails() {
  const rm =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : { matches: false };
  const active = new WeakMap();
  const clearInline = (details) => {
    details.style.height = "";
    details.style.overflow = "";
    details.style.willChange = "";
    details.classList.remove("br-details-closing");
  };
  document.addEventListener("click", (e) => {
    if (rm.matches) return;
    const summary = e.target.closest?.("summary");
    if (!summary) return;
    if (e.target.closest("a, button, input, select, textarea")) return;
    const details = summary.parentElement;
    if (!details || details.tagName !== "DETAILS") return;
    if (typeof details.animate !== "function") return;
    e.preventDefault();
    const prev = active.get(details);
    if (prev) {
      prev.onfinish = null;
      prev.oncancel = null;
      prev.cancel();
      active.delete(details);
    }
    try {
      const isClosing = details.open && !details.classList.contains("br-details-closing");
      const cs = getComputedStyle(details);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const startHeight = details.offsetHeight;
      details.style.overflow = "hidden";
      if (isClosing) {
        details.classList.add("br-details-closing");
        const endHeight = summary.offsetHeight + padY;
        const bodyEls = Array.from(details.children).filter((el) => el !== summary);
        bodyEls.forEach((el) => {
          if (typeof el.animate === "function") {
            el.animate([{ opacity: 1 }, { opacity: 0 }], {
              duration: 150,
              easing: "ease-out",
              fill: "none",
            });
          }
        });
        const anim = details.animate(
          [{ height: `${startHeight}px` }, { height: `${endHeight}px` }],
          { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
        active.set(details, anim);
        anim.onfinish = () => {
          details.open = false;
          clearInline(details);
          active.delete(details);
        };
        anim.oncancel = () => {
          clearInline(details);
        };
      } else {
        const wasOpen = details.open;
        details.open = true;
        details.classList.remove("br-details-closing");
        const endHeight = details.scrollHeight;
        const fromHeight = wasOpen ? startHeight : summary.offsetHeight + padY;
        if (endHeight <= fromHeight + 1) {
          clearInline(details);
          return;
        }
        const bodyEls = Array.from(details.children).filter((el) => el !== summary);
        bodyEls.forEach((el) => {
          if (typeof el.animate === "function") {
            el.animate(
              [
                { opacity: 0, transform: "translate3d(0, -4px, 0)" },
                { opacity: 1, transform: "translate3d(0, 0, 0)" },
              ],
              { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "none" },
            );
          }
        });
        const anim = details.animate(
          [{ height: `${fromHeight}px` }, { height: `${endHeight}px` }],
          { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
        active.set(details, anim);
        anim.onfinish = () => {
          clearInline(details);
          active.delete(details);
        };
        anim.oncancel = () => {
          clearInline(details);
        };
      }
    } catch {
      details.open = !details.open;
      clearInline(details);
    }
  });
})();
