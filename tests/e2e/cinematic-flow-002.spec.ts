import { expect, test as base, type Locator, type Page, type TestInfo } from "@playwright/test";
import archive from "../../apps/web/public/product/mae-hia/manifest.json";

// The public Home and its login handoff use local assets and public HTML only.
const test = base.extend<{ movieRequests: string[] }>({
  movieRequests: [async ({ page }, use) => {
    const movies: string[] = [];
    const api: string[] = [];
    await page.route(/\/api\//, (route) => {
      api.push(new URL(route.request().url()).pathname);
      return route.abort();
    });
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.endsWith(".mp4")) movies.push(pathname);
    });
    await use(movies);
    expect(api, "public pages must not request tenant data").toEqual([]);
  }, { auto: true }],
});

// The distributed H.264 film requires a browser with a native AVC decoder.
test.use({ channel: "chrome" });

const desktop = { width: 1440, height: 900 };
const portrait = { width: 390, height: 844 };
const registration = (page: Page) => page.locator("#results").getByRole("link", { name: "เริ่มติดตามแปลงของคุณ" });
const moviePath = (format: "desktop" | "portrait") => "/cinematic/home-flight/beam-" + format + ".mp4";

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name + ".png");
  await page.screenshot({ path });
  await info.attach(name, { path, contentType: "image/png" });
}

// Use the rendered runway so keyboard, resizing and short landscape viewports
// are checked against the same document coordinates a visitor actually reaches.
function journeyGeometry(page: Page) {
  return page.locator("#journey").evaluate((journey) => {
    const bounds = journey.getBoundingClientRect();
    const stage = journey.firstElementChild!.getBoundingClientRect();
    const travel = bounds.height - stage.height;
    return {
      start: scrollY + bounds.top,
      travel,
      progress: Math.max(0, Math.min(1, -bounds.top / travel)),
      stageTop: stage.top,
      viewport: innerHeight,
    };
  });
}

async function scrollToProgress(page: Page, progress: number) {
  const { start, travel } = await journeyGeometry(page);
  await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), start + travel * progress);
}

async function scrollOnePage(page: Page, key: "PageDown" | "PageUp") {
  const settled = page.evaluate(() => new Promise<void>((resolve) => {
    document.addEventListener("scrollend", () => resolve(), { once: true });
  }));
  await page.keyboard.press(key);
  await settled;
  return (await journeyGeometry(page)).progress;
}

async function expectFrame(page: Page, progress: number) {
  const video = page.locator("#viewer #flight");
  await expect(video).toBeInViewport();
  await expect(video).toHaveJSProperty("controls", false);
  await expect(video).toHaveJSProperty("paused", true);
  await expect.poll(() => video.evaluate((player: HTMLVideoElement, fraction) =>
    player.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !player.seeking
      ? Math.abs(player.currentTime - player.duration * fraction)
      : Infinity, progress)).toBeLessThan(0.12);
  return video;
}

