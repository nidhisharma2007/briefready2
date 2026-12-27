(() => {
  const reducedMotion =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : { matches: false, addEventListener() {}, removeEventListener() {} };
  const saveData = Boolean(
    typeof navigator !== "undefined" &&
      navigator.connection &&
      navigator.connection.saveData,
  );

  // One-time subtle non-blocking section reveal (never blanks sections or hides hero text)
  const revealTargets = Array.from(
    document.querySelectorAll(
      "#capabilities article, #categories .gallery a, #faq > details",
    ),
  );

  const revealAll = () => {
    revealTargets.forEach((el) => {
      el.classList.remove("br-noir-reveal");
      el.classList.add("is-visible");
      el.style.transitionDelay = "";
    });
  };

  let revealObserver = null;
  if (reducedMotion.matches || typeof IntersectionObserver !== "function") {
    revealAll();
  } else {
    try {
      revealTargets.forEach((el) => el.classList.add("br-noir-reveal"));
      revealObserver = new IntersectionObserver(
        (entries, observer) => {
          let idx = 0;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target;
            el.style.transitionDelay = `${Math.min(idx * 35, 140)}ms`;
            idx += 1;
            el.classList.add("is-visible");
            observer.unobserve(el);
          }
        },
        { threshold: 0.04, rootMargin: "0px 0px -8px 0px" },
      );
      revealTargets.forEach((el) => revealObserver.observe(el));
    } catch {
      revealAll();
      revealObserver = null;
    }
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
        if (revealObserver) {
          revealObserver.disconnect();
          revealObserver = null;
        }
        hideAnimatedWebP();
        setStaticFloat(false);
      } else {
        enterWebPOrStaticFallback();
      }
    };
    if (typeof reducedMotion.addEventListener === "function") {
      reducedMotion.addEventListener("change", onRMChange);
    }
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
      if (revealObserver) {
        revealObserver.disconnect();
        revealObserver = null;
      }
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
    if (typeof reducedMotion.removeEventListener === "function") {
      reducedMotion.removeEventListener("change", onReducedMotionChange);
    }
    if (revealObserver) revealObserver.disconnect();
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
  if (typeof reducedMotion.addEventListener === "function") {
    reducedMotion.addEventListener("change", onReducedMotionChange);
  }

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
