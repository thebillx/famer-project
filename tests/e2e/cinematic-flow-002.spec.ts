import { expect, test as base, type CDPSession, type Page } from "@playwright/test";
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
test.use({ channel: "chrome", launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

const desktop = { width: 1280, height: 800 };
const portrait = { width: 390, height: 844 };
const registration = (page: Page) => page.locator("#results").getByRole("link", { name: "เริ่มติดตามแปลงของคุณ" });
const realHeading = (page: Page) => page.locator("#results h2");
const explore = (page: Page) => page.locator("#explore-field");
const exploreHeading = (page: Page) => explore(page).getByRole("heading", { level: 2, name: "จากวงโคจร สู่แปลงของคุณ" });
const cardTrack = (page: Page) => explore(page).getByRole("list");
const cardSignup = (page: Page) => explore(page).locator('a[href="/login?mode=register"]');
const readingSummary = (page: Page) => page.locator("#results details > summary").filter({ hasText: "ที่มาของภาพและวิธีอ่านค่า" });

async function live(page: Page) {
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true", { timeout: 25_000 });
  const canvas = page.locator("canvas#flight");
  await expect(canvas).toBeInViewport();
  await expect.poll(() => canvas.evaluate(node => Number(node.dataset.triangles))).toBeGreaterThan(1000);
  await expect.poll(() => canvas.evaluate(node => Number(node.dataset.draws))).toBeGreaterThan(1);
  await expect(page.locator("#viewer canvas")).toHaveCount(1);
  await expect(page.locator("main video")).toHaveCount(0);
  return canvas;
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
  expect(Math.abs(archive.comparison.deltaNdvi)).toBeLessThan(0.001);
  await expect(evidence.getByText("ต่างกันน้อยกว่า 0.001", { exact: true })).toBeVisible();
  await expect(registration(page)).toBeVisible();
  await expect(registration(page)).toHaveAttribute("href", "/login");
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
  await page.locator("#results").scrollIntoViewIfNeeded();
  await expectArchive(page);
}

for (const [format, viewport] of [["desktop", desktop], ["portrait", portrait]] as const) {
  test.describe(format, () => {
    test.use({ viewport, hasTouch: format === "portrait" });
    test("renders distinct reversible 3D views while the document stays still", async ({ page }) => {
      await page.goto("/");
      const canvas = await live(page);
      const size = await canvas.boundingBox();
      expect(size!.width).toBe(viewport.width);
      expect(size!.height).toBe(viewport.height);
      await expect(page.getByRole("button", { name: /เล่นเที่ยวบิน|play/i })).toHaveCount(0);
      const distance = Math.round(viewport.height * .75);
      await wheel(page, distance);
      await at(page, distance / (3 * viewport.height));
      const early = await canvas.screenshot();
      const chapter = await page.locator("#journey").getAttribute("data-chapter");
      await wheel(page, distance * 2);
      await at(page, distance / viewport.height);
      expect((await canvas.screenshot()).equals(early)).toBe(false);
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await expect(page.locator("#viewer figcaption")).toContainText("ภาพจำลอง");
      await expect(page.getByRole("link", { name: "ข้ามไปดูแปลงตัวอย่าง" })).toBeInViewport();
      const held = await canvas.screenshot();
      await page.waitForTimeout(250);
      expect((await canvas.screenshot()).equals(held)).toBe(true);
      await wheel(page, -distance * 2);
      await at(page, distance / (3 * viewport.height));
      expect((await canvas.screenshot()).equals(early)).toBe(true);
      await expect(page.locator("#journey")).toHaveAttribute("data-chapter", chapter!);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    });

    test("releases the wheel into the card chapter, focuses its heading, and allows native return", async ({ page }) => {
      await page.goto("/");
      await live(page);
      await wheel(page, viewport.height * 2.88);
      await at(page, .96);
      await expect(page.getByText("แปลงนาริมคลอง", { exact: true })).toBeInViewport();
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

    test("registration opens over the first card and restores the same reading position", async ({ page }) => {
      await page.goto("/#explore-field");
      await expect(exploreHeading(page)).toBeFocused();
      const card = cardSignup(page);
      await card.scrollIntoViewIfNeeded();
      await card.focus();
      const top = await page.evaluate(() => window.scrollY);
      const left = await card.evaluate(el => el.getBoundingClientRect().left);
      expect(top).toBeGreaterThan(0);
      await card.press("Enter");
      const panel = page.locator("dialog:modal");
      await expect(panel.getByRole("textbox", { name: "ชื่อองค์กร" })).toBeVisible();
      await expect(page).toHaveURL(/\/#explore-field$/);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(top);
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await expect(card).toBeFocused();
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(top);
      await expect.poll(() => card.evaluate(el => el.getBoundingClientRect().left)).toBeCloseTo(left, 0);
    });

    test("keyboard skip and real data lead to registration, with a working return", async ({ page }) => {
      await page.goto("/");
      await page.getByRole("link", { name: "ข้ามไปดูแปลงตัวอย่าง" }).press("Enter");
      await expect(realHeading(page)).toBeFocused();
      await expect(realHeading(page)).toBeInViewport();
      await expectArchive(page);
      await expect(page.locator("#trust")).toContainText("ส่วนภาพแม่เหียะและค่า NDVI มาจากข้อมูล Sentinel-2B");
      await expectSources(page);
      const archiveUrl = page.url();
      await registration(page).click();
      await expect(page.getByRole("textbox", { name: "ชื่อองค์กร" })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(archiveUrl);
      await expect(realHeading(page)).toBeInViewport();
    });

    test("an unavailable required scene asset leaves a short static route", async ({ page }) => {
      await page.route("**/cinematic/models/spacecraft.mesh.json", route => route.abort());
      await page.goto("/");
      await expect(page.getByRole("status")).toContainText("สามมิติ", { timeout: 25_000 });
      await expectStatic(page);
    });
  });
}

test("live landed CTA opens a native registration dialog without leaving the field", async ({ page }) => {
  await page.goto("/");
  await live(page);
  await wheel(page, page.viewportSize()!.height * 2.88);
  await at(page, .96);

  const journey = page.locator("#journey");
  const trigger = journey.getByRole("button", { name: "สมัครสมาชิก", exact: true });
  await expect(trigger).toBeVisible();
  await expect(journey).toHaveAttribute("data-chapter", "landed");
  const before = await progress(page);
  await trigger.click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "สมัครสมาชิก", exact: true })).toBeVisible();
  await expect(journey).toHaveAttribute("data-registering");
  await expect.poll(() => progress(page)).toBeCloseTo(before, 4);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(journey).toHaveAttribute("data-chapter", "landed");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(journey).not.toHaveAttribute("data-registering");
  await expect(trigger).toBeFocused();

  // Someone partway into the next chapter can still see the field invitation.
  await wheel(page, page.viewportSize()!.height * .4);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const partialScroll = await page.evaluate(() => window.scrollY);
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await dialog.getByRole("button", { name: "ปิดหน้าต่างสมัครสมาชิก", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(partialScroll);
  await wheel(page, -partialScroll);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  // Focus restored to the CTA can immediately return to the story.
  await page.keyboard.press("PageUp");
  await expect(page.locator("#main-content")).toBeFocused();
  await expect.poll(() => progress(page)).toBeLessThan(.94);
  await expect(trigger).toBeHidden();
});

test("reduced-motion Home keeps the native registration URL on the static handoff", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  const journey = page.locator("#journey");
  await expect(journey).toHaveAttribute("data-static", "true");
  const registration = journey.getByRole("link", { name: "สมัครสมาชิก", exact: true });
  await expect(registration).toBeVisible();
  await expect(registration).toHaveAttribute("href", "/login?mode=register");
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
  // Finish the approach, then cross the boundary without lifting the finger.
  await wheel(page, (.8 - await progress(page)) * 3 * portrait.height);
  await at(page, .8);
  await drag(700, 180);
  await at(page, 1);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(200);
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
  const frame = await canvas.screenshot();
  await page.keyboard.press("PageDown");
  await at(page, .4);
  await page.keyboard.press("PageUp");
  await at(page, .2);
  expect((await canvas.screenshot()).equals(frame)).toBe(true);
  await page.reload();
  await live(page);
  await at(page, .2);
  expect((await canvas.screenshot()).equals(frame)).toBe(true);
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
  await expect(page.locator("header :focus")).toHaveCount(0);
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
    await expect(page.getByRole("heading", { name: "เข้าสู่ระบบ AgriScope" })).toBeVisible();
  });
}

test("the example and field-reading cards open their respective archive destinations", async ({ page }) => {
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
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

test("keyboard controls move across all cards and a wheel over the rail scrolls the document", async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#explore-field");
  const track = cardTrack(page);
  const previous = explore(page).getByRole("button", { name: "การ์ดก่อนหน้า" });
  const next = explore(page).getByRole("button", { name: "การ์ดถัดไป" });
  const cards = track.getByRole("listitem");
  await expect(cards).toHaveCount(3);
  await track.scrollIntoViewIfNeeded();
  await expect(cards.nth(0)).toBeInViewport({ ratio: .99 });
  await expect(cards.nth(1)).toBeInViewport({ ratio: .99 });
  await expect(cards.nth(2)).toBeInViewport();
  await expect(cards.nth(2)).not.toBeInViewport({ ratio: .99 });
  await expect(previous).toBeDisabled();
  await next.press("Enter");
  await expect(previous).toBeEnabled();
  await expect(explore(page).locator('a[href="#results"]')).toBeInViewport();
  await track.press("End");
  await expect(next).toBeDisabled();
  await expect(explore(page).locator('a[href="#field-reading"]')).toBeInViewport();
  await previous.press("Enter");
  await expect(next).toBeEnabled();
  await track.press("Home");
  await expect(previous).toBeDisabled();
  await expect(cardSignup(page)).toBeInViewport();
  await track.hover();
  const top = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(top);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(desktop.width);
});

test("the mobile handoff shows one signup action and tapping the field artwork opens its form", async ({ page }) => {
  await page.setViewportSize(portrait);
  await page.goto("/");
  await live(page);
  await wheel(page, portrait.height * 3);
  await at(page, 1);
  await wheel(page, Math.round(portrait.height * .86));
  const journey = page.locator("#journey");
  await expect(journey).toHaveAttribute("data-card-in-view");
  await expect(journey.locator("[data-signup-trigger]")).toBeHidden();
  await expect(cardSignup(page)).toBeInViewport();
  const first = cardTrack(page).getByRole("listitem").first();
  await first.click({ position: { x: 48, y: 48 } });
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cardSignup(page)).toBeFocused();
});

test("arrow keys and swipes move between mobile cards and vertical panning continues down the page", async ({ page }) => {
  await page.setViewportSize(portrait);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#explore-field");
  await expect(exploreHeading(page)).toBeFocused();
  const track = cardTrack(page);
  const example = explore(page).locator('a[href="#results"]');
  await track.press("ArrowRight");
  await expect(example).toBeInViewport();
  await track.press("ArrowRight");
  await expect(explore(page).locator('a[href="#field-reading"]')).toBeInViewport();
  await track.press("ArrowLeft");
  await expect(example).toBeInViewport();
  await track.press("ArrowLeft");
  await expect(cardSignup(page)).toBeInViewport();
  await track.scrollIntoViewIfNeeded();
  const bounds = (await track.boundingBox())!;
  const y = (Math.max(0, bounds.y) + Math.min(portrait.height, bounds.y + bounds.height)) / 2;
  const top = await page.evaluate(() => window.scrollY);
  const input = await page.context().newCDPSession(page);
  await input.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await swipe(input, { x: 320, y }, { x: 68, y });
  await expect.poll(() => track.evaluate(el => el.scrollLeft)).toBeGreaterThan(100);
  expect(await page.evaluate(() => window.scrollY)).toBe(top);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(portrait.width);
  await swipe(input, { x: 190, y }, { x: 190, y: y - 130 });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(top);
  await input.detach();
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

test("reducing motion during flight moves to the static evidence", async ({ page }) => {
  await page.goto("/");
  await live(page);
  await page.keyboard.press("PageDown");
  await at(page, .2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(realHeading(page)).toBeInViewport();
  await expectStatic(page);
});

test("context loss releases input and exposes the real evidence", async ({ page }) => {
  await page.goto("/");
  const canvas = await live(page);
  await canvas.evaluate(el => (el as HTMLCanvasElement).getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
  await expect(page.getByRole("status")).toBeVisible();
  await expectStatic(page);
});

for (const [label, url, reduced] of [["system preference", "/", true], ["query", "/?motion=reduce", false]] as const) {
  test("reduced motion via " + label + " bypasses the renderer", async ({ page, sceneRequests }) => {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await page.goto(url);
    await expectStatic(page);
    await expectSources(page);
    expect(sceneRequests).toEqual([]);
  });
}

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("renders evidence, source records and registration", async ({ page, sceneRequests }) => {
    await page.goto("/");
    await expectStatic(page);
    await expectSources(page);
    expect(sceneRequests).toEqual([]);
    await registration(page).click();
    await expect(page.getByRole("heading", { name: "เริ่มติดตามแปลงของคุณ" })).toBeVisible();
  });

  test("keeps the static Home registration anchor accessible", async ({ page }) => {
    await page.goto("/");
    const registration = page.locator("#journey").getByRole("link", { name: "สมัครสมาชิก", exact: true });
    await expect(registration).toHaveAttribute("href", "/login?mode=register");
    await registration.click();
    await expect(page).toHaveURL(/\/login\?mode=register$/);
    await expect(page.getByRole("heading", { name: "เริ่มติดตามแปลงของคุณ", exact: true })).toBeVisible();
  });

  test("the chapter links reach the source disclosure and registration with native navigation", async ({ page }) => {
    await page.goto("/#explore-field");
    await expect(exploreHeading(page)).toBeInViewport();
    await explore(page).locator('a[href="#field-reading"]').click();
    await expect(page).toHaveURL(/#field-reading$/);
    await expect(readingSummary(page)).toBeInViewport();
    const sources = page.locator("#results details");
    if (!await sources.evaluate((el: HTMLDetailsElement) => el.open)) await readingSummary(page).click();
    await expectSourceRecords(page);
    await page.goBack();
    await cardSignup(page).click();
    await expect(page).toHaveURL(/\/login\?mode=register$/);
    await expect(page.getByRole("heading", { name: "เริ่มติดตามแปลงของคุณ", exact: true })).toBeVisible();
  });
});

test("a first wheel gesture made while the scene loads is applied when it is ready", async ({ page }) => {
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
    await at(page, .25);
    await expect(page.getByRole("status")).toContainText("กำลังโหลด");
    expect(await page.evaluate(() => scrollY)).toBe(0);
  } finally {
    allowAsset();
  }
  await live(page);
  await at(page, .25);
  await expect(page.locator("#journey")).toHaveAttribute("data-chapter", "spacecraft");
});
