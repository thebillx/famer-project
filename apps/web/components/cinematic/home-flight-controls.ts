import { scrollGlide } from "./scroll-glide";

type HomeScene = {
  readonly availableProgress: number;
  prepareGround(): Promise<void>;
  render(progress: number): void;
  dispose(): void;
};

type HomeSceneModule = {
  mountHomeScene(canvas: HTMLCanvasElement, options: { signal: AbortSignal; onAssetLoaded(): void }): Promise<HomeScene>;
};

export type FlightMode = "static" | "loading" | "live" | "ground-loading" | "ground-ready" | "failed";

const reloadKey = "agriscope.home-flight.position";
const inputLifetimeMs = 1500;
const homeFragments = new Set(["#explore-field", "#start-field", "#field-reading", "#results", "#field"]);
const sceneUrl = "/cinematic/home-scene.js";
const protectedInput = "input,textarea,select,button,summary,[contenteditable]:not([contenteditable=false]),[role=slider]";

function savedPosition() {
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type !== "reload") return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(reloadKey) ?? "null");
    if (saved?.url === location.href && Number.isFinite(saved.progress) && Number.isFinite(saved.scrollY))
      return { progress: Math.max(0, Math.min(1, Number(saved.progress))), scrollY: Number(saved.scrollY) };
  } catch { /* Browsers with restricted storage still restore native scrolling. */ }
  return null;
}

const softwareRenderers = /swiftshader|llvmpipe|softpipe|basic render driver|software/i;

// True only when WebGL exists but draws on the CPU: the browser reports a major
// performance caveat, or names a known software renderer (a forced SwiftShader
// does not report the caveat). Such renderers stall for seconds on the descent,
// so the journey uses its still images, as with reduced motion. A browser
// without any WebGL keeps the existing failure path.
function softwareRendering() {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) {
      const any = probe.getContext("webgl2");
      any?.getExtension("WEBGL_lose_context")?.loseContext();
      return any !== null;
    }
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return softwareRenderers.test(renderer);
  } catch {
    return false;
  }
}

