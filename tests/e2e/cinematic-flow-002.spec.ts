import { expect, test as base, type CDPSession, type Locator, type Page } from "@playwright/test";
import archive from "../../apps/web/public/product/mae-hia/manifest.json";

const test = base.extend<{ sceneRequests: string[] }>({
  sceneRequests: [async ({ page }, use) => {
    const scenes: string[] = [];
    const unexpected: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.endsWith(".mp4") || path.startsWith("/api/")) unexpected.push(path);
      if (path === "/cinematic/home-scene.js" || path.startsWith("/cinematic/models/")) scenes.push(path);
    });
    await page.route("**/api/**", route => route.abort());
    await use(scenes);
    expect(unexpected, "the public journey uses local scene assets and public HTML").toEqual([]);
  }, { auto: true }],
});
const softwareWebGL = process.env.CINEMATIC_SOFTWARE_WEBGL === "1";
// The software lane forces SwiftShader, the renderer a GPU-less CI runner uses.
const softwareFlags = ["--disable-dev-shm-usage", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
test.use({ channel: "chrome", launchOptions: { args: softwareWebGL ? softwareFlags : ["--enable-unsafe-swiftshader"] } });
// Home shows the still journey when WebGL draws on the CPU. CI has no GPU, so it
// runs two software lanes: the still lane checks that real behaviour, and the 3D
// lane (CINEMATIC_FORCE_3D=1) presents SwiftShader as a GPU so the 3D flight's
// behaviour keeps CI coverage. Only frame-timing claims need a hardware GPU.
const force3D = softwareWebGL && process.env.CINEMATIC_FORCE_3D === "1";
const stillLane = softwareWebGL && !force3D;
const softwareStillReason = "software WebGL intentionally receives the still journey; the 3D lane and hardware GPU runs cover the flight";
const softwareTimingReason = "software WebGL draws ground frames too slowly to measure flight timing; verified on hardware GPU runs";

// Test-only: hide the software renderer from Home's detection, nothing else.
function presentSoftwareRendererAsGpu() {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, options?: Record<string, unknown>) {
    if (options && "failIfMajorPerformanceCaveat" in options) {
      options = { ...options };
      delete options.failIfMajorPerformanceCaveat;
    }
    return getContext.call(this, type, options);
  } as typeof getContext;
  for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
    const getParameter = proto.getParameter;
    proto.getParameter = function (this: WebGLRenderingContext, name: number) {
      // UNMASKED_RENDERER_WEBGL and RENDERER
      if (name === 0x9246 || name === 0x1f01) return "CI 3D lane renderer";
      return getParameter.call(this, name);
    };
  }
}
test.beforeEach(async ({ page }) => {
  if (force3D) await page.addInitScript(presentSoftwareRendererAsGpu);
});

const desktop = { width: 1280, height: 800 };
const portrait = { width: 390, height: 844 };
const archiveInvitation = (page: Page) => page.locator("#results").getByRole("link", { name: "ลองกับแปลงของคุณ" });
const realHeading = (page: Page) => page.locator("#results").getByRole("heading", { name: "แม่เหียะ เชียงใหม่" });
const archiveDisclosure = (page: Page) => page.locator("details").filter({ has: page.locator("#results") });
const explore = (page: Page) => page.locator("#explore-field");
const exploreHeading = (page: Page) => explore(page).getByRole("heading", { level: 2 });
const cardTrack = (page: Page) => explore(page).getByRole("list");
const cards = (page: Page) => cardTrack(page).getByRole("listitem");
const ending = (page: Page) => page.locator("#start-field");
const registerLink = (page: Page) => ending(page).getByRole("link", { name: "สมัครสมาชิก", exact: true });
const loginLink = (page: Page) => ending(page).getByRole("link", { name: "เข้าสู่ระบบ", exact: true });
const nextCard = (page: Page) => explore(page).getByRole("button", { name: "การ์ดถัดไป" });
const previousCard = (page: Page) => explore(page).getByRole("button", { name: "การ์ดก่อนหน้า" });
const readingSummary = (page: Page) => page.locator("#results details > summary").filter({ hasText: "ที่มาของภาพและวิธีอ่านค่า" });

async function live(page: Page) {
  test.skip(stillLane, softwareStillReason);
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true", { timeout: 25_000 });
  const canvas = page.locator("canvas#flight");
  await expect(canvas).toBeInViewport();
  await expect.poll(() => canvas.evaluate(node => Number(node.dataset.triangles))).toBeGreaterThan(1000);
  await expect.poll(() => canvas.evaluate(node => Number(node.dataset.draws))).toBeGreaterThan(1);
  await expect(page.locator("#viewer canvas")).toHaveCount(1);
  await expect(page.locator("main video")).toHaveCount(0);
  return canvas;
}

// The rendered camera only. The caption's progress track is a DOM overlay whose
// scaled edge pixel can rasterize differently after a reversal.
function cameraFrame(canvas: Locator) {
  return canvas.screenshot({ style: "#viewer figcaption { visibility: hidden !important; }" });
}
// A slow software renderer can present a finished pose after the page reports it.
async function settledFrame(canvas: Locator) {
  let frame = await cameraFrame(canvas), same = 0;
  await expect.poll(async () => {
    const previous = frame;
    frame = await cameraFrame(canvas);
    same = frame.equals(previous) ? same + 1 : 0;
    return same;
  }, { message: "the camera picture settles", intervals: [250] }).toBe(2);
  return frame;
}
// Every pixel must match. A failure reports where the pictures differ, so a CI log
// is enough to tell a late frame from a changed one.
async function expectSameFrame(canvas: Locator, expected: Buffer) {
  let actual = await cameraFrame(canvas);
  const start = Date.now();
  while (!actual.equals(expected) && Date.now() - start < 1_500) {
    await new Promise(resolve => setTimeout(resolve, 100));
    actual = await cameraFrame(canvas);
    if (actual.equals(expected)) console.log(`${test.info().title}: the camera picture was ${Date.now() - start} ms late`);
  }
  if (actual.equals(expected)) return;
  await test.info().attach("expected-frame", { body: expected, contentType: "image/png" });
  await test.info().attach("actual-frame", { body: actual, contentType: "image/png" });
  const blank = await canvas.page().context().newPage();
  const difference = await blank.evaluate(async sources => {
    const [a, b] = await Promise.all(sources.map(async source => {
      const image = new Image();
      image.src = "data:image/png;base64," + source;
      await image.decode();
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    }));
    let pixels = 0, largest = 0, left = Infinity, top = Infinity, right = -1, bottom = -1;
    for (let i = 0; i < a.data.length; i += 4) {
      const change = Math.max(...[0, 1, 2].map(channel => Math.abs(a.data[i + channel] - b.data[i + channel])));
      if (!change) continue;
      const x = i / 4 % a.width, y = Math.floor(i / 4 / a.width);
      pixels++;
      largest = Math.max(largest, change);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { pixels, largest, left, top, right, bottom, sizes: [a.width, a.height, b.width, b.height] };
  }, [expected, actual].map(frame => frame.toString("base64")));
  await blank.close();
  throw new Error("The camera picture changed: " + JSON.stringify(difference));
}
function progress(page: Page) {
  return page.locator("#journey").evaluate(el => Number(el.style.getPropertyValue("--flight-progress")));
}
async function wheel(page: Page, delta: number) {
  const size = page.viewportSize()!;
  await page.mouse.move(size.width * .52, size.height * .48);
  await page.mouse.wheel(0, delta);
}
async function swipe(input: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }) {
  await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; step <= 8; step++) {
    const x = from.x + (to.x - from.x) * step / 8;
    const y = from.y + (to.y - from.y) * step / 8;
    await input.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  }
  await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
