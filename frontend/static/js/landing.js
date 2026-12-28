const reducedMotionQuery =
  typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : { matches: false };
const landingSectionIds = new Set([
  "top",
  "how",
  "capabilities",
  "tools",
  "categories",
  "faq",
]);

function clearLandingHash() {
  if (landingSectionIds.has((window.location.hash || "").slice(1))) {
    try {
      history.replaceState(
        history.state,
        "",
        window.location.pathname + window.location.search,
      );
    } catch {
      /* noop */
    }
  }
}

function closeMobileNav() {
  $("#links")?.classList.remove("show");
  $("#menu")?.setAttribute("aria-expanded", "false");
}

function isPlainLeftClick(e) {
  return (
    !e.defaultPrevented &&
    e.button === 0 &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.shiftKey &&
    !e.altKey
  );
}

function scrollToLandingTarget(target) {
  window.__brLandingUserInteracted = true;
  closeMobileNav();
  clearLandingHash();
  const behavior = reducedMotionQuery.matches ? "auto" : "smooth";
  try {
    target.scrollIntoView({ behavior, block: "start" });
  } catch {
    const top = Math.max(
      0,
      target.getBoundingClientRect().top + (window.scrollY || window.pageYOffset),
    );
    window.scrollTo(0, top);
  }
  const needsTabIndex =
    !target.hasAttribute("tabindex") &&
    !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(target.tagName);
  if (needsTabIndex) target.setAttribute("tabindex", "-1");
  try {
    target.focus({ preventScroll: true });
  } catch {
    /* noop */
  }
}

const menuBtn = $("#menu");
const linksNav = $("#links");
if (menuBtn && linksNav) {
  menuBtn.onclick = () =>
    menuBtn.setAttribute("aria-expanded", linksNav.classList.toggle("show"));
  linksNav.onclick = () => closeMobileNav();
}

document.addEventListener("click", (e) => {
  if (!isPlainLeftClick(e)) return;
  const link = e.target.closest("a[href]");
  if (!link) return;
  if (link.target && link.target !== "_self") return;
  if (link.hasAttribute("download")) return;

  const rawHref = link.getAttribute("href") || "";

  if (rawHref.startsWith("#") && rawHref.length > 1) {
    const id = rawHref.slice(1);
    if (!landingSectionIds.has(id)) return;
    if (id === "top") {
      e.preventDefault();
      window.__brLandingUserInteracted = true;
      closeMobileNav();
      clearLandingHash();
      const behavior = reducedMotionQuery.matches ? "auto" : "smooth";
      try {
        window.scrollTo({ top: 0, left: 0, behavior });
      } catch {
        window.scrollTo(0, 0);
      }
      return;
    }
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    scrollToLandingTarget(target);
    return;
  }

  const isHomeLink =
    link.classList.contains("brand") &&
    (rawHref === "/" || rawHref === "./" || rawHref === "index.html");
  if (
    isHomeLink &&
    (window.location.pathname === "/" || window.location.pathname === "/index.html")
  ) {
    e.preventDefault();
    window.__brLandingUserInteracted = true;
    closeMobileNav();
    clearLandingHash();
    const behavior = reducedMotionQuery.matches ? "auto" : "smooth";
    try {
      window.scrollTo({ top: 0, left: 0, behavior });
    } catch {
      window.scrollTo(0, 0);
    }
  }
});

// --- Clean Classic Luna Studio Preview (with live motion, scroll entrance & auto-tour) ---
const demoPreviewEl = $("#demo-preview-data");
let demoData = null;
try {
  demoData = demoPreviewEl ? JSON.parse(demoPreviewEl.textContent || "null") : null;
} catch {
  demoData = null;
}
const sample = demoData?.sample?.length
  ? demoData.sample
  : [
      [
        "Confirmed",
        "circle-check",
        "Online ordering",
        "Product catalogue",
        "Online payment",
        "Website project",
        "Target audience",
        "Budget",
      ],
      ["Unclear", "circle-help", "modern", "ASAP", "Payment gateway & flow"],
      ["Missing", "circle-alert", "Success criteria", "Constraints", "Responsibilities"],
      ["Excluded", "circle-minus", "User login"],
    ];