function decodedFrame(video: Locator) {
  return video.evaluate((player: HTMLVideoElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 18;
    canvas.getContext("2d")!.drawImage(player, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  });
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
  await page.getByText("ที่มาของภาพและวิธีอ่านค่า", { exact: true }).click();
  const sources = page.locator("#results details");
  await expect(sources).toContainText(archive.comparison.commonPixels + " จาก " + archive.comparison.totalPixels + " จุด");
  await expect(sources).toContainText(archive.comparison.deltaNdvi.toFixed(5).replace("-", "−"));
  for (const observation of archive.observations) {
    await expect(sources.locator('a[href="' + observation.sourceUrl + '"]')).toBeVisible();
    await expect(sources.locator('img[src="' + observation.detailImage + '"]')).toBeVisible();
  }
}

async function expectStaticJourney(page: Page) {
  await expect(page.locator("#journey[data-enhanced=true]")).toHaveCount(0);
  const { travel, viewport } = await journeyGeometry(page);
  expect(travel, "the static stage must not leave an empty scrolling runway").toBeLessThan(viewport);
  await page.locator("#results").scrollIntoViewIfNeeded();
  await expectArchive(page);
}

for (const [format, viewport] of [["desktop", desktop], ["portrait", portrait]] as const) {
  test.describe(format, () => {
    test.use({ viewport, hasTouch: format === "portrait" });

    test("scrolls forward, holds the displayed frame, and rewinds from the archive", async ({ page, movieRequests }, info) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto("/");
      await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
      await expect(page.getByRole("button", { name: /เล่นเที่ยวบิน|play/i })).toHaveCount(0);
      await expect(page.locator('a[href*="/cinematic-lab"]')).toHaveCount(0);
      const poster = page.locator("#viewer picture img");
      await expect.poll(() => poster.evaluate((img: HTMLImageElement) => new URL(img.currentSrc).pathname))
        .toBe("/cinematic/home-flight/earth-" + format + ".jpg");
      await capture(page, info, format + "-earth");
      expect(movieRequests).toEqual([]);

      const geometry = await journeyGeometry(page);
      expect(geometry.travel).toBeGreaterThan(geometry.viewport);
      const distance = Math.round(geometry.travel / 4);
      if (format === "portrait") {
        const touch = await page.context().newCDPSession(page);
        await touch.send("Input.synthesizeScrollGesture", {
          x: viewport.width / 2, y: Math.floor(viewport.height * 0.85),
          yDistance: -distance, speed: 1400, gestureSourceType: "touch", preventFling: true,
        });
        await touch.detach();
      } else {
        await page.mouse.wheel(0, distance);
      }
      await expect.poll(async () => (await journeyGeometry(page)).progress).toBeGreaterThan(0.2);
      const earlyProgress = (await journeyGeometry(page)).progress;
      const video = await expectFrame(page, earlyProgress);
      await expect(video).toHaveJSProperty("currentSrc", new URL(moviePath(format), page.url()).href);
      const earlyFrame = await decodedFrame(video);
      const viewer = page.locator("#viewer");
      const earlyView = await viewer.screenshot();
      const stageTop = (await journeyGeometry(page)).stageTop;
      expect(Math.abs(stageTop), "the stage pins to the top of the viewport").toBeLessThan(2);

      await scrollToProgress(page, 0.5);
      await expectFrame(page, 0.5);
      const skip = page.getByRole("link", { name: "ข้ามไปดูแปลงตัวอย่าง" });
      const caption = viewer.locator("figcaption").filter({ hasText: "ภาพจำลอง" });
      await expect(skip).toHaveAttribute("href", "#results");
      for (const element of [skip, caption]) {
        await expect(element).toBeInViewport({ ratio: 0.99 });
        await expect.poll(() => element.evaluate((node) => node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))).toBe(true);
      }
      await skip.click({ trial: true });

      await scrollToProgress(page, 0.74);
      await expectFrame(page, 0.74);
      await expect.poll(() => decodedFrame(video)).not.toBe(earlyFrame);
      expect((await viewer.screenshot()).equals(earlyView), "the visible film changes while pinned").toBe(false);
      expect(Math.abs((await journeyGeometry(page)).stageTop - stageTop)).toBeLessThan(2);
      await capture(page, info, format + "-flight");
      const heldTime = await video.evaluate((player: HTMLVideoElement) => player.currentTime);
      // Observe the paused film across real time. A time-based player advances here.
      await page.waitForTimeout(400);
      await expect(video).toHaveJSProperty("currentTime", heldTime);

      await scrollToProgress(page, 1);
      await expectFrame(page, 1);
      await page.locator("#results h2").scrollIntoViewIfNeeded();
      await expect(page.locator("#results h2")).toBeInViewport();
      await expectArchive(page);
      await capture(page, info, format + "-results");

      await scrollToProgress(page, earlyProgress);
      await expectFrame(page, earlyProgress);
      await expect.poll(() => decodedFrame(video)).toBe(earlyFrame);
      expect(new Set(movieRequests)).toEqual(new Set([moviePath(format)]));
    });

    test("keyboard skip reaches the archive, source records and registration", async ({ page, movieRequests }) => {
      await page.goto("/");
      await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
      await page.getByRole("link", { name: "ข้ามไปดูแปลงตัวอย่าง" }).press("Enter");
      await expect(page.locator("#results")).toBeFocused();
      await expect(page.locator("#results h2")).toBeInViewport();
      await expectArchive(page);
      await expect(page.locator("#trust")).toContainText("ส่วนภาพแม่เหียะและค่า NDVI มาจากข้อมูล Sentinel-2B");
      await expectSources(page);
      expect(movieRequests).toEqual([]);
      const archiveUrl = page.url();
      await registration(page).click();
      await expect(page).toHaveURL(new URL("/login", archiveUrl).href);
      await expect(page.getByRole("textbox", { name: "ชื่อองค์กร" })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(archiveUrl);
      await expect(page.locator("#results")).toBeInViewport();
    });

    test("a failed media request collapses the runway and keeps the public evidence available", async ({ page, movieRequests }) => {
      await page.route("**/*.mp4", (route) => route.abort("failed"));
      await page.goto("/");
      await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
      await scrollToProgress(page, 0.4);
      await expect(page.getByRole("status")).toContainText("เปิดคลิปไม่ได้");
      await expectStaticJourney(page);
      expect(movieRequests).toContain(moviePath(format));
    });
  });
}

test("the global skip link moves keyboard navigation past the masthead", async ({ page, movieRequests }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "ข้ามไปยังเนื้อหา" });
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  expect(movieRequests).toEqual([]);
  await page.keyboard.press("Tab");
  await expect(page.locator("main :focus")).toHaveCount(1);
  await expect(page.locator("header :focus")).toHaveCount(0);
});