async function at(page: Page, expected: number) {
  await expect.poll(() => progress(page)).toBeCloseTo(expected, 4);
}
// Software WebGL in CI can need longer than the input lifetime to draw the
// deferred ground. Tests about other behaviour start with it already drawable.
async function groundReady(page: Page) {
  await expect(page.locator("#journey")).toHaveAttribute("data-ground-ready", "", { timeout: 60_000 });
}
async function prepareGround(page: Page) {
  // Let the first notch settle: a reversal during its glide starts from the visible camera.
  const pixels = 24;
  await wheel(page, pixels);
  await at(page, pixels / (3 * page.viewportSize()!.height));
  await groundReady(page);
  await wheel(page, -pixels);
  await at(page, 0);
}

async function expectWheelResponse(page: Page, fractionTraveled: () => Promise<number>) {
  // Normalized distance for the reference wheel gesture, timed from its final packet.
  await page.clock.runFor(100);
  const early = await fractionTraveled();
  expect(early).toBeGreaterThan(.05);
  expect(early).toBeLessThan(.25);
  await page.clock.runFor(300);
  const late = await fractionTraveled();
  // Slow enough that one mouse notch is still moving when the next arrives.
  expect(late).toBeGreaterThan(.5);
  expect(late).toBeLessThan(.75);
}

async function expectArchive(page: Page) {
  const evidence = page.locator("#results");
  await expect(evidence.getByRole("heading", { name: "แม่เหียะ เชียงใหม่" })).toBeVisible();
  const ndvi = [archive.comparison.beforeNdvi, archive.comparison.afterNdvi];
  const dates = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  for (const [index, observation] of archive.observations.entries()) {
    const figure = evidence.locator("figure").filter({ has: page.locator('time[datetime="' + observation.date + '"]') });
    await expect(figure.locator("time")).toHaveText(dates.format(new Date(observation.date)));
    await expect(figure).toContainText("NDVI " + ndvi[index].toFixed(3));
    const image = figure.getByRole("img");
    await expect(image).toHaveAttribute("src", observation.image);
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(archive.context.width);
  }
  await expect(evidence.getByText(`ต่างกัน ${archive.comparison.deltaNdvi.toFixed(3)}`, { exact: true })).toBeVisible();
  const license = evidence.getByRole("link", { name: "เงื่อนไขการใช้ภาพดาวเทียม" });
  await expect(license).toHaveAttribute("href", archive.licenseUrl);
  await expect(evidence.locator("p").filter({ hasText: archive.attribution })).toBeVisible();
  await expect(archiveDisclosure(page)).toHaveAttribute("open");
  await expect(archiveInvitation(page)).toBeVisible();
  await expect(archiveInvitation(page)).toHaveAttribute("href", "#start-field");
}

async function expectSources(page: Page) {
  await readingSummary(page).click();
  await expectSourceRecords(page);
}

async function expectSourceRecords(page: Page) {
  const sources = page.locator("#results details").filter({ has: page.getByText("ที่มาของภาพและวิธีอ่านค่า", { exact: true }) });
  await expect(sources).toHaveAttribute("open");
  await expect(sources).toContainText(archive.comparison.commonPixels + " จาก " + archive.comparison.totalPixels + " จุด");
  await expect(sources).toContainText(archive.comparison.deltaNdvi.toFixed(5).replace("-", "−"));
  for (const observation of archive.observations) {
    await expect(sources.locator('a[href="' + observation.sourceUrl + '"]')).toBeVisible();
    await expect(sources.locator('img[src="' + observation.detailImage + '"]')).toBeVisible();
  }
}

async function expectStatic(page: Page) {
  await expect(page.locator("#journey[data-enhanced=true]")).toHaveCount(0);
  const height = await page.locator("#journey").evaluate(el => el.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  const hero = page.locator("#journey");
  await expect(hero.getByRole("link", { name: "ดูวิธีใช้" })).toHaveAttribute("href", "#explore-field");
  await expect(hero.getByRole("link", { name: "ดูภาพนิ่งแปลงนาริมคลอง" })).toHaveAttribute("href", "/cinematic/home-flight/field-desktop.jpg");
  await expectEnding(page);
}

async function expectEnding(page: Page) {
  const story = page.locator("#journey, #explore-field");
  await expect(story.getByRole("button", { name: /สมัครสมาชิก/ })).toHaveCount(0);
  await expect(story.getByRole("link", { name: /สมัครสมาชิก/ })).toHaveCount(0);
  await expect(page.locator('a[href="/login?mode=register"]')).toHaveCount(1);
  await expect(registerLink(page)).toHaveAttribute("href", "/login?mode=register");
  await expect(loginLink(page)).toHaveAttribute("href", "/login?mode=login");
  await expect(cards(page)).toHaveCount(3);
  const order = await page.locator("#explore-field, #results, #start-field").evaluateAll(nodes => nodes.map(node => node.id));
  expect(order).toEqual(["explore-field", "results", "start-field"]);
}

async function expectStackedCards(page: Page) {
  await expect(cards(page)).toHaveCount(3);
  const boxes = await cards(page).evaluateAll(items => items.map(item => {
    const { top, bottom, left, right } = item.getBoundingClientRect();
    return { top, bottom, left, right };
  }));
  for (const [index, box] of boxes.entries()) {
    expect(box.left).toBeGreaterThanOrEqual(-1);
    expect(box.right).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    if (index) expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1].bottom - 1);
    const heading = cards(page).nth(index).getByRole("heading");
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeInViewport({ ratio: .99 });
  }
  await expect(nextCard(page)).toBeHidden();
}

