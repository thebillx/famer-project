import { expect, test, type Page } from "@playwright/test";

const viewport = { width: 1100, height: 720 };
const flightPixels = 3 * viewport.height;

test.use({ viewport, channel: "chrome", launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

async function openFlight(page: Page) {
  await page.goto("/");
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true", { timeout: 25_000 });
  const size = page.viewportSize()!;
  await page.mouse.move(size.width / 2, size.height / 2);
}

function watchLanding(page: Page) {
  return page.evaluateHandle(() => {
    const journey = document.querySelector<HTMLElement>("#journey")!;
    const viewer = journey.querySelector<HTMLElement>("#viewer")!;
    const title = viewer.querySelector("h1")!;
    const canvas = viewer.querySelector("canvas")!;
    const images = viewer.querySelectorAll("canvas, picture img");
    const backdrop = journey.previousElementSibling!.querySelector<HTMLImageElement>("img")!;
    const result = { centeredFrames: 0, released: false, splitImage: false };
    let renderedField = false;
    // The scene writes its draw count after painting each camera position.
    new MutationObserver(() => {
      if (Number(journey.style.getPropertyValue("--flight-progress")) >= .90 && Number(canvas.dataset.draws) > 0) {
        renderedField = true;
      }
    }).observe(canvas, { attributes: true, attributeFilter: ["data-draws"] });
    const shown = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });

    function inViewport(el: Element) {
      const box = el.getBoundingClientRect();
      return shown(el) && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight;
    }

    function sample() {
      if (scrollY > 1) result.released = true;
      const link = viewer.querySelector<HTMLAnchorElement>('a[href="#explore-field"]');
      if (!result.released && renderedField && title.textContent === "เริ่มจากแปลงของคุณ" && link && inViewport(link) && inViewport(title)) {
        const box = link.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        if (Math.abs(viewer.getBoundingClientRect().top) <= 1 && link.contains(hit)) result.centeredFrames++;
      }
      // At the seam, an independently moving field over the pinned field
      // would paint the same canal twice at different vertical positions.
      if (scrollY > 1 && scrollY < innerHeight - 1 && backdrop.complete && shown(backdrop)) {
        const backdropTop = backdrop.getBoundingClientRect().top;
        for (const image of images) {
          const box = image.getBoundingClientRect();
          if (shown(image) && box.bottom > 0 && box.bottom < innerHeight - 1 && Math.abs(box.top - backdropTop) > 1) {
            result.splitImage = true;
          }
        }
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
    return result;
  });
}

for (const packets of [1, 22]) {
  const gesture = packets === 1 ? "one large wheel input" : "a sustained series of wheel inputs";
  test(`${gesture} shows the landed field and link before releasing every excess pixel`, async ({ page }) => {
    await openFlight(page);
    const landing = await watchLanding(page);
    const pixels = flightPixels + 480;
    for (let i = 0; i < packets; i++) {
      await page.mouse.wheel(0, pixels / packets);
      if (i + 1 < packets) await page.waitForTimeout(70);
    }

    // No more input is sent. Both the crossing packet and any packets
    // received during the landing must reach the document exactly once.
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(480);
    await expect.poll(() => landing.evaluate(state => state.released)).toBe(true);
    const state = await landing.jsonValue();
    expect(state.centeredFrames, "landed title and hit-testable link were centered across a paint").toBeGreaterThanOrEqual(2);
    expect(state.splitImage, "the scroll handoff shows a single field").toBe(false);
  });
}

async function openAtApproach(page: Page) {
  await openFlight(page);
  // Establish the approach pose with fresh input, independently of GPU decode time.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 100);
  for (let i = 0; i < 4; i++) await page.keyboard.press("PageDown");
  const journey = page.locator("#journey");
  await expect.poll(async () => {
    await page.clock.runFor(32);
    return journey.evaluate(el => Number((el as HTMLElement).style.getPropertyValue("--flight-progress")));
  }).toBeGreaterThan(.518);
  await page.clock.runFor(2000);
  await expect(journey).toHaveCSS("--flight-progress", "0.8");
}

async function crossFromApproach(page: Page) {
  await openAtApproach(page);
  const canvas = page.locator("#flight");
  await canvas.dispatchEvent("wheel", { deltaY: flightPixels * .2 + 360 });
  await page.clock.runFor(32);
  return canvas;
}

test("reversing a crossing gesture cancels the queued page movement", async ({ page }) => {
  const canvas = await crossFromApproach(page);
  await canvas.dispatchEvent("wheel", { deltaY: -flightPixels * .15 });
  await page.clock.runFor(2_500);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  const progress = await page.locator("#journey").evaluate(el => Number(el.style.getPropertyValue("--flight-progress")));
  expect(progress).toBeLessThan(.8);
  await page.clock.resume();
});

for (const action of ["skip to evidence", "reduce motion"] as const) {
  test(`choosing to ${action} during landing cancels any pending page movement`, async ({ page }) => {
    await crossFromApproach(page);
    const heading = page.locator(action === "skip to evidence" ? "#results h2" : "#explore-field h2").first();
    if (action === "skip to evidence") {
      await page.locator('#journey header a[href="#results"]').press("Enter");
    } else {
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
    await expect(heading).toBeFocused();
    const y = await page.evaluate(() => scrollY);
    await page.clock.runFor(2_500);
    expect(await page.evaluate(() => scrollY)).toBe(y);
    await expect(heading).toBeInViewport();
    await page.clock.resume();
  });
}

test("a second finger drag preserves the unspent travel from landing", async ({ page }) => {
  const height = 844;
  await page.setViewportSize({ width: 390, height });
  await openAtApproach(page);
  await page.clock.resume();
  const input = await page.context().newCDPSession(page);
  await input.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  async function drag(pixels: number) {
    const point = (y: number) => [{ x: 190, y, id: 1 }];
    await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(700) });
    for (let i = 1; i <= 4; i++) {
      await page.waitForTimeout(80);
      await input.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(700 - pixels * i / 4) });
    }
    // Lift from rest so both native drags have the same travel without a fling.
    await page.waitForTimeout(200);
    await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }

  const excess = Math.round(600 - .2 * 1.5 * height);
  await drag(600);
  await page.waitForFunction(limit => scrollY > 1 && scrollY < limit / 2, excess);
  const nativeStart = await page.evaluate(() => scrollY);
  await drag(200);
  await page.waitForTimeout(1_600);
  const afterContinuation = await page.evaluate(() => scrollY);
  // Use the same part of the canvas for the native control. Starting farther
  // down hits the cards and Chrome can deliver different compositor deltas.
  await page.evaluate(y => window.scrollTo({ top: y, behavior: "instant" }), nativeStart);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(nativeStart);
  await drag(200);
  const nativeDistance = await page.evaluate(() => scrollY) - nativeStart;
  expect(nativeDistance).toBeGreaterThan(0);
  expect(Math.abs(afterContinuation - excess - nativeDistance)).toBeLessThan(3);
  await input.detach();
});