test("keyboard scrolling advances and reverses the paused film", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
  await scrollToProgress(page, 0.4);
  await expectFrame(page, 0.4);
  const advanced = await scrollOnePage(page, "PageDown");
  expect(advanced).toBeGreaterThan(0.4);
  await expectFrame(page, advanced);
  const reversed = await scrollOnePage(page, "PageUp");
  expect(reversed).toBeLessThan(advanced);
  await expectFrame(page, reversed);
});

test("reloading in the lower part of the journey restores the displayed frame", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
  await scrollToProgress(page, 0.86);
  const video = await expectFrame(page, 0.86);
  const frame = await decodedFrame(video);
  await page.reload();
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
  await expect.poll(async () => (await journeyGeometry(page)).progress).toBeCloseTo(0.86, 2);
  await expectFrame(page, 0.86);
  await expect.poll(() => decodedFrame(video)).toBe(frame);
});

test("resizing chooses the matching crop and seeks to the current scroll position", async ({ page }) => {
  await page.setViewportSize(portrait);
  await page.goto("/");
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
  await scrollToProgress(page, 0.32);
  const video = await expectFrame(page, 0.32);
  for (const [size, format] of [
    [{ width: portrait.height, height: portrait.width }, "desktop"],
    [{ width: 768, height: 1024 }, "portrait"],
  ] as const) {
    await page.setViewportSize(size);
    await expect(video).toHaveJSProperty("currentSrc", new URL(moviePath(format), page.url()).href);
    await expectFrame(page, (await journeyGeometry(page)).progress);
    await scrollToProgress(page, 0.6);
    await expectFrame(page, 0.6);
  }
});

for (const anchor of ["field", "results"]) {
  test("the direct #" + anchor + " link reaches public evidence without downloading the film", async ({ page, movieRequests }) => {
    await page.goto("/#" + anchor);
    await expect(page.locator("#results h2")).toBeInViewport();
    await expectArchive(page);
    expect(movieRequests).toEqual([]);
    await page.goto("/");
    const login = page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "เข้าสู่ระบบ" });
    const expected = new URL("/login?mode=login", page.url()).href;
    await login.click();
    await expect(page).toHaveURL(expected);
    await expect(page.getByRole("heading", { name: "เข้าสู่ระบบ AgriScope" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "ชื่อองค์กร" })).toHaveCount(0);
  });
}

test("changing motion preference while reading preserves the archive position in both directions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#results");
  const journey = page.locator("#journey");
  const heading = page.locator("#results h2");
  await expect(journey).toHaveAttribute("data-enhanced", "true");
  await expect(heading).toBeInViewport({ ratio: 0.99 });
  const readingTop = await heading.evaluate((element) => element.getBoundingClientRect().top);

  for (const preference of ["reduce", "no-preference"] as const) {
    await page.emulateMedia({ reducedMotion: preference });
    await expect(page.locator("#journey[data-enhanced=true]")).toHaveCount(preference === "reduce" ? 0 : 1);
    await expect(heading).toBeInViewport({ ratio: 0.99 });
    const top = await heading.evaluate((element) => element.getBoundingClientRect().top);
    expect(Math.abs(top - readingTop), "keep the reader at the same heading").toBeLessThan(2);
  }
});

test("enabling reduced motion midflight takes the reader directly to the static archive", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await expect(page.locator("#journey")).toHaveAttribute("data-enhanced", "true");
  await scrollToProgress(page, 0.5);
  await expectFrame(page, 0.5);
  const heading = page.locator("#results h2");
  await expect(heading).not.toBeInViewport();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("#journey[data-enhanced=true]")).toHaveCount(0);
  await expect(heading).toBeInViewport({ ratio: 0.99 });
  await expectStaticJourney(page);
});

for (const [description, path, reduce] of [
  ["system reduced motion", "/", true],
  ["the reduced-motion link", "/?motion=reduce", false],
] as const) {
  test(description + " offers a short static path to the archive", async ({ page, movieRequests }) => {
    await page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });
    await page.goto(path);
    await expectStaticJourney(page);
    await expectSources(page);
    expect(movieRequests).toEqual([]);
  });
}

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("server-rendered evidence, source records, direct movie and registration are reachable", async ({ page, movieRequests }) => {
    await page.goto("/");
    await expectStaticJourney(page);
    await expectSources(page);
    const movie = page.getByRole("link", { name: "เปิดคลิปจากโลกถึงแปลงนา" });
    await expect(movie).toHaveAttribute("href", /^\/cinematic\/home-flight\/beam-(desktop|portrait)\.mp4$/);
    expect(movieRequests).toEqual([]);
    await registration(page).click();
    await expect(page.getByRole("heading", { name: "เริ่มติดตามแปลงของคุณ" })).toBeVisible();
  });
});
