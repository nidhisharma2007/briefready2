(() => {
  const reducedMotion =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : { matches: false, addEventListener() {}, removeEventListener() {} };
  const onMediaChange = (mq, fn) => {
    if (typeof mq.addEventListener === "function") mq.addEventListener("change", fn);
    else if (typeof mq.addListener === "function") mq.addListener(fn);
  };
  const offMediaChange = (mq, fn) => {
    if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", fn);
    else if (typeof mq.removeListener === "function") mq.removeListener(fn);
  };
  const saveData = Boolean(
    typeof navigator !== "undefined" &&
      navigator.connection &&
      navigator.connection.saveData,
  );

  // Reference-inspired progressive scroll reveals with natural staggered card/list waves
  const revealItems = [];
  const registerReveal = (el, opts = {}) => {
    if (!el) return;
    if (opts.kind === "card") el.classList.add("br-reveal-card");
    if (opts.kind === "fade") el.classList.add("br-reveal-fade");
    revealItems.push({ el, delay: opts.delay || 0 });
  };
  const registerGroup = (selector, opts = {}) => {
    const els = Array.from(document.querySelectorAll(selector));
    const step = opts.step ?? 70;
    const cap = opts.cap ?? 420;
    els.forEach((el, i) => {
      registerReveal(el, {
        kind: opts.kind || "card",
        delay: Math.min((opts.base || 0) + i * step, cap),
      });
    });
  };

  registerGroup(".workflow-notes li", { kind: "card", base: 40, step: 65, cap: 340 });
  registerReveal(document.querySelector(".caption > a"), { kind: "fade", delay: 140 });
  registerReveal(document.querySelector("#capabilities .section-label"), { delay: 0 });
  registerReveal(document.querySelector("#capabilities > h2"), { delay: 80 });
  registerGroup("#capabilities article", { kind: "card", base: 60, step: 75, cap: 435 });

  registerReveal(document.querySelector("#tools .section-label"), { delay: 0 });
  registerReveal(document.querySelector("#tools h2"), { delay: 70 });
  registerReveal(document.querySelector("#tools .section-sub"), { kind: "fade", delay: 130 });
  registerGroup("#tools .br-tool-card", { kind: "card", base: 50, step: 65, cap: 390 });

  registerReveal(document.querySelector("#categories .section-label"), { delay: 0 });
  registerReveal(document.querySelector("#categories h2"), { delay: 75 });
  registerReveal(document.querySelector("#categories .section-sub"), { kind: "fade", delay: 140 });
  registerGroup("#categories .gallery a", { kind: "card", base: 40, step: 38, cap: 460 });

  registerReveal(document.querySelector("#faq > .section-label"), { delay: 0 });
  registerReveal(document.querySelector("#faq > h2"), { delay: 75 });
  registerReveal(document.querySelector("#faq > .mt-5"), { kind: "fade", delay: 150 });
  registerGroup("#faq > details", { kind: "fade", base: 50, step: 65, cap: 375 });
  registerReveal(document.querySelector("footer"), { kind: "fade", delay: 0 });

  const delayByEl = new WeakMap();
  revealItems.forEach(({ el, delay }) => delayByEl.set(el, delay));

  const revealAll = () => {
    revealItems.forEach(({ el }) => {
      el.classList.remove("br-noir-reveal", "br-reveal-card", "br-reveal-fade");
      el.classList.add("is-visible");
      el.style.transitionDelay = "";
      el.style.willChange = "";
    });
  };

  let revealObserver = null;
  let spyObserver = null;
  let scrollHandler = null;
  let scrollRaf = 0;
  let lastDepthY = -1;
  let lastProgress = -1;
  let progressEl = null;
  const revealTimers = new Set();

  const clearScrollDepth = () => {
    lastDepthY = -1;
    lastProgress = -1;
    const arcs = document.querySelector(".br-noir-art-arcs");
    const glow = document.querySelector(".br-noir-art-glow");
    if (arcs) arcs.style.transform = "";
    if (glow) glow.style.transform = "";
    if (progressEl) {
      progressEl.style.transform = "scaleX(0)";
    }
  };

  const cleanupScrollEffects = () => {
    if (revealObserver) {
      revealObserver.disconnect();
      revealObserver = null;
    }
    if (spyObserver) {
      spyObserver.disconnect();
      spyObserver = null;
    }
    if (scrollHandler) {
      window.removeEventListener("scroll", scrollHandler);
      scrollHandler = null;
    }
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    for (const id of revealTimers) clearTimeout(id);
    revealTimers.clear();
    clearScrollDepth();
  };

  if (reducedMotion.matches || typeof IntersectionObserver !== "function") {
    revealAll();
  } else {
    try {
      // Only hide elements that are below the fold on initial paint so above-the-fold stays crisp
      const vh = window.innerHeight || 900;
      revealItems.forEach(({ el }) => {
        const rect = el.getBoundingClientRect();
        if (rect.top < vh * 0.96 && rect.bottom > 0) {
          el.classList.add("is-visible");
        } else {
          el.classList.add("br-noir-reveal");
        }
      });
      revealObserver = new IntersectionObserver(
        (entries, observer) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target;
            const delay = delayByEl.get(el) || 0;
            if (delay) el.style.transitionDelay = `${delay}ms`;
            el.classList.add("is-visible");
            const finalize = () => {
              el.style.transitionDelay = "";
              el.classList.remove("br-noir-reveal", "br-reveal-card", "br-reveal-fade");
              el.removeEventListener("transitionend", onEnd);
            };
            const onEnd = (evt) => {
              if (evt.target !== el || evt.propertyName !== "opacity") return;
              clearTimeout(tid);
              revealTimers.delete(tid);
              finalize();
            };
            const tid = setTimeout(() => {
              revealTimers.delete(tid);
              finalize();
            }, delay + 720);
            revealTimers.add(tid);
            el.addEventListener("transitionend", onEnd);
            observer.unobserve(el);
          }
        },
        { threshold: 0.06, rootMargin: "0px 0px -28px 0px" },
      );
      revealItems.forEach(({ el }) => {
        if (el.classList.contains("br-noir-reveal")) {
          revealObserver.observe(el);
        } else {
          el.classList.remove("br-reveal-card", "br-reveal-fade");
        }
      });
    } catch {
      revealAll();
      revealObserver = null;
    }

    // Active section scroll-spy highlight on topnav links and right-side chapter dots
    try {
      const navLinks = Array.from(document.querySelectorAll('.topnav nav a[href^="#"]'));
      const dotLinks = Array.from(document.querySelectorAll(".br-chapter-dots a[data-chapter]"));
      const linkMap = new Map(navLinks.map((a) => [a.getAttribute("href").slice(1), a]));
      const sectionIds = ["how", "capabilities", "tools", "categories", "faq"];
      const sections = sectionIds.map((id) => document.getElementById(id)).filter(Boolean);
      const setActive = (id) => {
        navLinks.forEach((a) => a.classList.toggle("is-active", a === linkMap.get(id)));
        const dotId = id || "top";
        dotLinks.forEach((a) => a.classList.toggle("is-active", a.dataset.chapter === dotId));
      };
      if (sections.length && (navLinks.length || dotLinks.length)) {
        spyObserver = new IntersectionObserver(
          (entries) => {
            const visible = entries
              .filter((e) => e.isIntersecting)
              .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
            if (visible[0]) {
              setActive(visible[0].target.id);
            } else if ((window.scrollY || 0) < 180) {
              setActive("");
            }
          },
          { threshold: [0.15, 0.4], rootMargin: "-15% 0px -45% 0px" },
        );
        sections.forEach((s) => spyObserver.observe(s));
      }
    } catch {
      spyObserver = null;
    }

    // Subtle pointer-following spotlight on capability & shared tool cards (hover devices only)
    const canHover =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (canHover) {
      const spotlightCleanups = [];
      document.querySelectorAll(".br-spotlight-card").forEach((card) => {
        let raf = 0;
        let lastEvt = null;
        const paint = () => {
          raf = 0;
          if (!lastEvt) return;
          const r = card.getBoundingClientRect();
          card.style.setProperty("--mx", `${(lastEvt.clientX - r.left).toFixed(0)}px`);
          card.style.setProperty("--my", `${(lastEvt.clientY - r.top).toFixed(0)}px`);
        };
        const onMove = (evt) => {
          lastEvt = evt;
          if (!raf) raf = requestAnimationFrame(paint);
        };
        card.addEventListener("pointermove", onMove, { passive: true });
        spotlightCleanups.push(() => {
          if (raf) cancelAnimationFrame(raf);
          card.removeEventListener("pointermove", onMove);
        });
      });
      window.addEventListener(
        "pagehide",
        () => spotlightCleanups.forEach((fn) => fn()),
        { once: true },
      );
    }

    // Subtle GPU-composited scroll progress hairline & hero ambient depth (zero layout shift)
    progressEl = document.querySelector(".br-scroll-progress");
    if (!progressEl) {
      progressEl = document.createElement("div");
      progressEl.className = "br-scroll-progress";
      progressEl.setAttribute("aria-hidden", "true");
      document.body.prepend(progressEl);
    }
    const arcsEl = document.querySelector(".br-noir-art-arcs");
    const glowEl = document.querySelector(".br-noir-art-glow");
    const applyDepth = () => {
      scrollRaf = 0;
      if (reducedMotion.matches) {
        clearScrollDepth();
        return;
      }
      const rawY = Math.max(window.scrollY || window.pageYOffset || 0, 0);
      const maxScroll = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
      const pct = Math.min(1, rawY / maxScroll);
      if (progressEl && Math.abs(pct - lastProgress) > 0.001) {
        lastProgress = pct;
        progressEl.style.transform = `scaleX(${pct.toFixed(4)})`;
      }
      const y = Math.min(rawY, 700);
      if (y !== lastDepthY) {
        lastDepthY = y;
        if (arcsEl) {
          arcsEl.style.transform = `translate3d(0, ${(y * 0.036).toFixed(1)}px, 0)`;
        }
        if (glowEl) {
          glowEl.style.transform = `translate3d(0, ${(y * -0.022).toFixed(1)}px, 0)`;
        }
      }
    };
    scrollHandler = () => {
      if (!scrollRaf) scrollRaf = requestAnimationFrame(applyDepth);
    };
    window.addEventListener("scroll", scrollHandler, { passive: true });
    window.addEventListener("pageshow", () => {
      lastDepthY = -1;
      lastProgress = -1;
      applyDepth();
    });
    window.addEventListener("pagehide", cleanupScrollEffects, { once: true });
    applyDepth();
  }

  // Hero 3D transparent animation controller:
  // 1) Chrome / Edge / Firefox (non-WebKit with VP9 alpha): play the original 800x800 30fps WebM.
  // 2) Safari / WebKit (macOS, iOS, iPadOS, WebKitGTK) OR if WebM fails / autoplay is blocked:
  //    play the real 90-frame full-alpha animated WebP (BriefReady-Checklist.webp), which works
  //    natively in Safari 14+, Chrome, Edge, Firefox, Brave, and Incognito with zero autoplay blocks.
  // 3) Static PNG fallback (with subtle CSS float if !reducedMotion) if both animated assets fail
  //    or saveData is enabled.
  const stage = document.querySelector(".br-noir-art-stage");
  const art = document.querySelector(".br-noir-hero-art");
  const webpImg = document.querySelector(".br-noir-art-webp");
  const video = document.querySelector(".br-noir-art-video");
  if (!stage) return;

  const webmSrc = video ? video.getAttribute("data-src") : "";
  const webpSrc = webpImg ? webpImg.getAttribute("data-src") : "";

  const isSafariOrWebKit = () => {
    const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
    const vendor = (typeof navigator !== "undefined" && navigator.vendor) || "";
    const isIOS = /iP(hone|ad|od)/i.test(ua);
    const isIPadOS =
      /Macintosh/i.test(ua) &&
      typeof navigator !== "undefined" &&
      typeof navigator.maxTouchPoints === "number" &&
      navigator.maxTouchPoints > 1;
    // All iOS/iPadOS browsers use WebKit; desktop Safari identifies as Apple + Safari without Chromium/Edge/Firefox.
    if (isIOS || isIPadOS) return true;
    const isChromiumLike =
      /Chrome|Chromium|CriOS|Edg\/|EdgiOS|OPR\/|OPiOS|Brave|Vivaldi|SamsungBrowser/i.test(
        ua,
      );
    const isFirefox = /Firefox\/|FxiOS/i.test(ua);
    return (
      (/Apple/i.test(vendor) &&
        /Safari/i.test(ua) &&
        !isChromiumLike &&
        !isFirefox) ||
      (/AppleWebKit/i.test(ua) &&
        /Version\//i.test(ua) &&
        !isChromiumLike &&
        !isFirefox)
    );
  };

  const canAttemptWebMAlpha = () => {
    if (!video || !webmSrc) return false;
    if (isSafariOrWebKit()) return false;
    if (typeof video.canPlayType !== "function") return false;
    const vp9Support = video.canPlayType('video/webm; codecs="vp9"');
    return vp9Support === "probably" || vp9Support === "maybe";
  };

  const setStaticFloat = (enabled) => {
    const active = Boolean(enabled && !reducedMotion.matches);
    stage.classList.toggle("is-static-float", active);
    if (art) art.classList.toggle("is-static-float", active);
  };

  let webpLoaded = false;
  let webpReady = false;
  let webpFailed = false;

  const showAnimatedWebP = () => {
    if (reducedMotion.matches || saveData || webpFailed || !webpImg || !webpSrc) {
      stage.classList.remove("is-anim-webp");
      setStaticFloat(!reducedMotion.matches);
      return;
    }
    if (webpReady) {
      setStaticFloat(false);
      stage.classList.add("is-anim-webp");
      return;
    }
    if (webpLoaded) return;
    webpLoaded = true;
    const onWebPLoad = () => {
      if (webpFailed || reducedMotion.matches) return;
      webpReady = true;
      // Only show WebP if WebM video isn't already actively playing.
      if (!stage.classList.contains("is-playing")) {
        setStaticFloat(false);
        stage.classList.add("is-anim-webp");
      }
    };
    const onWebPError = () => {
      webpFailed = true;
      stage.classList.remove("is-anim-webp");
      if (!stage.classList.contains("is-playing")) {
        setStaticFloat(!reducedMotion.matches);
      }
    };
    webpImg.addEventListener("load", onWebPLoad, { once: true });
    webpImg.addEventListener("error", onWebPError, { once: true });
    webpImg.src = webpSrc;
    if (webpImg.complete && webpImg.naturalWidth > 0) {
      onWebPLoad();
    }
  };

  const hideAnimatedWebP = () => {
    stage.classList.remove("is-anim-webp");
  };

  const enterWebPOrStaticFallback = () => {
    stage.classList.remove("is-playing");
    stage.classList.add("is-fallback");
    if (video) {
      try {
        video.pause();
        if (video.hasAttribute("src")) {
          video.removeAttribute("src");
          video.load();
        }
      } catch {
        /* noop */
      }
    }
    if (reducedMotion.matches) {
      hideAnimatedWebP();
      setStaticFloat(false);
      return;
    }
    if (saveData || !webpImg || !webpSrc || webpFailed) {
      hideAnimatedWebP();
      setStaticFloat(true);
      return;
    }
    showAnimatedWebP();
  };

  // Detect unexpected opaque black VP9 rendering by sampling the 4 outer corners of a decoded frame.
  const hasOpaqueBlackBackground = () => {
    try {
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return false;
      }
      const sampleSize = 16;
      const canvas = document.createElement("canvas");
      canvas.width = sampleSize;
      canvas.height = sampleSize;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return false;
      ctx.clearRect(0, 0, sampleSize, sampleSize);
      ctx.drawImage(video, 0, 0, sampleSize, sampleSize);
      const corners = [
        ctx.getImageData(0, 0, 1, 1).data,
        ctx.getImageData(sampleSize - 1, 0, 1, 1).data,
        ctx.getImageData(0, sampleSize - 1, 1, 1).data,
        ctx.getImageData(sampleSize - 1, sampleSize - 1, 1, 1).data,
      ];
      return corners.every(
        (px) => px[3] >= 250 && px[0] <= 10 && px[1] <= 10 && px[2] <= 10,
      );
    } catch {
      // Blocked canvas readback (e.g. strict privacy/Incognito fingerprinting protection) must not kill video.
      return false;
    }
  };

  // Safari/WebKit and non-VP9 browsers: go straight to full-alpha animated WebP.
  if (!canAttemptWebMAlpha()) {
    enterWebPOrStaticFallback();
    const onRMChange = (evt) => {
      if (evt.matches) {
        revealAll();
        cleanupScrollEffects();
        hideAnimatedWebP();
        setStaticFloat(false);
      } else {
        enterWebPOrStaticFallback();
      }
    };
    onMediaChange(reducedMotion, onRMChange);
    return;
  }

  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("muted", "");
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");

  let loaded = false;
  let failed = false;
  let alphaVerified = false;
  let opaqueBlackHits = 0;
  let heroVisible = true;
  let heroObserver = null;
  let frameCallbackId = null;
  let recheckTimer = null;

  const clearTimers = () => {
    if (
      frameCallbackId !== null &&
      typeof video.cancelVideoFrameCallback === "function"
    ) {
      try {
        video.cancelVideoFrameCallback(frameCallbackId);
      } catch {
        /* noop */
      }
      frameCallbackId = null;
    }
    if (recheckTimer !== null) {
      clearTimeout(recheckTimer);
      recheckTimer = null;
    }
  };

  const pauseVideoShowAlternative = (allowWebP = false) => {
    clearTimers();
    stage.classList.remove("is-playing");
    try {
      video.pause();
    } catch {
      /* noop */
    }
    if (allowWebP && !reducedMotion.matches && !saveData) {
      showAnimatedWebP();
    } else if (allowWebP && !reducedMotion.matches) {
      setStaticFloat(true);
    } else {
      hideAnimatedWebP();
      setStaticFloat(false);
    }
  };

  const handleFailure = () => {
    failed = true;
    clearTimers();
    if (heroObserver) {
      heroObserver.disconnect();
      heroObserver = null;
    }
    enterWebPOrStaticFallback();
  };

  const revealIfValidFrame = () => {
    if (
      failed ||
      reducedMotion.matches ||
      !heroVisible ||
      document.visibilityState !== "visible"
    ) {
      return;
    }
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    if (!alphaVerified) {
      if (hasOpaqueBlackBackground()) {
        opaqueBlackHits += 1;
        // Require two consecutive opaque-black reads to avoid cold-start Incognito decode race conditions.
        if (opaqueBlackHits >= 2) {
          handleFailure();
          return;
        }
        if (recheckTimer === null) {
          recheckTimer = setTimeout(() => {
            recheckTimer = null;
            revealIfValidFrame();
          }, 160);
        }
        return;
      }
      alphaVerified = true;
    }
    setStaticFloat(false);
    hideAnimatedWebP();
    stage.classList.remove("is-fallback");
    stage.classList.add("is-playing");
    video.removeEventListener("canplay", revealIfValidFrame);
    video.removeEventListener("timeupdate", revealIfValidFrame);
  };

  const onPlaying = () => {
    if (failed) return;
    if (typeof video.requestVideoFrameCallback === "function") {
      clearTimers();
      frameCallbackId = video.requestVideoFrameCallback(() => {
        frameCallbackId = null;
        revealIfValidFrame();
      });
    }
    // Also run directly in case requestVideoFrameCallback is delayed or skipped in background/iframe contexts.
    revealIfValidFrame();
  };

  const syncPlayback = () => {
    if (failed) {
      enterWebPOrStaticFallback();
      return;
    }
    if (reducedMotion.matches) {
      pauseVideoShowAlternative(false);
      return;
    }
    if (saveData) {
      pauseVideoShowAlternative(true);
      return;
    }
    if (!heroVisible || document.visibilityState !== "visible") {
      pauseVideoShowAlternative(false);
      return;
    }
    if (!loaded) {
      loaded = true;
      video.autoplay = true;
      video.addEventListener("playing", onPlaying);
      video.addEventListener("loadeddata", revealIfValidFrame);
      video.addEventListener("canplay", revealIfValidFrame);
      video.addEventListener("timeupdate", revealIfValidFrame);
      video.addEventListener("error", handleFailure, { once: true });
      video.src = webmSrc;
      try {
        video.load();
      } catch {
        handleFailure();
        return;
      }
    }
    try {
      const p = video.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          // If autoplay is blocked (strict browser/Incognito policy), play the animated WebP seamlessly.
          if (!stage.classList.contains("is-playing")) {
            pauseVideoShowAlternative(true);
          }
        });
      }
    } catch {
      if (!stage.classList.contains("is-playing")) {
        pauseVideoShowAlternative(true);
      }
    }
  };

  const onVisibility = () => syncPlayback();
  const onReducedMotionChange = (evt) => {
    if (evt.matches) {
      revealAll();
      cleanupScrollEffects();
      pauseVideoShowAlternative(false);
    } else {
      syncPlayback();
    }
  };
  const onPageShow = () => {
    if (!failed) {
      heroVisible = true;
      syncPlayback();
    } else if (!reducedMotion.matches) {
      enterWebPOrStaticFallback();
    }
  };
  const onPageHide = (evt) => {
    clearTimers();
    try {
      video.pause();
    } catch {
      /* noop */
    }
    if (evt && evt.persisted) return;
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("pagehide", onPageHide);
    offMediaChange(reducedMotion, onReducedMotionChange);
    cleanupScrollEffects();
    if (heroObserver) heroObserver.disconnect();
    video.removeEventListener("playing", onPlaying);
    video.removeEventListener("loadeddata", revealIfValidFrame);
    video.removeEventListener("canplay", revealIfValidFrame);
    video.removeEventListener("timeupdate", revealIfValidFrame);
    video.removeEventListener("error", handleFailure);
  };

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("pagehide", onPageHide);
  onMediaChange(reducedMotion, onReducedMotionChange);

  if (typeof IntersectionObserver === "function") {
    try {
      heroObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          heroVisible = entry.isIntersecting;
          syncPlayback();
        },
        { threshold: 0.15 },
      );
      heroObserver.observe(stage);
    } catch {
      syncPlayback();
    }
  } else {
    syncPlayback();
  }
})();