for (const [format, viewport] of [["desktop", desktop], ["portrait", portrait]] as const) {
  test.describe(format, () => {
    test.use({ viewport, hasTouch: format === "portrait" });
    test("renders distinct reversible 3D views while the document stays still", async ({ page }) => {
      await page.goto("/");
      const canvas = await live(page);
      await prepareGround(page);
      const size = await canvas.boundingBox();
      expect(size!.width).toBe(viewport.width);
      expect(size!.height).toBe(viewport.height);
      await expect(page.getByRole("button", { name: /เล่นเที่ยวบิน|play/i })).toHaveCount(0);
      const distance = Math.round(viewport.height * .75);
      await wheel(page, distance);
      await at(page, distance / (3 * viewport.height));
      const early = await settledFrame(canvas);
      const chapter = await page.locator("#journey").getAttribute("data-chapter");
      await wheel(page, distance * 2);
      await at(page, distance / viewport.height);
      expect((await cameraFrame(canvas)).equals(early)).toBe(false);
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await expect(page.locator("#viewer figcaption h1")).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("link", { name: "ดูภาพดาวเทียมจริง" })).toBeInViewport();
      const held = await settledFrame(canvas);
      await page.waitForTimeout(250);
      expect((await cameraFrame(canvas)).equals(held)).toBe(true);
      await wheel(page, -distance * 2);
      await at(page, distance / (3 * viewport.height));
      await expectSameFrame(canvas, early);
      await expect(page.locator("#journey")).toHaveAttribute("data-chapter", chapter!);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    });

    test("releases the wheel into the card chapter, focuses its heading, and allows native return", async ({ page }) => {
      await page.goto("/");
      await live(page);
      await prepareGround(page);
      await wheel(page, viewport.height * 2.88);
      await at(page, .96);
      await expect(page.getByRole("heading", { level: 1, name: "เริ่มจากแปลงของคุณ" })).toBeInViewport();
      const remainder = Math.ceil(viewport.height * .12);
      await wheel(page, remainder + 120);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
      await wheel(page, viewport.height - 120);
      await expect(exploreHeading(page)).toBeInViewport();
      await expect(exploreHeading(page)).toBeFocused();
      await expect(page.locator("#journey ~ section").first()).toHaveAttribute("id", "explore-field");
      await wheel(page, -viewport.height * 1.5);
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      await wheel(page, -viewport.height * .6);
      await expect.poll(() => progress(page)).toBeLessThan(.999);
    });

    test("vertical wheel exposes the three product cards, reverses, then releases into the ending", async ({ page }) => {
      await page.goto("/#explore-field");
      await expect(exploreHeading(page)).toBeFocused();
      await expect(previousCard(page)).toBeDisabled();
      await expect(nextCard(page)).toBeEnabled();
      await expect(archiveDisclosure(page)).not.toHaveAttribute("open");
      await expectEnding(page);
      const start = await page.evaluate(() => window.scrollY);
      const span = await explore(page).evaluate(section => Math.round(section.getBoundingClientRect().bottom - innerHeight));
      const half = Math.floor(span / 2);
      expect(half).toBeGreaterThan(50);
      const firstX = () => cards(page).first().evaluate(el => el.getBoundingClientRect().left);
      const initialX = await firstX();
      await expect(cards(page).first().getByRole("heading")).toBeInViewport();

      await wheel(page, half);
      await expect.poll(firstX).toBeLessThan(initialX - 50);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(start + half, 0);
      await expect(cards(page).nth(1).getByRole("heading")).toBeInViewport({ ratio: .99 });
      await expect(exploreHeading(page)).toBeInViewport();
      const middleX = await firstX();

      await wheel(page, -half);
      await expect.poll(firstX).toBeCloseTo(initialX, 0);
      await expect(previousCard(page)).toBeDisabled();
      // Even when the third card is nearest, its last edge is still unreadable
      // until the final stop. The arrow must be usable from this partial stop.
      const partial = Math.round(span * .82);
      await wheel(page, partial);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(start + partial, 0);
      await expect(nextCard(page)).toBeEnabled();
      await nextCard(page).click();
      await expect(nextCard(page)).toBeDisabled();
      await expect.poll(firstX).toBeLessThan(middleX - 50);
      await expect(cards(page).last().getByRole("heading")).toBeInViewport({ ratio: .99 });
      await expect(registerLink(page)).not.toBeInViewport();

      const lastX = await firstX();
      await wheel(page, viewport.height * 2);
      await expect(registerLink(page)).toBeInViewport();
      await expect(loginLink(page)).toBeInViewport();
      await expect.poll(firstX).toBeCloseTo(lastX, 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    });

    test("ending registration keeps the URL, scroll position and trigger focus", async ({ page }) => {
      await page.goto("/#start-field");
      await expect(ending(page).getByRole("heading", { level: 2 })).toBeFocused();
      const trigger = registerLink(page);
      await trigger.focus();
      await expect(trigger).toBeInViewport();
      const top = await page.evaluate(() => window.scrollY);
      expect(top).toBeGreaterThan(0);
      for (const close of ["Escape", "button"]) {
        await trigger.press("Enter");
        const dialog = page.locator("dialog:modal");
        await expect(dialog.getByRole("heading", { name: "สมัครสมาชิก", exact: true })).toBeVisible();
        await expect(dialog.getByRole("textbox", { name: "ชื่อของคุณ" })).toBeVisible();
        await expect(page).toHaveURL(/#start-field$/);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(top);
        if (close === "Escape") await page.keyboard.press("Escape");
        else await dialog.getByRole("button", { name: "ปิดหน้าต่างสมัครสมาชิก" }).click();
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(top);
      }
      await loginLink(page).click();
      await expect(page).toHaveURL(/\/login\?mode=login$/);
      await expect(page.getByRole("heading", { level: 1, name: "เข้าสู่ระบบ", exact: true })).toBeVisible();
    });

    test("keyboard skip reveals the archive and its source records, then leads to the ending", async ({ page }) => {
      await page.goto("/");
      const skip = page.getByRole("link", { name: "ดูภาพดาวเทียมจริง" });
      await expect(skip).toHaveAttribute("href", "#results");
      await skip.press("Enter");
      await expect(realHeading(page)).toBeFocused();
      await expect(realHeading(page)).toBeInViewport();
      await expectArchive(page);
      await expectSources(page);
      await archiveInvitation(page).click();
      await expect(ending(page).getByRole("heading", { level: 2 })).toBeFocused();
      await expect(registerLink(page)).toBeInViewport();
      await page.goBack();
      await expect(page).toHaveURL(/#results$/);
      await expect(archiveInvitation(page)).toBeFocused();
      await expect(archiveInvitation(page)).toBeInViewport();
    });

    test("an unavailable required scene asset leaves a short static route", async ({ page }) => {
      test.skip(stillLane, softwareStillReason);
      await page.route("**/cinematic/models/spacecraft.mesh.json", route => route.abort());
      await page.goto("/");
      await expect(page.getByRole("status")).toContainText("สามมิติ", { timeout: 25_000 });
      await expectStatic(page);
    });
  });
}

test("desktop wheel paints intermediate flight frames, reverses in flight, and stops at the same camera", async ({ page }) => {
  // Reverse the gesture before reaching ground that is still loading.
  const releaseGround = await holdGroundTexture(page);
  try {
    await page.setViewportSize(desktop);
    await page.clock.install();
    await page.goto("/");
    const canvas = await live(page);
    await page.keyboard.press("PageDown");
    await at(page, .2);
    const original = await cameraFrame(canvas);
    await page.clock.pauseAt(Date.now() + 1_000);

    // The scene publishes draw counts after each render, even at an identical pose.
    const paints = await canvas.evaluateHandle(node => {
      const section = node.closest<HTMLElement>("#journey")!;
      const positions: number[] = [];
      new MutationObserver(() => positions.push(Number(section.style.getPropertyValue("--flight-progress"))))
        .observe(node, { attributes: true, attributeFilter: ["data-draws"] });
      return positions;
    });
    const deltaY = desktop.height * 1.5;
    await canvas.dispatchEvent("wheel", { deltaY });
    await expect.poll(async () => {
      await page.clock.runFor(16);
      const frames = await paints.jsonValue();
      return new Set(frames.filter(value => value > .2 && value < .7)).size;
    }, { intervals: [0] }).toBeGreaterThanOrEqual(2);
    const forward = await paints.jsonValue();
    const peak = forward.at(-1)!;
    expect(forward).toEqual([...forward].sort((a, b) => a - b));
    expect(peak).toBeLessThan(.7);

    await canvas.dispatchEvent("wheel", { deltaY: -deltaY });
    await page.clock.runFor(2_000);
    const settled = await paints.jsonValue();
    const reversed = [peak, ...settled.slice(forward.length)];
    expect(new Set(reversed.filter(value => value < peak && value > .2)).size).toBeGreaterThanOrEqual(2);
    expect(reversed).toEqual([...reversed].sort((a, b) => b - a));
    expect(reversed.at(-1)).toBe(.2);
    await page.clock.runFor(500);
    expect(await paints.jsonValue()).toEqual(settled);
    // Capture before resuming: the held ground keeps its 20 s load timer pending,
    // and a slow software renderer can reach it during the capture.
    await expectSameFrame(canvas, original);
    await page.clock.resume();
  } finally { releaseGround(); }
});

test("a wheel notch and a burst of smaller deltas ease the flight over the same distance", async ({ page }) => {
  test.skip(force3D, softwareTimingReason);
  await page.setViewportSize(desktop);
  await page.clock.install();
  await page.goto("/");
  const canvas = await live(page);
  await prepareGround(page);
  await page.clock.pauseAt(Date.now() + 1_000);
  const pixels = 540;
  const distance = pixels / (3 * desktop.height);
  for (const packets of [1, 6]) {
    const start = await progress(page);
    for (let i = 0; i < packets; i++) {
      if (i) await page.clock.runFor(8);
      await canvas.dispatchEvent("wheel", { deltaY: pixels / packets });
    }
    await expectWheelResponse(page, async () => ((await progress(page)) - start) / distance);
    await page.clock.runFor(2_000);
    expect(await progress(page)).toBe(start + distance);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  }
  await page.clock.resume();
});

test("the later scroll events of one wheel notch do not cut the cards' glide short", async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  const track = cardTrack(page);
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
  await wheel(page, 200);
  await page.clock.runFor(100);
  // Browsers that animate a notch deliver the rest of it like this.
  await page.evaluate(async () => {
    window.scrollBy({ top: 200, behavior: "instant" });
    await new Promise(resolve => window.addEventListener("scroll", resolve, { once: true }));
  });
  expect(await track.evaluate(el => el.scrollLeft)).toBeLessThan(200);
  await page.clock.runFor(2_000);
  expect(await track.evaluate(el => el.scrollLeft)).toBe(400);
  await page.clock.resume();
});

test("leaving while the ground's shaders are still compiling raises no page error", async ({ page }) => {
  // Hold the driver's "finished compiling" answer from the moment ground preparation starts.
  await page.addInitScript(() => {
    const state = window as unknown as { holdCompile?: boolean; heldCompiles: number };
    state.heldCompiles = 0;
    const read = WebGL2RenderingContext.prototype.getProgramParameter;
    WebGL2RenderingContext.prototype.getProgramParameter = function (program, name) {
      if (name === 0x91b1 && state.holdCompile) { state.heldCompiles += 1; return false; }
      return read.call(this, program, name);
    };
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await live(page);
  // Without this extension the driver compiles in one step, so there is no wait to leave during.
  const compilesInBackground = await page.evaluate(() =>
    document.createElement("canvas").getContext("webgl2")?.getExtension("KHR_parallel_shader_compile") != null);
  test.skip(!compilesInBackground, "this WebGL driver has no background shader compile to interrupt");
  await page.evaluate(() => { (window as unknown as { holdCompile: boolean }).holdCompile = true; });
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => (window as unknown as { heldCompiles: number }).heldCompiles)).toBeGreaterThan(0);
  // A client-side visit keeps this document, so a poll left behind would still run.
  await page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "เข้าสู่ระบบ" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test("a page glide step that lands during the scroll back does not leave the page short of the top", async ({ page }) => {
  await page.goto("/");
  await live(page);
  await prepareGround(page);
  // The browser scrolls back on its own thread, so a late step can follow its first movement.
  await page.evaluate(() => {
    let last = scrollY;
    const push = () => {
      if (scrollY < last) {
        removeEventListener("scroll", push);
        scrollBy({ top: 20, behavior: "instant" });
        document.documentElement.dataset.latePush = "";
      }
      last = scrollY;
    };
    addEventListener("scroll", push);
  });
  await wheel(page, 900 * 3 + 400);
  // Turn back while the page is still gliding.
  await page.waitForFunction(() => scrollY > 0);
  await wheel(page, -1350);
  await expect(page.locator("html")).toHaveAttribute("data-late-push", "");
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test("a wheel notch leaves the page in native scroll and moves the cards through intermediate positions", async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  const track = cardTrack(page);
  const startY = await page.evaluate(() => scrollY);
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
  await wheel(page, 400);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(startY + 400);
  await expectWheelResponse(page, () => track.evaluate(el => el.scrollLeft / 400));
  await page.clock.runFor(2_000);
  expect(await track.evaluate(el => el.scrollLeft)).toBe(400);
  await page.clock.resume();
});

test("the home page leads back to the fields once this browser has signed in", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("agriscope-signed-in", "1"));
  await page.goto("/");
  const header = page.getByRole("navigation", { name: "เมนูหลัก" });
  await expect(header.getByRole("link", { name: "ไปแปลงของคุณ" })).toHaveAttribute("href", "/farms");
  await expect(header.getByRole("link", { name: "เข้าสู่ระบบ" })).toHaveCount(0);
});

test("the landed CTA leads into the product chapter and keeps the header routes", async ({ page }) => {
  await page.goto("/");
  await live(page);
  await prepareGround(page);
  await wheel(page, page.viewportSize()!.height * 2.88);
  await at(page, .96);
  const journey = page.locator("#journey");
  await expect(journey).toHaveAttribute("data-chapter", "landed");
  await expectEnding(page);
  const header = page.getByRole("navigation", { name: "เมนูหลัก" });
  await expect(header.getByRole("link", { name: "เข้าสู่ระบบ" })).toHaveAttribute("href", "/login?mode=login");
  await expect(header.getByRole("link", { name: "ดูภาพดาวเทียมจริง" })).toHaveAttribute("href", "#results");
  const trigger = journey.locator('a[href="#explore-field"]:visible');
  await expect(trigger).toBeInViewport();
  await trigger.press("PageUp");
  await expect(page.locator("#main-content")).toBeFocused();
  await at(page, .76);
  await expect(trigger).toHaveCount(0);
  await page.keyboard.press("PageDown");
  await at(page, .96);
  await trigger.press("Enter");
  await expect(page).toHaveURL(/#explore-field$/);
  await expect(exploreHeading(page)).toBeFocused();
  await expect(exploreHeading(page)).toBeInViewport();
});

test("a single-finger drag moves through the scene and can reverse", async ({ page }) => {
  await page.setViewportSize(portrait);
  await page.goto("/");
  await live(page);
  const input = await page.context().newCDPSession(page);
  await input.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const drag = (start: number, end: number) => swipe(input, { x: 190, y: start }, { x: 190, y: end });
  await drag(690, 290);
  await expect.poll(() => progress(page)).toBeGreaterThan(.12);
  const previous = await progress(page);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await drag(290, 490);
  await expect.poll(() => progress(page)).toBeLessThan(previous - .03);
  // The touch glide can still move between input events. Sample the camera
  // at wheel delivery, before the flight handler takes over the gesture.
  const handover = await page.evaluateHandle(() => {
    const section = document.querySelector<HTMLElement>("#journey")!;
    const delivery = new Promise<{ displayed: number; pixels: number }>(resolve => {
      window.addEventListener("wheel", event => resolve({
        displayed: Number(section.style.getPropertyValue("--flight-progress")),
        pixels: event.deltaY,
      }), { capture: true, once: true });
    });
    return { delivery };
  });
  const pixels = Math.round((.85 - await progress(page)) * 3 * portrait.height);
  await wheel(page, pixels);
  const delivery = await handover.evaluate(result => result.delivery);
  expect(delivery.pixels).toBe(pixels);
  const approach = Number((delivery.displayed + delivery.pixels / (3 * portrait.height)).toFixed(7));
  expect(approach).toBeLessThan(1);
  await expect.poll(() => progress(page)).toBe(approach);
  const dragStart = 720;
  const dragEnd = 120;
  await drag(dragStart, dragEnd);
  await at(page, 1);
  const excess = Math.round(dragStart - dragEnd - (1 - approach) * 1.5 * portrait.height);
  expect(excess).toBeGreaterThan(0);
  await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - excess)).toBeLessThan(3);
  await expect(exploreHeading(page)).toBeFocused();
  const release = await page.evaluate(() => scrollY);
  await drag(650, 480);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(release + 80);
  await input.detach();
});

test("keyboard progress, reload and orientation retain the camera position", async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto("/");
  const canvas = await live(page);
  await page.keyboard.press("PageDown");
  await at(page, .2);
  const frame = await settledFrame(canvas);
  await page.keyboard.press("PageDown");
  await at(page, .4);
  await page.keyboard.press("PageUp");
  await at(page, .2);
  await expectSameFrame(canvas, frame);
  await page.reload();
  await live(page);
  await at(page, .2);
  await expectSameFrame(canvas, frame);
  for (const size of [portrait, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await expect.poll(async () => (await canvas.boundingBox())?.height).toBe(size.height);
    await at(page, .2);
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => progress(page)).toBeGreaterThan(.2);
    await page.keyboard.press("ArrowUp");
    await at(page, .2);
  }
});