const previewMessages = demoData?.messages?.length
  ? demoData.messages
  : [
      "We need a modern website for our design studio with a product catalogue, online ordering and online payments. Launch ASAP.",
      "Our audience is local shoppers. No user login. Our budget is ₹90,000.",
    ];
const previewFlow = demoData?.flow?.length
  ? demoData.flow
  : ["Product catalogue", "Online ordering", "Online payment"];
const previewQuestions = demoData?.questions?.length
  ? demoData.questions
  : [
      "Is there a specific deadline or milestone?",
      "How will you decide the project is successful?",
      "What example or measurable standard would define “modern”?",
    ];
const previewBrief = demoData?.brief || {
  title: "Luna Studio website",
  summary:
    "Create a website for local shoppers with a product catalogue, online ordering and payments. User login is excluded.",
  budget: "₹90,000",
  pending: "modern, ASAP, Payment gateway & flow, Success criteria",
};

const TOUR_MS = 3800;
const TOUR_ORDER = [1, 2, 3, 4, 0];
let activeTab = 1;
let activeFilter = 0;
let previewMounted = false;
let showcaseVisible = false;
let userPaused = false;
let pointerInside = false;
let focusInside = false;
let tourTimer = null;
let tourIndex = 0;
let firstRevealDone = false;

let lastTabIndicatorKey = "";
function updateTabIndicator(force = false) {
  const container = $(".preview-tabs");
  const indicator = $(".preview-tab-indicator");
  if (!container || !indicator) return;
  const active = container.querySelector('button[aria-pressed="true"]');
  if (!active) return;
  const isRow = window.innerWidth <= 860;
  const key = isRow
    ? `r:${activeTab}:${active.offsetWidth}:${active.offsetLeft}`
    : `c:${activeTab}:${active.offsetHeight}:${active.offsetTop}`;
  if (!force && key === lastTabIndicatorKey) return;
  lastTabIndicatorKey = key;
  if (isRow) {
    indicator.style.width = active.offsetWidth + "px";
    indicator.style.height = "";
    indicator.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
  } else {
    indicator.style.width = "";
    indicator.style.height = active.offsetHeight + "px";
    indicator.style.transform = `translate3d(0, ${active.offsetTop}px, 0)`;
  }
}

