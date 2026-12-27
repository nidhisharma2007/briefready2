const reducedMotionQuery =
  typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : { matches: false };
const landingSectionIds = new Set(["how", "capabilities", "categories", "faq"]);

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
  const needsTabIndex = !target.hasAttribute("tabindex") && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(target.tagName);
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
    menuBtn.setAttribute(
      "aria-expanded",
      linksNav.classList.toggle("show"),
    );
  linksNav.onclick = () => closeMobileNav();
}

document.addEventListener("click", (e) => {
  if (!isPlainLeftClick(e)) return;
  const link = e.target.closest("a[href]");
  if (!link) return;
  if (link.target && link.target !== "_self") return;
  if (link.hasAttribute("download")) return;

  const rawHref = link.getAttribute("href") || "";

  // Same-page section links (#how, #capabilities, #categories, #faq)
  if (rawHref.startsWith("#") && rawHref.length > 1) {
    const id = rawHref.slice(1);
    if (!landingSectionIds.has(id)) return;
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    scrollToLandingTarget(target);
    return;
  }

  // Clicking the BriefReady logo while already on the landing page smoothly returns to top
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
function preview(tab = 1, selected = 0) {
  $$(".preview-tabs button").forEach((b, i) =>
    b.setAttribute("aria-pressed", i === tab),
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
      (t) =>
        '<div class="sample-row color' +
        selected +
        '">' +
        icon(ico) +
        "<b>" +
        esc(t) +
        "</b><small>" +
        esc(label) +
        "</small></div>",
    )
    .join("");
  const pages = [
    previewMessages.map((m) => '<div class="example-message">' + esc(m) + "</div>").join(""),
    '<div class="sample-stats">' +
      sample
        .map(
          ([status, ico, ...rows], i) =>
            '<button class="color' +
            i +
            '" data-filter="' +
            i +
            '" aria-pressed="' +
            (selected === i) +
            '"><span>' +
            icon(ico) +
            esc(status) +
            "</span><strong>" +
            rows.length +
            "</strong></button>",
        )
        .join("") +
      '</div><div class="sample-rows">' +
      rows +
      "</div>",
    '<p>A change to one connected feature may affect the rest of the flow.</p><div class="flow">' +
      previewFlow.map((t) => esc(t)).join(icon("arrow-right")) +
      "</div><p>Inferred relationships · Confirm the payment flow with the client.</p>",
    "<ol>" + previewQuestions.map((q) => "<li>" + esc(q) + "</li>").join("") + "</ol>",
    "<h4>" +
      esc(previewBrief.title) +
      "</h4><p>" +
      esc(previewBrief.summary) +
      "</p>" +
      (previewBrief.budget ? "<b>Budget</b><p>" + esc(previewBrief.budget) + "</p>" : "") +
      "<b>Decisions pending</b><p>" +
      esc(previewBrief.pending) +
      "</p>",
  ];
  const sampleEl = $("#sample-content");
  if (!sampleEl) return;
  sampleEl.innerHTML =
    '<div class="sample-header"><h3>' +
    headings[tab] +
    "</h3>" +
    (tab === 4
      ? '<a class="action tiny blue" href="' + workspaceHref + '?demo=1">Try demo</a>'
      : '<button class="action tiny" data-tab="4">' +
        icon("file-text") +
        "View brief</button>") +
    "</div>" +
    pages[tab];
  icons();
}
const howSection = $("#how");
if (howSection) {
  howSection.onclick = (e) => {
    let b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.tab !== undefined) preview(+b.dataset.tab);
    if (b.dataset.filter !== undefined) preview(1, +b.dataset.filter);
  };
}
preview();