test("the global keyboard skip moves past the masthead", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "ข้ามไปยังเนื้อหา" });
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("main :focus")).toHaveCount(1);
  await expect(page.locator("#journey header :focus")).toHaveCount(0);
});

for (const anchor of ["field", "results"]) {
  test("direct #" + anchor + " opens the real evidence without loading the scene", async ({ page, sceneRequests }) => {
    await page.goto("/#" + anchor);
    await expect(realHeading(page)).toBeInViewport();
    await expect(realHeading(page)).toBeFocused();
    await expectArchive(page);
    expect(sceneRequests).toEqual([]);
    await page.goto("/");
    await page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "เข้าสู่ระบบ" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "เข้าสู่ระบบ", exact: true })).toBeVisible();
  });
}

test("the example and field-reading cards open their respective archive destinations", async ({ page }) => {
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  const frames = explore(page).locator('[data-card="mae-hia-archive"] figure');
  const outline = archive.context.outlinePercent.map(point => point.join(",")).join(" ");
  await expect(frames).toHaveCount(archive.observations.length);
  for (const [index, observation] of archive.observations.entries()) {
    await expect(frames.nth(index).locator("img")).toHaveAttribute("src", observation.image);
    await expect(frames.nth(index).locator("polygon")).toHaveAttribute("points", outline);
  }
  await explore(page).locator('a[href="#results"]').press("Enter");
  await expect(page).toHaveURL(/#results$/);
  await expect(realHeading(page)).toBeFocused();
  await expect(realHeading(page)).toBeInViewport();
  await expectArchive(page);
  await page.goBack();
  await expect(exploreHeading(page)).toBeInViewport();
  await explore(page).locator('a[href="#field-reading"]').press("Enter");
  await expect(page).toHaveURL(/#field-reading$/);
  await expect(readingSummary(page)).toBeFocused();
  await expect(readingSummary(page)).toBeInViewport();
  await expectSourceRecords(page);
});

test("keyboard and named previous/next controls reach every card and stop at the edges", async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  const track = cardTrack(page);
  const headings = cards(page).getByRole("heading");
  await expect(previousCard(page)).toBeDisabled();
  await nextCard(page).press("Enter");
  await expect(previousCard(page)).toBeEnabled();
  await expect(headings.nth(1)).toBeInViewport({ ratio: .99 });
  await track.press("End");
  await expect(nextCard(page)).toBeDisabled();
  await expect(headings.last()).toBeInViewport({ ratio: .99 });
  await previousCard(page).press("Enter");
  await expect(nextCard(page)).toBeEnabled();
  await expect(headings.nth(1)).toBeInViewport({ ratio: .99 });
  await track.press("Home");
  await expect(previousCard(page)).toBeDisabled();
  await expect(headings.first()).toBeInViewport({ ratio: .99 });
  await track.press("ArrowRight");
  await expect(headings.nth(1)).toBeInViewport({ ratio: .99 });
  await expect(previousCard(page)).toBeEnabled();
  await track.press("ArrowLeft");
  await expect(previousCard(page)).toBeDisabled();
});

test("a jump to the last card shows it even when the browser reports no scroll", async ({ page }) => {
  // Chromium can drop the scroll event of a jump that interrupts a smooth scroll.
  await page.addInitScript(() => {
    window.addEventListener("scroll", event => {
      if (document.documentElement.dataset.dropScroll) event.stopImmediatePropagation();
    }, { capture: true });
  });
  await page.setViewportSize(desktop);
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  await expect(nextCard(page)).toBeEnabled();
  await page.evaluate(() => { document.documentElement.dataset.dropScroll = "1"; });
  await cardTrack(page).press("End");
  await expect(cards(page).getByRole("heading").last()).toBeInViewport({ ratio: .99 });
  await expect(nextCard(page)).toBeDisabled();
});

test.describe("native touch card input", () => {
  test.use({ viewport: portrait, hasTouch: true });

  test("native vertical touch panning moves the mobile product cards and can reverse", async ({ page }) => {
    await page.goto("/#explore-field");
    await expect(exploreHeading(page)).toBeFocused();
    await expect(nextCard(page)).toBeEnabled();
    const input = await page.context().newCDPSession(page);
    const pan = (fromY: number, toY: number) => swipe(input, { x: 190, y: fromY }, { x: 190, y: toY });
    const firstX = () => cards(page).first().evaluate(el => el.getBoundingClientRect().left);
    const top = await page.evaluate(() => window.scrollY);
    const initialX = await firstX();
    await pan(430, 270);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(top + 30);
    await expect.poll(firstX).toBeLessThan(initialX - 30);
    const advancedX = await firstX();
    await pan(270, 370);
    await expect.poll(firstX).toBeGreaterThan(advancedX + 20);
    await input.detach();
  });
});

test("small scrolls around the middle phone card keep it fully in view in either direction", async ({ page }) => {
  await page.setViewportSize(portrait);
  await page.goto("/#explore-field");
  await expect(nextCard(page)).toBeEnabled();
  const card = cards(page).nth(1);
  const firstLeft = await cards(page).first().evaluate(el => el.getBoundingClientRect().left);
  const middle = await card.evaluate(el => window.scrollY + el.getBoundingClientRect().left -
    el.parentElement!.firstElementChild!.getBoundingClientRect().left);
  for (const offset of [0, 30, -30]) {
    await page.evaluate(y => window.scrollTo({ top: y, behavior: "instant" }), Math.round(middle) + offset);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(Math.round(middle) + offset);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(await card.evaluate(el => el.getBoundingClientRect().left)).toBeCloseTo(firstLeft, 0);
  }
  await expect(card.getByRole("heading")).toBeInViewport({ ratio: .99 });
});

test("a short landscape viewport can read every card through ordinary document scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  await expectStackedCards(page);
  await registerLink(page).scrollIntoViewIfNeeded();
  await expect(registerLink(page)).toBeInViewport();
});