export function bindHomeFlight(
  section: HTMLElement,
  canvas: HTMLCanvasElement,
  results: HTMLElement,
  onProgress: (progress: number) => void,
  onMode: (mode: FlightMode) => void,
) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const staticRequested = new URLSearchParams(location.search).get("motion") === "reduce" || softwareRendering();
  const events = new AbortController();
  const { signal } = events;
  const restored = savedPosition();
  // Native fragment entries (for example the global skip link) can lack page state.
  const initialPageState = history.state;
  let progress = restored?.progress ?? 0;
  let glide: ReturnType<typeof scrollGlide> | undefined;
  let glideSource = "";
  let loadingInput: { target: number; expiresAt: number } | undefined;
  let groundTarget: number | undefined;
  let groundInputExpiresAt = 0;
  let groundHeldSince: number | undefined;
  let awaitingGroundInput = false;
  let groundLoading = false;
  let overflow = 0;
  let pageGlide: ReturnType<typeof scrollGlide> | undefined;
  let appliedPixels = 0;
  let lastReplayY = 0;
  let glideMovedAt = -Infinity;
  let glidePeakY = 0;
  let returnTop: number | undefined;
  let returnTimer = 0;
  let failed = false;
  let scene: HomeScene | undefined;
  let loading: AbortController | undefined;
  let loadTimer = 0;
  let frame = 0;
  let fragmentFrame = 0;
  let approachingChapter = false;
  let touch: { id: number; x: number; y: number; owned: boolean } | null = null;

  const modalOpen = () => document.querySelector("dialog[open]") !== null;
  const canAnimate = () => !staticRequested && !reduced.matches && !failed;
  const stageAtTop = () => Math.abs(section.getBoundingClientRect().top) <= 1;
  const zoomed = () => Math.abs((window.visualViewport?.scale ?? 1) - 1) > .01;
  const chapter = document.getElementById("explore-field");
  const chapterHeading = chapter?.querySelector("h2");
  const archiveHeading = results.querySelector("h2");
  const reading = results.querySelector<HTMLElement>("#field-reading");
  const readingDisclosure = reading?.closest("details");
  const evidenceDisclosure = results.closest("details");
  const ending = document.getElementById("start-field");

  function updateProgress(next: number) {
    progress = Number(Math.min(1, Math.max(0, next)).toFixed(7));
    section.style.setProperty("--flight-progress", String(progress));
    section.toggleAttribute("data-settled", progress === 1);
    onProgress(progress);
  }

  function cancelReturn() {
    returnTop = undefined;
    window.clearTimeout(returnTimer);
  }

  // The browser can start scrolling back before this page hears the wheel. A last
  // glide step then lands on top of that scroll and leaves it just short of the
  // top. Once the scroll is still, finish a return that was meant to reach it.
  function settleReturn() {
    window.clearTimeout(returnTimer);
    returnTimer = window.setTimeout(() => {
      const reachesTop = returnTop !== undefined && returnTop <= 0;
      returnTop = undefined;
      if (reachesTop && window.scrollY > 0 && !modalOpen() && canAnimate()) window.scrollTo({ top: 0, behavior: "smooth" });
    }, 200);
  }

  function noteReturn(event: WheelEvent) {
    if (event.deltaY > 0) { cancelReturn(); return; }
    if (!event.deltaY || event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (returnTop === undefined) {
      if (performance.now() - glideMovedAt > 500) return;
      returnTop = Math.max(glidePeakY, window.scrollY);
    }
    returnTop += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? section.clientHeight : 1);
    settleReturn();
  }

  function resetFlightInput() {
    cancelReturn();
    glide = undefined;
    loadingInput = undefined;
    groundTarget = undefined;
    groundHeldSince = undefined;
    awaitingGroundInput = false;
    overflow = 0;
    pageGlide = undefined;
    touch = null;
    approachingChapter = false;
  }

  function stopScene() {
    window.clearTimeout(loadTimer);
    window.cancelAnimationFrame(frame);
    frame = 0;
    resetFlightInput();
    loading?.abort();
    loading = undefined;
    scene?.dispose();
    scene = undefined;
    groundLoading = false;
    section.removeAttribute("data-ground-ready");
  }

  function fail() {
    if (signal.aborted || !canAnimate()) return;
    failed = true;
    stopScene();
    updateProgress(0);
    onMode("failed");
  }

  function renewLoadTimer() {
    window.clearTimeout(loadTimer);
    loadTimer = window.setTimeout(fail, 20000);
  }

  function prepareGround() {
    const mounted = scene;
    if (!mounted || mounted.availableProgress === 1 || groundLoading) return;
    groundLoading = true;
    renewLoadTimer();
    void mounted.prepareGround().then(() => {
      if (scene !== mounted) return;
      groundLoading = false;
      window.clearTimeout(loadTimer);
      section.setAttribute("data-ground-ready", "");
      if (groundTarget !== undefined) {
        const now = performance.now();
        // After a visible stop, wheel and touch packets accumulated against
        // the boundary must not launch the descent or scroll the document.
        awaitingGroundInput = groundHeldSince !== undefined && now - groundHeldSince >= inputLifetimeMs;
        if (!awaitingGroundInput && now < groundInputExpiresAt) glide = scrollGlide(progress, groundTarget, glide);
        else {
          glide = undefined;
          overflow = 0;
          approachingChapter = false;
        }
        groundTarget = undefined;
      }
      requestFrame();
    }).catch(() => { if (scene === mounted) fail(); });
  }

  function moveCamera(target: number, ease: boolean, prior?: typeof glide) {
    if (!scene) return;
    awaitingGroundInput = false;
    if (target > 0 || progress > scene.availableProgress) prepareGround();
    const limit = scene.availableProgress;
    groundTarget = target > limit || progress > limit ? target : undefined;
    // A restored camera can already be on the ground. Keep its poster until
    // that exact pose is drawable, including if the user changes direction.
    if (progress > limit) { glide = undefined; return; }
    const reachable = Math.min(target, limit);
    glide = ease && reachable !== progress ? scrollGlide(progress, reachable, prior) : undefined;
    if (!glide) updateProgress(reachable);
  }

  function renderScene() {
    if (!scene) return;
    if (progress > scene.availableProgress) {
      if (section.getBoundingClientRect().bottom > 1) prepareGround();
      // Native jumps to the next section already display the fixed landed frame.
      if (progress < 1) { onMode("loading"); return; }
    }
    scene.render(progress);
    const held = groundTarget !== undefined && progress >= scene.availableProgress;
    if (held && progress === scene.availableProgress) groundHeldSince ??= performance.now();
    else groundHeldSince = undefined;
    onMode(held ? "ground-loading" : awaitingGroundInput ? "ground-ready" : "live");
  }

  function paint(time: number) {
    frame = 0;
    if (!scene) return;
    if (glide) {
      let next = glide.at(time);
      // The camera is parked from .90 and the field invitation is visible from .94.
      // Use the rest of the approach for reading before passing the gesture on.
      if (overflow > 0 && glide.to === 1 && next >= .99) next = 1;
      updateProgress(next);
      if (next === glide.to) glide = undefined;
    }
    if (!pageGlide) {
      try { renderScene(); } catch { fail(); return; }
    }
    if (progress === 1 && overflow > 0 && !touch?.owned) {
      // Allow the landed heading and link to be painted before moving the page.
      const invitation = section.querySelector('figcaption a[href="#explore-field"]');
      if (section.dataset.chapter === "landed" && invitation?.getClientRects().length) {
        pageGlide = scrollGlide(0, Math.round(overflow));
        appliedPixels = 0;
        lastReplayY = glidePeakY = window.scrollY;
        overflow = 0;
      }
    }
    // Native touch, scrollbar and keyboard reversals take precedence too.
    if (pageGlide && window.scrollY < lastReplayY - 1) pageGlide = undefined;
    if (pageGlide) {
      const pixels = Math.round(pageGlide.at(time));
      if (pixels !== appliedPixels) {
        scrollDocument(pixels - appliedPixels);
        glideMovedAt = performance.now();
      }
      appliedPixels = pixels;
      lastReplayY = window.scrollY;
      if (pixels === pageGlide.to) pageGlide = undefined;
    }
    if (glide || pageGlide || (progress === 1 && overflow > 0 && !touch?.owned)) requestFrame();
  }

  function requestFrame() {
    if (scene && !frame) frame = window.requestAnimationFrame(paint);
  }

  // Only carry a gesture into the live scene while the reader is still interacting.
  function recentLoadingTarget() {
    return loadingInput && performance.now() < loadingInput.expiresAt ? loadingInput.target : undefined;
  }

  async function startScene() {
    if (!canAnimate() || scene || loading || section.getBoundingClientRect().bottom <= 1) return;
    const attempt = new AbortController();
    loading = attempt;
    onMode("loading");
    // Give a slow connection more time while required assets are still arriving.
    renewLoadTimer();
    try {
      const module: HomeSceneModule = await import(/* webpackIgnore: true */ sceneUrl);
      if (attempt.signal.aborted) return;
      renewLoadTimer();
      const mounted = await module.mountHomeScene(canvas, { signal: attempt.signal, onAssetLoaded: renewLoadTimer });
      if (attempt.signal.aborted) { mounted.dispose(); return; }
      scene = mounted;
      window.clearTimeout(loadTimer);
      renderScene();
      if (progress > 0 && stageAtTop()) prepareGround();
      const loadingTarget = recentLoadingTarget();
      if (loadingTarget !== undefined && stageAtTop() && loadingTarget !== progress) {
        moveCamera(loadingTarget, true);
        requestFrame();
      }
      if (loadingTarget === undefined) overflow = 0;
      loadingInput = undefined;
    } catch {
      if (!attempt.signal.aborted) fail();
    } finally {
      if (loading === attempt) loading = undefined;
    }
  }

  function openFragment(hash: string) {
    let destination: HTMLElement | null = results;
    let focusTarget: HTMLElement | null | undefined = archiveHeading;
    if (hash === "#explore-field") {
      destination = chapter;
      focusTarget = chapterHeading;
    } else if (hash === "#start-field") {
      destination = ending;
      focusTarget = ending?.querySelector("h2");
    } else if (hash === "#field-reading" && reading) {
      if (readingDisclosure) readingDisclosure.open = true;
      destination = focusTarget = reading;
    } else if (hash !== "#results" && hash !== "#field") {
      return;
    }
    if (evidenceDisclosure && (destination === results || destination === reading)) evidenceDisclosure.open = true;
    resetFlightInput();
    destination?.scrollIntoView({ block: "start", behavior: "instant" });
    focusTarget?.focus({ preventScroll: true });
    return focusTarget;
  }

  function onScroll() {
    glidePeakY = Math.max(glidePeakY, window.scrollY);
    if (returnTop !== undefined) settleReturn();
    if (modalOpen()) return;
    // The first pixel of the handoff is already forward travel.
    if (window.scrollY <= 0) {
      approachingChapter = false;
      // After returning with the mouse, navigation keys belong to the visible story.
      if (document.activeElement === chapterHeading || document.activeElement === archiveHeading) section.querySelector<HTMLElement>("#main-content")?.focus({ preventScroll: true });
      void startScene();
      if (progress > 0) prepareGround();
    } else if (canAnimate()) {
      if (progress !== 1 && !(glide?.to === 1 && section.getBoundingClientRect().bottom > 1)) {
        resetFlightInput();
        // A native jump (Tab, fragment, scrollbar) bypasses the story. Re-enter at its field end.
        updateProgress(1);
        requestFrame();
      }
      if (section.getBoundingClientRect().bottom > 1) void startScene();
    }
    if (approachingChapter) {
      const bounds = chapterHeading?.getBoundingClientRect();
      if (bounds && bounds.bottom <= window.innerHeight) {
        approachingChapter = false;
        if (bounds.top >= 0) chapterHeading?.focus({ preventScroll: true });
      }
    }
  }

  function onMotionChange() {
    if (canAnimate()) {
      if (stageAtTop()) void startScene();
      else updateProgress(1);
      return;
    }
    const midStory = progress > 0 && stageAtTop();
    stopScene();
    updateProgress(0);
    onMode(failed ? "failed" : "static");
    if (midStory && !modalOpen()) openFragment("#explore-field");
  }

  // Return how much of this event belongs to the story. A crossing gesture's
  // remaining distance is carried into the document without an extra wheel tick.
  function scrollDocument(pixels: number) {
    window.scrollBy({ top: pixels, behavior: "instant" });
  }

  function advance(change: number, pixels: number, event: Event) {
    if (!event.cancelable || !change || modalOpen() || !canAnimate() || !stageAtTop() || zoomed()) return false;
    const analog = event.type === "wheel" || event.type === "touchmove";
    const pending = analog && event.type === glideSource ? glide : undefined;
    const now = performance.now();
    if (groundTarget !== undefined && now >= groundInputExpiresAt) {
      groundTarget = undefined;
      overflow = 0;
    }
    groundInputExpiresAt = now + inputLifetimeMs;
    const deferred = event.type === glideSource ? groundTarget : undefined;
    const loadingTarget = recentLoadingTarget();
    if (!scene && loadingTarget === undefined) overflow = 0;
    const previous = loadingTarget ?? deferred ?? pending?.to ?? progress;
    if (change < 0) {
      overflow = 0;
      pageGlide = undefined;
      approachingChapter = false;
    }
    if (change > 0 && previous === 1) {
      approachingChapter = true;
      if (loadingTarget === 1 || (scene && (progress < 1 || overflow > 0 || touch?.owned))) {
        event.preventDefault();
        overflow += pixels;
        if (loadingInput) loadingInput.expiresAt = now + inputLifetimeMs;
        requestFrame();
        return true;
      }
      return false;
    }
    if (change < 0 && previous === 0) return false;
    event.preventDefault();
    let wanted = previous + change;
    // A small reversal should move the visible camera back immediately, even
    // if the old notch still had more distance to travel than the new input.
    if ((groundHeldSince !== undefined && deferred !== undefined && change < 0) ||
        (pending && change * (previous - progress) < 0 && change * (wanted - progress) < 0)) {
      wanted = progress + change;
    }
    const target = Number(Math.min(1, Math.max(0, wanted)).toFixed(7));
    glideSource = event.type;
    if (!scene) loadingInput = { target, expiresAt: now + inputLifetimeMs };
    else moveCamera(target, analog, pending);
    void startScene();
    requestFrame();
    if (wanted >= 1) {
      approachingChapter = true;
      const excess = (wanted - 1) / change * pixels;
      if (excess > 0) overflow += excess;
    }
    return true;
  }

  function inStory(target: EventTarget | null) {
    return target instanceof Element && section.contains(target) && !target.closest(protectedInput);
  }

  function onWheel(event: WheelEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        !inStory(event.target) || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? section.clientHeight : 1;
    const pixels = event.deltaY * unit;
    advance(pixels / (3 * section.clientHeight), pixels, event);
  }

  function onKey(event: KeyboardEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
        (event.shiftKey && event.key !== " ")) return;
    if (!(event.target === document.body || inStory(event.target))) {
      const target = event.target;
      // A previous link in the archive can retain focus after a mouse return.
      // Keep activation, text input and Tab native, and allow the visible stage's scroll keys.
      if (!(target instanceof Element) || target.closest(protectedInput) ||
          target.getBoundingClientRect().top < window.innerHeight || !stageAtTop()) return;
    }
    if (event.key === " " && event.target instanceof Element && event.target.closest("a,button")) return;
    const steps: Record<string, number> = { ArrowDown: .04, ArrowUp: -.04, PageDown: .2, PageUp: -.2, " ": event.shiftKey ? -.2 : .2 };
    const change = steps[event.key];
    if (change && advance(change, Math.sign(change) * (Math.abs(change) === .04 ? 40 : .875 * section.clientHeight), event)) {
      if (change < 0 && event.target instanceof Element && event.target.closest('a[href="#explore-field"]')) {
        section.querySelector<HTMLElement>("#main-content")?.focus({ preventScroll: true });
      }
    }
  }

  function startTouch(event: TouchEvent) {
    const point = event.touches[0];
    touch = event.touches.length === 1 && inStory(event.target) && canAnimate() && stageAtTop() && !zoomed()
      ? { id: point.identifier, x: point.clientX, y: point.clientY, owned: false } : null;
  }

  function moveTouch(event: TouchEvent) {
    if (!touch || event.defaultPrevented || event.touches.length !== 1 || modalOpen() || !canAnimate() || zoomed()) { touch = null; return; }
    const point = event.touches[0];
    if (point.identifier !== touch.id) return;
    const pixels = touch.y - point.clientY;
    const horizontal = touch.x - point.clientX;
    touch.x = point.clientX;
    touch.y = point.clientY;
    if (Math.abs(horizontal) > Math.abs(pixels)) return;
    if (advance(pixels / (1.5 * section.clientHeight), pixels, event)) {
      touch.owned = true;
    } else if (touch.owned && event.cancelable) {
      event.preventDefault();
    }
  }

  function endTouch() {
    touch = null;
    if (overflow > 0) requestFrame();
  }

  function remember() {
    try { sessionStorage.setItem(reloadKey, JSON.stringify({ url: location.href, progress, scrollY: window.scrollY })); }
    catch { /* A blocked store must never interrupt navigation. */ }
  }

  function followHistory() {
    const saved = history.state?.homeFlightReturn;
    if (saved?.url === location.href && Number.isFinite(saved.progress) && Number.isFinite(saved.scrollY)) {
      const source = document.getElementById(saved.sectionId);
      const link = Array.from(source?.querySelectorAll("a") ?? []).find(anchor => anchor.getAttribute("href") === saved.hash);
      if (link) {
        resetFlightInput();
        if (evidenceDisclosure) evidenceDisclosure.open = saved.archiveOpen;
        if (readingDisclosure) readingDisclosure.open = saved.readingOpen;
        updateProgress(canAnimate() ? saved.progress : 0);
        requestFrame();
        // A card's focus handler positions the rail. Restore the reader's exact
        // position afterwards, including offsets partway through a card.
        link.focus({ preventScroll: true });
        window.scrollTo({ top: saved.scrollY, behavior: "instant" });
        return link;
      }
    }
    return openFragment(location.hash);
  }

  section.closest("main")?.addEventListener("click", event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    const hash = link?.getAttribute("href");
    const source = link?.closest("section[id]");
    if (!hash || !homeFragments.has(hash) || !source) return;
    event.preventDefault();
    if (hash !== location.hash) {
      const homeFlightReturn = {
        url: location.href, sectionId: source.id, hash, progress, scrollY: window.scrollY,
        archiveOpen: evidenceDisclosure?.open, readingOpen: readingDisclosure?.open,
      };
      history.replaceState({ ...(history.state ?? initialPageState), homeFlightReturn }, "");
      history.pushState(null, "", hash);
    }
    openFragment(hash);
  }, { signal });
  // A deliberate reversal anywhere on the page interrupts the residual handoff.
  window.addEventListener("wheel", event => {
    if (event.deltaY < 0) pageGlide = undefined;
    noteReturn(event);
  }, { signal, passive: true, capture: true });
  window.addEventListener("pointerdown", event => {
    if (event.pointerType === "mouse" || (event.target instanceof Element && event.target.closest("a,button,summary"))) {
      pageGlide = undefined;
    }
  }, { signal, passive: true });
  for (const input of ["pointerdown", "touchstart", "keydown", "popstate", "hashchange"]) {
    window.addEventListener(input, cancelReturn, { signal, passive: true, capture: true });
  }
  section.addEventListener("wheel", onWheel, { signal, passive: false });
  section.addEventListener("touchstart", startTouch, { signal, passive: true });
  section.addEventListener("touchmove", moveTouch, { signal, passive: false });
  section.addEventListener("touchend", endTouch, { signal });
  section.addEventListener("touchcancel", () => {
    if (touch?.owned) overflow = 0;
    touch = null;
  }, { signal });
  window.addEventListener("keydown", onKey, { signal });
  window.addEventListener("scroll", onScroll, { signal, passive: true });
  window.addEventListener("resize", requestFrame, { signal });
  window.addEventListener("pagehide", remember, { signal });
  // During traversal, hashchange follows the browser's own scroll restoration.
  window.addEventListener("hashchange", followHistory, { signal });
  reduced.addEventListener("change", onMotionChange, { signal });
  canvas.addEventListener("webglcontextlost", fail, { signal });

  if (restored) {
    if (["#results", "#field", "#field-reading"].includes(location.hash)) openFragment(location.hash);
    window.scrollTo({ top: restored.scrollY, behavior: "instant" });
  } else if (location.hash || history.state?.homeFlightReturn) {
    const fragment = location.hash;
    const initialFocus = followHistory();
    // Some browsers perform the initial native fragment jump after hydration.
    // A history traversal may also restore the previous registration link's scroll
    // after pageshow while focus stays on the archive heading.
    function settleInitialFragment() {
      fragmentFrame = window.requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (location.hash === fragment && (focused === document.getElementById(fragment.slice(1)) || focused === initialFocus)) {
          followHistory();
        }
      });
    }
    if (document.readyState === "complete") settleInitialFragment();
    else window.addEventListener("pageshow", settleInitialFragment, { signal, once: true });
  }
  if (!stageAtTop() && canAnimate()) progress = 1;
  updateProgress(canAnimate() ? progress : 0);
  onMotionChange();

  return () => {
    events.abort();
    cancelReturn();
    window.cancelAnimationFrame(fragmentFrame);
    stopScene();
  };
}
