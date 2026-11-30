import { wheelDuration, wheelGlide } from "./wheel-motion";

type HomeScene = {
  render(progress: number): void;
  dispose(): void;
};

type HomeSceneModule = {
  mountHomeScene(canvas: HTMLCanvasElement, options: { signal: AbortSignal }): Promise<HomeScene>;
};

export type FlightMode = "static" | "loading" | "live" | "failed";

const reloadKey = "agriscope.home-flight.position";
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

export function bindHomeFlight(
  section: HTMLElement,
  canvas: HTMLCanvasElement,
  results: HTMLElement,
  onProgress: (progress: number) => void,
  onMode: (mode: FlightMode) => void,
) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const staticRequested = new URLSearchParams(location.search).get("motion") === "reduce";
  const events = new AbortController();
  const { signal } = events;
  const restored = savedPosition();
  let progress = restored?.progress ?? 0;
  let glide: ReturnType<typeof wheelGlide> | undefined;
  let lastWheel = -Infinity;
  let failed = false;
  let scene: HomeScene | undefined;
  let loading: AbortController | undefined;
  let loadTimer = 0;
  let frame = 0;
  let fragmentFrame = 0;
  let approachingChapter = false;
  let touch: { id: number; x: number; y: number; owned: boolean; excess: number } | null = null;

  const modalOpen = () => document.querySelector("dialog[open]") !== null;
  const canAnimate = () => !staticRequested && !reduced.matches && !failed;
  const stageAtTop = () => Math.abs(section.getBoundingClientRect().top) <= 1;
  const zoomed = () => Math.abs((window.visualViewport?.scale ?? 1) - 1) > .01;
  const chapter = document.getElementById("explore-field");
  const chapterHeading = chapter?.querySelector("h2");
  const archiveHeading = results.querySelector("h2");
  const reading = results.querySelector<HTMLElement>("#field-reading");
  const evidenceDisclosure = results.closest("details");
  const ending = document.getElementById("start-field");

  function updateProgress(next: number) {
    progress = Number(Math.min(1, Math.max(0, next)).toFixed(7));
    section.style.setProperty("--flight-progress", String(progress));
    section.toggleAttribute("data-settled", progress === 1);
    onProgress(progress);
  }

  function stopScene() {
    window.clearTimeout(loadTimer);
    window.cancelAnimationFrame(frame);
    frame = 0;
    glide = undefined;
    loading?.abort();
    loading = undefined;
    scene?.dispose();
    scene = undefined;
  }

  function fail() {
    if (signal.aborted || !canAnimate()) return;
    failed = true;
    stopScene();
    updateProgress(0);
    onMode("failed");
  }

  function paint(time: number) {
    frame = 0;
    if (!scene) return;
    if (glide) {
      const next = glide.at(time);
      updateProgress(next);
      if (next === glide.to) glide = undefined;
    }
    try { scene.render(progress); } catch { fail(); }
    if (glide) requestFrame();
  }

  function requestFrame() {
    if (scene && !frame) frame = window.requestAnimationFrame(paint);
  }

  async function startScene() {
    if (!canAnimate() || scene || loading || section.getBoundingClientRect().bottom <= 1) return;
    const attempt = new AbortController();
    loading = attempt;
    onMode("loading");
    // A stalled transfer must eventually release native scrolling.
    loadTimer = window.setTimeout(fail, 20000);
    try {
      const module: HomeSceneModule = await import(/* webpackIgnore: true */ sceneUrl);
      if (attempt.signal.aborted) return;
      const mounted = await module.mountHomeScene(canvas, { signal: attempt.signal });
      if (attempt.signal.aborted) { mounted.dispose(); return; }
      scene = mounted;
      window.clearTimeout(loadTimer);
      scene.render(progress);
      onMode("live");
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
      const details = reading.closest("details");
      if (details) details.open = true;
      destination = focusTarget = reading;
    } else if (hash !== "#results" && hash !== "#field") {
      return;
    }
    if (evidenceDisclosure && (destination === results || destination === reading)) evidenceDisclosure.open = true;
    approachingChapter = false;
    destination?.scrollIntoView({ block: "start", behavior: "instant" });
    focusTarget?.focus({ preventScroll: true });
    return focusTarget;
  }

  function onScroll() {
    if (modalOpen()) return;
    if (stageAtTop()) {
      approachingChapter = false;
      // After returning with the mouse, navigation keys belong to the visible story.
      if (document.activeElement === chapterHeading || document.activeElement === archiveHeading) section.querySelector<HTMLElement>("#main-content")?.focus({ preventScroll: true });
      void startScene();
    } else if (canAnimate()) {
      if (progress !== 1 && !(glide?.to === 1 && section.getBoundingClientRect().bottom > 1)) {
        glide = undefined;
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

  function advance(change: number, pixels: number, event: Event, carry = scrollDocument, duration = 0) {
    if (!event.cancelable || !change || modalOpen() || !canAnimate() || !stageAtTop() || zoomed()) return false;
    const previous = duration > 0 ? glide?.to ?? progress : progress;
    if (change > 0 && previous === 1) { approachingChapter = true; return false; }
    if (change < 0 && previous === 0) return false;
    event.preventDefault();
    let wanted = previous + change;
    // A small reversal should move the visible camera back immediately, even
    // if the old notch still had more distance to travel than the new input.
    if (glide && change * (previous - progress) < 0 && change * (wanted - progress) < 0) {
      wanted = progress + change;
    }
    const target = Number(Math.min(1, Math.max(0, wanted)).toFixed(7));
    glide = scene && duration > 16 && target !== progress ? wheelGlide(progress, target, duration) : undefined;
    if (!glide) updateProgress(target);
    void startScene();
    requestFrame();
    if (wanted >= 1) {
      approachingChapter = true;
      const excess = (wanted - 1) / change * pixels;
      if (excess > 0) carry(excess);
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
    const now = performance.now();
    const duration = wheelDuration(pixels, now - lastWheel);
    lastWheel = now;
    advance(pixels / (3 * section.clientHeight), pixels, event, scrollDocument, duration);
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
      ? { id: point.identifier, x: point.clientX, y: point.clientY, owned: false, excess: 0 } : null;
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
    const contact = touch;
    // WebKit shifts touch coordinates if the document moves beneath a canceled
    // pan. Carry this contact's excess on lift; new pans are immediately native.
    const remaining = pixels + contact.excess;
    contact.excess = 0;
    if (advance(remaining / (1.5 * section.clientHeight), remaining, event, excess => { contact.excess = excess; })) {
      contact.owned = true;
    } else if (contact.owned && event.cancelable) {
      event.preventDefault();
      if (progress === 1) contact.excess = Math.max(0, remaining);
    }
  }

  function endTouch() {
    if (touch?.excess) scrollDocument(touch.excess);
    touch = null;
  }

  function remember() {
    try { sessionStorage.setItem(reloadKey, JSON.stringify({ url: location.href, progress, scrollY: window.scrollY })); }
    catch { /* A blocked store must never interrupt navigation. */ }
  }

  section.closest("main")?.addEventListener("click", event => {
    // Reopening the current fragment does not emit hashchange.
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (link?.getAttribute("href") === location.hash && openFragment(location.hash)) event.preventDefault();
  }, { signal });
  section.addEventListener("wheel", onWheel, { signal, passive: false });
  section.addEventListener("touchstart", startTouch, { signal, passive: true });
  section.addEventListener("touchmove", moveTouch, { signal, passive: false });
  section.addEventListener("touchend", endTouch, { signal });
  section.addEventListener("touchcancel", () => { touch = null; }, { signal });
  window.addEventListener("keydown", onKey, { signal });
  window.addEventListener("scroll", onScroll, { signal, passive: true });
  window.addEventListener("resize", requestFrame, { signal });
  window.addEventListener("pagehide", remember, { signal });
  window.addEventListener("hashchange", () => { openFragment(location.hash); }, { signal });
  reduced.addEventListener("change", onMotionChange, { signal });
  canvas.addEventListener("webglcontextlost", fail, { signal });

  if (restored) {
    if (["#results", "#field", "#field-reading"].includes(location.hash)) openFragment(location.hash);
    window.scrollTo({ top: restored.scrollY, behavior: "instant" });
  } else if (location.hash) {
    const fragment = location.hash;
    const initialFocus = openFragment(fragment);
    // Some browsers perform the initial native fragment jump after hydration.
    // A history traversal may also restore the previous registration link's scroll
    // after pageshow while focus stays on the archive heading.
    function settleInitialFragment() {
      fragmentFrame = window.requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (location.hash === fragment && (focused === document.getElementById(fragment.slice(1)) || focused === initialFocus)) {
          openFragment(fragment);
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
    window.cancelAnimationFrame(fragmentFrame);
    stopScene();
  };
}