test("direct field-reading opens the source disclosure and keeps it open on reload", async ({ page, sceneRequests }) => {
  await page.goto("/#field-reading");
  await expect(readingSummary(page)).toBeFocused();
  await expect(readingSummary(page)).toBeInViewport();
  await expectSourceRecords(page);
  await page.reload();
  await expect(readingSummary(page)).toBeInViewport();
  await expectSourceRecords(page);
  expect(sceneRequests).toEqual([]);
});

test("motion preference changes preserve the reading position", async ({ page, sceneRequests }) => {
  await page.goto("/#results");
  const heading = realHeading(page);
  await expect(heading).toBeInViewport({ ratio: .99 });
  const top = () => heading.evaluate(el => el.getBoundingClientRect().top);
  const initial = await top();
  for (const preference of ["reduce", "no-preference"] as const) {
    await page.emulateMedia({ reducedMotion: preference });
    await expect.poll(async () => Math.abs(await top() - initial)).toBeLessThan(2);
    await expect(heading).toBeInViewport({ ratio: .99 });
  }
  expect(sceneRequests).toEqual([]);
});

test("reducing motion during flight releases the scene into the static product journey", async ({ page }) => {
  await page.goto("/");
  await live(page);
  await page.keyboard.press("PageDown");
  await at(page, .2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expectStatic(page);
  await expect(exploreHeading(page)).toBeInViewport();
  await expectStackedCards(page);
});

test("context loss releases input and leaves the static journey available", async ({ page }) => {
  await page.goto("/");
  const canvas = await live(page);
  await canvas.evaluate(el => (el as HTMLCanvasElement).getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
  await expect(page.getByRole("status")).toBeVisible();
  await expectStatic(page);
});

for (const [label, url, reduced] of [["system preference", "/", true], ["query", "/?motion=reduce", false]] as const) {
  test("reduced motion via " + label + " stacks the three cards and bypasses the renderer", async ({ page, sceneRequests }) => {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await page.goto(url);
    await expectStatic(page);
    await expect(archiveDisclosure(page)).not.toHaveAttribute("open");
    await page.locator('#journey a[href="#explore-field"]').click();
    await expect(exploreHeading(page)).toBeFocused();
    await expectStackedCards(page);
    await explore(page).locator('a[href="#results"]').click();
    await expectArchive(page);
    await expectSources(page);
    expect(sceneRequests).toEqual([]);
  });
}

test("software rendering receives the still journey without the renderer or a failure notice", async ({ page, sceneRequests }) => {
  test.skip(!stillLane, "only the still lane keeps the software renderer visible to Home");
  await page.goto("/");
  await expectStatic(page);
  await expect(page.locator("#journey")).not.toHaveAttribute("data-loading", "true");
  await expect(page.getByText("เปิดภาพสามมิติไม่ได้")).toHaveCount(0);
  await page.locator('#journey a[href="#explore-field"]').click();
  await expect(exploreHeading(page)).toBeFocused();
  await explore(page).locator('a[href="#results"]').click();
  await expectArchive(page);
  expect(sceneRequests).toEqual([]);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false, viewport: portrait });

  test("the static handoff, three stacked cards and both account destinations work natively", async ({ page, sceneRequests }) => {
    await page.goto("/");
    await expectStatic(page);
    await expect(archiveDisclosure(page)).not.toHaveAttribute("open");
    await page.locator('#journey a[href="#explore-field"]').click();
    await expect(exploreHeading(page)).toBeInViewport();
    await expectStackedCards(page);
    await registerLink(page).click();
    await expect(page).toHaveURL(/\/login\?mode=register$/);
    await expect(page.getByRole("heading", { level: 1, name: "สมัครสมาชิก", exact: true })).toBeVisible();
    await page.goBack();
    await loginLink(page).click();
    await expect(page).toHaveURL(/\/login\?mode=login$/);
    await expect(page.getByRole("heading", { level: 1, name: "เข้าสู่ระบบ", exact: true })).toBeVisible();
    expect(sceneRequests).toEqual([]);
  });

  for (const anchor of ["field", "results", "field-reading"]) {
    test("a direct #" + anchor + " fragment reveals the native archive", async ({ page }) => {
      await page.goto("/#" + anchor);
      await expect(archiveDisclosure(page)).toHaveAttribute("open");
      if (anchor === "field-reading") {
        await expect(readingSummary(page)).toBeInViewport();
        const sources = page.locator("#results details");
        if (!await sources.evaluate((el: HTMLDetailsElement) => el.open)) await readingSummary(page).click();
        await expectSourceRecords(page);
      } else {
        await expect(realHeading(page)).toBeInViewport();
        await expectArchive(page);
      }
    });
  }
});