let tourBarRaf = 0;
let tourBarAnim = null;
function restartTourBar(running) {
  const bar = $("#sample-tour-bar");
  if (!bar) return;
  if (tourBarRaf) {
    cancelAnimationFrame(tourBarRaf);
    tourBarRaf = 0;
  }
  if (tourBarAnim) {
    try {
      tourBarAnim.cancel();
    } catch {
      /* noop */
    }
    tourBarAnim = null;
  }
  bar.classList.remove("is-running");
  bar.style.transform = "scaleX(0)";
  bar.style.animationDuration = `${TOUR_MS}ms`;
  if (!running || reducedMotionQuery.matches) return;
  if (typeof bar.animate === "function") {
    bar.style.transform = "";
    tourBarAnim = bar.animate(
      [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
      { duration: TOUR_MS, easing: "linear", fill: "forwards" },
    );
    return;
  }
  tourBarRaf = requestAnimationFrame(() => {
    tourBarRaf = 0;
    if (!bar.isConnected) return;
    bar.style.transform = "";
    bar.classList.add("is-running");
  });
}

function stopTourTimer() {
  if (tourTimer) {
    clearTimeout(tourTimer);
    tourTimer = null;
  }
  restartTourBar(false);
}

function scheduleNextTourStep() {
  stopTourTimer();
  if (
    reducedMotionQuery.matches ||
    userPaused ||
    pointerInside ||
    focusInside ||
    !showcaseVisible ||
    document.visibilityState !== "visible"
  ) {
    return;
  }
  restartTourBar(true);
  tourTimer = setTimeout(() => {
    tourTimer = null;
    tourIndex = (tourIndex + 1) % TOUR_ORDER.length;
    preview(TOUR_ORDER[tourIndex], 0, { fromTour: true });
    scheduleNextTourStep();
  }, TOUR_MS);
}

function preview(tab = 1, selected = 0, opts = {}) {
  const isTabChange = tab !== activeTab;
  const isFilterChange = selected !== activeFilter;
  activeTab = tab;
  activeFilter = selected;

  $$(".preview-tabs button").forEach((b, i) =>
    b.setAttribute("aria-pressed", i === tab),
  );
  $$(".workflow-stage-btn").forEach((b, i) =>
    b.classList.toggle("is-current", i === tab),
  );

  const headings = [
    "Project request",
    "Requirement review",
    "Relationships",
    "Clarify with the client",
    "Final brief",
  ];
  const [label, ico, ...items] = sample[selected] || sample[0];
  const rows = items
    .map(
      (t, idx) =>
        `<div class="sample-row color${selected}" style="--stagger:${idx}">` +
        icon(ico) +
        "<b>" +
        esc(t) +
        "</b><small>" +
        esc(label) +
        "</small></div>",
    )
    .join("");
  const pages = [
    previewMessages
      .map(
        (m, i) =>
          `<div class="example-message" style="--stagger:${i}"><div class="example-message-meta"><span>Client</span><span>Message ${i + 1}</span></div>${esc(m)}</div>`,
      )
      .join(""),
    `<div class="sample-stats">` +
      sample
        .map(
          ([status, sIco, ...sRows], i) =>
            `<button type="button" class="color${i}" data-filter="${i}" aria-pressed="${selected === i}" style="--stagger:${i}">` +
            `<span>${icon(sIco)}${esc(status)}</span><strong>${sRows.length}</strong></button>`,
        )
        .join("") +
      `</div><div class="sample-rows${isFilterChange && !isTabChange ? " is-rows-swap" : ""}">${rows}</div>`,
    `<p class="flow-note">A change to one connected feature may affect the rest of the flow.</p><div class="flow">` +
      previewFlow
        .map((t, i) => `<span class="flow-node" style="--stagger:${i}">${esc(t)}</span>`)
        .join(icon("arrow-right")) +
      `</div><p class="flow-note flow-note-sub">Inferred relationships · Confirm the payment flow with the client.</p>`,
    `<ol class="sample-questions">` +
      previewQuestions
        .map(
          (q, i) =>
            `<li style="--stagger:${i}"><span class="sample-q-num">${String(i + 1).padStart(2, "0")}</span><span>${esc(q)}</span></li>`,
        )
        .join("") +
      `</ol>`,
    `<div class="sample-paper"><div class="sample-paper-head"><span>BriefReady</span><small>Draft project brief</small></div><h4>${esc(previewBrief.title)}</h4><p>${esc(previewBrief.summary)}</p><div class="sample-paper-grid">` +
      (previewBrief.budget
        ? `<div><b>Budget</b><p>${esc(previewBrief.budget)}</p></div>`
        : "") +
      `<div><b>Decisions pending</b><p>${esc(previewBrief.pending)}</p></div></div></div>`,
  ];

  const sampleEl = $("#sample-content");
  if (!sampleEl) return;
  sampleEl.innerHTML =
    `<div class="sample-header"><h3>${headings[tab]}</h3>` +
    (tab === 4
      ? `<a class="action tiny blue" href="${workspaceHref}?demo=1">Try demo</a>`
      : `<button type="button" class="action tiny" data-tab="4">${icon("file-text")}View brief</button>`) +
    `</div>${pages[tab]}`;
  icons(sampleEl);
  if (!previewMounted || isTabChange) {
    requestAnimationFrame(() => updateTabIndicator(false));
  }

  const shouldAnimate =
    !reducedMotionQuery.matches &&
    (opts.forceAnimate || (previewMounted && (isTabChange || opts.fromTour)));

  if (shouldAnimate) {
    sampleEl.classList.remove("br-sample-enter");
    requestAnimationFrame(() => {
      if (!sampleEl.isConnected) return;
      sampleEl.classList.add("br-sample-enter");
    });
  }
  previewMounted = true;
}

const howSection = $("#how");
if (howSection) {
  howSection.addEventListener("pointerenter", () => {
    pointerInside = true;
    stopTourTimer();
  });
  howSection.addEventListener("pointerleave", () => {
    pointerInside = false;
    scheduleNextTourStep();
  });
  howSection.addEventListener("focusin", () => {
    focusInside = true;
    stopTourTimer();
  });
  howSection.addEventListener("focusout", () => {
    focusInside = false;
    scheduleNextTourStep();
  });

  howSection.addEventListener("keydown", (e) => {
    const tabBtn = e.target.closest(".preview-tabs button[data-tab]");
    if (tabBtn && /^(ArrowDown|ArrowRight|ArrowUp|ArrowLeft)$/.test(e.key)) {
      e.preventDefault();
      userPaused = true;
      stopTourTimer();
      const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
      const next = ((activeTab + delta) % 5 + 5) % 5;
      preview(next, 0);
      const nextBtn = $(`.preview-tabs button[data-tab="${next}"]`);
      if (nextBtn) nextBtn.focus();
    }
  });

  howSection.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.tab !== undefined) {
      userPaused = true;
      stopTourTimer();
      preview(+b.dataset.tab, 0);
    } else if (b.dataset.filter !== undefined) {
      userPaused = true;
      stopTourTimer();
      preview(1, +b.dataset.filter);
    }
  });

  // Trigger live entrance & start gentle auto-tour whenever #how is in view (low threshold for short/mobile screens)
  const enterShowcase = (isInitial = false) => {
    const wasVisible = showcaseVisible;
    showcaseVisible = true;
    howSection.classList.add("is-in-view");
    if (!wasVisible && !isInitial) {
      userPaused = false;
    }
    requestAnimationFrame(() => updateTabIndicator(true));
    if ((!firstRevealDone || !wasVisible) && !reducedMotionQuery.matches) {
      firstRevealDone = true;
      preview(activeTab, activeFilter, { forceAnimate: true });
    }
    scheduleNextTourStep();
  };
  const leaveShowcase = () => {
    showcaseVisible = false;
    howSection.classList.remove("is-in-view");
    stopTourTimer();
    firstRevealDone = false;
    userPaused = false;
  };
  const initRect = howSection.getBoundingClientRect();
  if (initRect.top < (window.innerHeight || 900) && initRect.bottom > 0) {
    enterShowcase(true);
  }
  if (typeof IntersectionObserver === "function") {
    const viewObs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) enterShowcase(false);
        else leaveShowcase();
      },
      { threshold: 0.05 },
    );
    viewObs.observe(howSection);
    window.addEventListener("pagehide", (evt) => {
      if (!evt.persisted) viewObs.disconnect();
    });
  } else {
    enterShowcase(true);
  }
}

// Sync clickable 5-stage workflow cards below the preview
$$(".workflow-stage-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    userPaused = true;
    stopTourTimer();
    const idx = +btn.dataset.stageTab;
    preview(idx, 0);
    const showcase = $("#how");
    if (showcase && showcase.getBoundingClientRect().top < -40) {
      scrollToLandingTarget(showcase);
    }
  });
});

function onReducedMotionChange() {
  if (reducedMotionQuery.matches) {
    stopTourTimer();
  } else {
    scheduleNextTourStep();
  }
}

if (typeof reducedMotionQuery.addEventListener === "function") {
  reducedMotionQuery.addEventListener("change", onReducedMotionChange);
} else if (typeof reducedMotionQuery.addListener === "function") {
  reducedMotionQuery.addListener(onReducedMotionChange);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") scheduleNextTourStep();
  else stopTourTimer();
});
window.addEventListener("resize", () => updateTabIndicator(true));
window.addEventListener("pageshow", () => {
  requestAnimationFrame(() => updateTabIndicator(true));
  scheduleNextTourStep();
});
window.addEventListener("pagehide", () => {
  stopTourTimer();
});

preview(1, 0);