test("loading preserves the opening view and eases to the pending wheel position after the first frame", async ({ page }) => {
  test.skip(stillLane, softwareStillReason);
  test.skip(force3D, softwareTimingReason);
  let allowAsset!: () => void;
  const gate = new Promise<void>(resolve => { allowAsset = resolve; });
  await page.route("**/cinematic/models/spacecraft.mesh.json", async route => {
    await gate;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const journey = page.locator("#journey");
  const positions = await journey.evaluateHandle(el => {
    const values: number[] = [];
    const canvas = el.querySelector("canvas")!;
    new MutationObserver(() => values.push(Number((el as HTMLElement).style.getPropertyValue("--flight-progress"))))
      .observe(canvas, { attributes: true, attributeFilter: ["data-draws"] });
    return values;
  });
  try {
    await expect(journey).toHaveAttribute("data-loading", "true");
    // Asset decoding can take longer than the short-input window on a busy GPU.
    // A software renderer can also take longer than 100 ms to install the clock.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1_000);
    await wheel(page, page.viewportSize()!.height * .75);
    await at(page, 0);
    await expect(journey).toHaveAttribute("data-chapter", "earth");
    await expect(journey.getByRole("link", { name: "ดูวิธีใช้" })).toBeInViewport();
    await expect(page.getByRole("status")).toContainText("กำลังโหลด");
    expect(await page.evaluate(() => scrollY)).toBe(0);
  } finally {
    allowAsset();
  }
  await live(page);
  await page.clock.runFor(1400);
  await page.clock.resume();
  await at(page, .25);
  const painted = await positions.jsonValue();
  expect(painted).toContain(0);
  expect(new Set(painted.filter(value => value > 0 && value < .25)).size).toBeGreaterThan(1);
  await expect(journey).toHaveAttribute("data-chapter", "spacecraft");
});

test("a ground load that outlasts the load timer falls back to the still journey", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/home-flight/ground/district.webp", async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto("/");
    await live(page);
    await page.clock.install();
    for (let i = 0; i < 3; i++) await page.keyboard.press("PageDown");
    await page.clock.runFor(16);
    await expect(page.getByRole("status")).toContainText("กำลังโหลดภาพพื้นดิน…");
    await expect(page.locator("#journey")).not.toHaveAttribute("data-ground-ready", "");
    await expect(page.getByRole("status")).not.toContainText("เปิดภาพสามมิติไม่ได้ เลื่อนลงเพื่อดูภาพนิ่งและตัวอย่างได้");
    await page.clock.fastForward(20_000);
    await expect(page.getByRole("status")).toContainText("เปิดภาพสามมิติไม่ได้ เลื่อนลงเพื่อดูภาพนิ่งและตัวอย่างได้");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(page.viewportSize()!.height);
    await page.locator("#explore-field").scrollIntoViewIfNeeded();
    await expect(exploreHeading(page)).toBeInViewport();
  } finally {
    release();
    await page.clock.resume().catch(() => {});
  }
});

test("a slow opening stays still after an old gesture and responds to the next wheel input", async ({ page }) => {
  test.skip(stillLane, softwareStillReason);
  let allowAsset!: () => void;
  const gate = new Promise<void>(resolve => { allowAsset = resolve; });
  await page.route("**/cinematic/models/spacecraft.mesh.json", async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#journey")).toHaveAttribute("data-loading", "true");
    await wheel(page, page.viewportSize()!.height * .75);
    await page.waitForTimeout(2000);
  } finally {
    allowAsset();
  }
  await live(page);
  await page.waitForTimeout(400);
  await at(page, 0);
  await expect(page.locator("#journey")).toHaveAttribute("data-chapter", "earth");
  await wheel(page, page.viewportSize()!.height * .6);
  await at(page, .2);
});

test("the loading shortcut opens the cards immediately and a late scene cannot pull the reader back", async ({ page }) => {
  test.skip(stillLane, softwareStillReason);
  let allowAsset!: () => void;
  const gate = new Promise<void>(resolve => { allowAsset = resolve; });
  await page.route("**/cinematic/models/spacecraft.mesh.json", async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#journey")).toHaveAttribute("data-loading", "true");
    await wheel(page, 540);
    await page.locator("#journey").getByRole("link", { name: "ดูวิธีใช้" }).click();
    await expect(exploreHeading(page)).toBeFocused();
    await expect(exploreHeading(page)).toBeInViewport();
  } finally {
    allowAsset();
  }
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
  await expect(exploreHeading(page)).toBeFocused();
  await expect(exploreHeading(page)).toBeInViewport();
});

async function holdGroundTexture(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/home-flight/ground/district.webp", async route => {
    await gate;
    await route.continue();
  });
  return release;
}

for (const [device, size] of [["phone", portrait], ["desktop", desktop]] as const) {
  test(device + " opens the orbit without requesting ground detail and uses one regional map on descent", async ({ page }) => {
    await page.setViewportSize(size);
    const paths: string[] = [];
    page.on("request", request => paths.push(new URL(request.url()).pathname));
    await page.goto("/");
    await live(page);
    expect(paths).toContain("/cinematic/textures/" + (device === "phone" ? "earth-day-2048.webp" : "earth-day.jpg"));
    expect(paths).not.toContain("/cinematic/textures/" + (device === "phone" ? "earth-day.jpg" : "earth-day-2048.webp"));
    expect(paths).not.toContain("/cinematic/home-ground.js");
    expect(paths.filter(path => path.includes("/home-flight/ground/"))).toEqual(["/cinematic/home-flight/ground/delta.webp"]);
    await wheel(page, size.height * .6);
    await at(page, .2);
    await expect.poll(() => paths.includes("/cinematic/home-flight/ground/district.webp")).toBe(true);
    await groundReady(page);
    for (let i = 0; i < 3; i++) await page.keyboard.press("PageDown");
    await at(page, .8);
    expect(paths.filter(path => path.endsWith("/delta.webp"))).toHaveLength(1);
  });
}

for (const action of ["continue", "reverse", "skip", "expire", "held-input"] as const) {
  test("a delayed descent keeps the painted orbit and honors " + action, async ({ page }) => {
    // These three advance a paused clock through rendered frames (or measure the input lifetime).
    test.skip(force3D && (action === "continue" || action === "expire" || action === "held-input"), softwareTimingReason);
    const release = await holdGroundTexture(page);
    try {
      await page.goto("/");
      const canvas = await live(page);
      if (action === "continue" || action === "held-input") {
        await page.clock.install();
        await page.clock.pauseAt(Date.now() + 200);
      }
      for (let i = 0; i < 3; i++) await page.keyboard.press("PageDown");
      if (action === "continue" || action === "held-input") await page.clock.runFor(32);
      await at(page, .518);
      await expect(page.getByRole("status")).toContainText("กำลังโหลดภาพพื้นดิน");
      await expect(canvas).toBeInViewport();
      const orbitFrame = () => cameraFrame(canvas);
      const frame = await orbitFrame();
      await expect(page.locator("#journey h1")).not.toHaveText("เริ่มจากแปลงของคุณ");
      if (action === "continue") {
        await page.keyboard.press("ArrowDown");
        release();
        await expect.poll(async () => {
          await page.clock.runFor(32);
          return progress(page);
        }).toBeGreaterThan(.518);
        await page.clock.runFor(1500);
        await page.clock.resume();
        await at(page, .64);
        expect((await orbitFrame()).equals(frame)).toBe(false);
      } else if (action === "held-input") {
        const shortcut = page.getByRole("link", { name: "ข้ามไปดูวิธีใช้" });
        await expect(shortcut).toBeInViewport();
        for (let i = 0; i < 5; i++) {
          await page.clock.runFor(400);
          await page.keyboard.press("PageDown");
        }
        release();
        await expect.poll(async () => {
          // Ground textures are handed over a frame apart on this same clock.
          await page.clock.runFor(64);
          return page.getByText("เลื่อนต่อเพื่อชมแปลงนา").isVisible();
        }).toBe(true);
        await page.clock.runFor(2000);
        await at(page, .518);
        expect(await page.evaluate(() => scrollY)).toBe(0);
        await expect(shortcut).toBeInViewport();
        const title = page.locator("#viewer h1");
        const titleBottom = () => title.evaluate(el => el.getBoundingClientRect().bottom);
        const parkedBottom = await titleBottom();
        await page.clock.resume();
        await page.keyboard.press("ArrowDown");
        await at(page, .558);
        expect(await titleBottom()).toBe(parkedBottom);
        await expect(page.getByText("เลื่อนต่อเพื่อชมแปลงนา")).toBeHidden();
      } else if (action === "reverse") {
        await page.keyboard.press("PageUp");
        await at(page, .318);
        release();
        await expect(page.getByText("กำลังโหลดภาพพื้นดิน…")).toBeHidden();
        await page.waitForTimeout(400);
        await at(page, .318);
      } else if (action === "skip") {
        await page.locator('#journey figcaption a[href="#explore-field"]').click();
        release();
        await expect(exploreHeading(page)).toBeFocused();
        await expect(exploreHeading(page)).toBeInViewport();
      } else {
        await page.waitForTimeout(1800);
        release();
        await expect(page.getByText("กำลังโหลดภาพพื้นดิน…")).toBeHidden();
        await page.waitForTimeout(400);
        await at(page, .518);
        expect(await page.evaluate(() => scrollY)).toBe(0);
        expect((await orbitFrame()).equals(frame)).toBe(true);
        await page.keyboard.press("PageDown");
        await at(page, .718);
      }
    } finally { release(); }
  });
}

test("an unavailable deferred ground texture leaves the public cards and account links usable", async ({ page }) => {
  await page.route("**/home-flight/ground/district.webp", route => route.abort());
  await page.goto("/");
  await live(page);
  await page.keyboard.press("PageDown");
  await expect(page.getByRole("status")).toContainText("สามมิติ");
  await expectStatic(page);
  await page.locator('#journey a[href="#explore-field"]').click();
  await expect(exploreHeading(page)).toBeFocused();
});

test("keyboard focus marks the card row and a visible link on the next card works on the first pointer click", async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  await nextCard(page).focus();
  await page.keyboard.press("Tab");
  const track = cardTrack(page);
  await expect(track).toBeFocused();
  await expect(track).toHaveCSS("outline-style", "solid");

  const link = track.locator('[data-action="mae-hia-archive"]');
  await page.evaluate(() => window.scrollTo({ top: 1500, behavior: "instant" }));
  // Wait until the horizontal rail reflects the document scroll before hit-testing.
  await expect.poll(() => track.evaluate(el =>
    Math.abs(el.scrollLeft + document.querySelector("#explore-field")!.getBoundingClientRect().top)
  )).toBeLessThan(1);
  const box = await link.boundingBox();
  expect(box).not.toBeNull();
  const x = box!.x + 12;
  const y = box!.y + box!.height / 2;
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.dataset.action, { x, y })).toBe("mae-hia-archive");
  await page.mouse.click(x, y, { delay: 80 });
  await expect(realHeading(page)).toBeFocused();
  await expect(page).toHaveURL(/#results$/);
});

test("the answer card is marked as an example and leads to how greenness is measured", async ({ page }) => {
  await page.setViewportSize(portrait);
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  await cardTrack(page).focus();
  await page.keyboard.press("End");
  const card = page.locator('[data-card="visit-answer"]');
  await expect(card.getByRole("heading", { name: "บอกว่าควรไปดูด้านไหน" })).toBeInViewport({ ratio: 1 });
  await expect(card.getByText("แปลงตัวอย่าง", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(card.getByText("ไปดูด้านเหนือของแปลง", { exact: true })).toBeInViewport({ ratio: 1 });
  // It says where to look, never why.
  await expect(card).toContainText("ไม่รู้สาเหตุ คุณต้องไปดูเอง");
  await expect(card).not.toContainText(/โรค|แมลง|ปุ๋ย|น้ำท่วม|NDVI/);
  await expect(card.getByRole("link")).toHaveAttribute("href", "#field-reading");
});
