import { expect, test, type Page, type TestInfo } from "@playwright/test";
import archive from "../../apps/web/public/product/mae-hia/manifest.json";

// The distributed H.264 film requires a browser with a native AVC decoder.
test.use({ channel: "chrome" });

const desktop = { width: 1440, height: 900 };
const portrait = { width: 390, height: 844 };
const registration = (page: Page) => page.locator("#results").getByRole("link", { name: "เริ่มติดตามแปลงของคุณ" });
const play = (page: Page) => page.getByRole("button", { name: "เล่นเที่ยวบิน", exact: true });

function observeRequests(page: Page) {
  const movies: string[] = [];
  const api: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith(".mp4")) movies.push(pathname);
    if (pathname.startsWith("/api/")) api.push(pathname);
  });
  return { movies, api };
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name + ".png");
  await page.screenshot({ path });
  await info.attach(name, { path, contentType: "image/png" });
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
}

for (const [format, viewport] of [["desktop", desktop], ["portrait", portrait]] as const) {
  test.describe(format, () => {
    test.use({ viewport });

    test("plays the film at normal speed through its natural end", async ({ page }, info) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const requests = observeRequests(page);
      await page.goto("/");
      await expect(play(page)).toBeVisible();
      const video = page.locator("video");
      await expect(video).toHaveCount(1);
      await expect(page.locator('a[href*="/cinematic-lab"]')).toHaveCount(0);
      const poster = page.locator("#viewer picture img");
      await expect.poll(() => poster.evaluate((img: HTMLImageElement) => new URL(img.currentSrc).pathname))
        .toBe("/cinematic/home-flight/earth-" + format + ".jpg");
      await capture(page, info, format + "-earth");
      expect(requests.movies).toEqual([]);
      await expect(page.locator("#results")).toBeHidden();

      await play(page).click();
      await expect(video).toHaveJSProperty("playbackRate", 1);
      await expect(video).toHaveJSProperty("controls", true);
      const moviePath = "/cinematic/home-flight/beam-" + format + ".mp4";
      await expect(video).toHaveJSProperty("currentSrc", new URL(moviePath, page.url()).href);
      await expect.poll(() => video.evaluate((player: HTMLVideoElement) => player.currentTime), { timeout: 20_000 })
        .toBeGreaterThan(8);
      await capture(page, info, format + "-flight");
      await expect(video).toHaveJSProperty("ended", true, { timeout: 25_000 });
      await expectArchive(page);
      await expect(page.locator("#results")).toBeFocused();
      await expect(page.getByRole("button", { name: "เล่นเที่ยวบินอีกครั้ง" })).toBeVisible();
      expect(new Set(requests.movies)).toEqual(new Set([moviePath]));
      expect(requests.api).toEqual([]);
      await capture(page, info, format + "-results");
    });

    test("skip opens the public archive and its sources without requesting a film", async ({ page }) => {
      const requests = observeRequests(page);
      await page.goto("/");
      await expect(play(page)).toBeVisible();
      await page.getByRole("link", { name: "ข้ามไปดูแปลงตัวอย่าง" }).press("Enter");
      await expect(page.locator("#results")).toBeFocused();
      await expectArchive(page);
      await expect(page.locator("#trust")).toContainText("ส่วนภาพแม่เหียะและค่า NDVI มาจากข้อมูล Sentinel-2B");
      await page.getByText("ที่มาของภาพและวิธีอ่านค่า", { exact: true }).click();
      const sources = page.locator("#results details");
      await expect(sources).toContainText(archive.comparison.commonPixels + " จาก " + archive.comparison.totalPixels + " จุด");
      await expect(sources).toContainText(archive.comparison.deltaNdvi.toFixed(5).replace("-", "−"));
      for (const observation of archive.observations) {
        await expect(sources.locator('a[href="' + observation.sourceUrl + '"]')).toBeVisible();
        await expect(sources.locator('img[src="' + observation.detailImage + '"]')).toBeVisible();
      }
      expect(requests.movies).toEqual([]);
      expect(requests.api).toEqual([]);
    });

    test("a failed movie download leaves the archive and registration available", async ({ page }) => {
      await page.route("**/*.mp4", (route) => route.abort("failed"));
      await page.goto("/");
      await play(page).click();
      await expect(page.getByRole("status")).toContainText("เปิดคลิปไม่ได้");
      await expectArchive(page);
    });

    test("a browser playback denial leaves native controls, public results and registration available", async ({ page }) => {
      await page.addInitScript(() => {
        HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException("Playback requires a gesture", "NotAllowedError"));
      });
      await page.goto("/");
      await play(page).click();
      await expect(page.getByRole("status")).toContainText("กดเล่นที่ตัววิดีโอ");
      await expect(page.locator("video")).toHaveJSProperty("controls", true);
      await expectArchive(page);
    });
  });
}

test("the field CTA opens registration and the header sign-in opens login on the same origin", async ({ page }) => {
  await page.goto("/#results");
  await expect(registration(page)).toBeVisible();
  const origin = new URL(page.url()).origin;
  await registration(page).click();
  await expect(page).toHaveURL((url) => url.origin === origin && url.pathname === "/login");
  await expect(page.getByRole("heading", { name: "เริ่มติดตามแปลงของคุณ" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "ชื่อองค์กร" })).toBeVisible();

  await page.goto("/");
  await page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "เข้าสู่ระบบ" }).click();
  await expect(page).toHaveURL(new URL("/login?mode=login", origin).href);
  await expect(page.getByRole("heading", { name: "เข้าสู่ระบบ AgriScope" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "ชื่อองค์กร" })).toHaveCount(0);
});

for (const [description, path, reduce] of [
  ["prefers-reduced-motion", "/", true],
  ["the legacy field anchor", "/#field", false],
  ["the legacy motion query", "/?motion=reduce", false],
] as const) {
  test(description + " shows the archive without requesting a film", async ({ page }) => {
    const requests = observeRequests(page);
    await page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });
    await page.goto(path);
    await expect(page.getByRole("button", { name: "เล่นเที่ยวบินอีกครั้ง" })).toBeVisible();
    await expectArchive(page);
    expect(requests.movies).toEqual([]);
  });
}

test("rotating a paused or playing film preserves the playhead and playback choice", async ({ page }) => {
  await page.setViewportSize(portrait);
  await page.goto("/");
  await play(page).click();
  const video = page.locator("video");
  const time = () => video.evaluate((player: HTMLVideoElement) => player.currentTime);
  await expect.poll(time).toBeGreaterThan(2);
  await video.press("Space");
  await expect(video).toHaveJSProperty("paused", true);
  const pausedAt = await time();

  await page.setViewportSize({ width: portrait.height, height: portrait.width });
  await expect(video).toHaveJSProperty("currentSrc", new URL("/cinematic/home-flight/beam-desktop.mp4", page.url()).href);
  await expect.poll(() => video.evaluate((player: HTMLVideoElement) => player.readyState)).toBeGreaterThanOrEqual(2);
  await expect(video).toHaveJSProperty("paused", true);
  expect(Math.abs(await time() - pausedAt)).toBeLessThan(0.35);
  await video.press("Space");
  await expect.poll(time).toBeGreaterThan(pausedAt + 0.5);

  const playingAt = await time();
  await page.setViewportSize(portrait);
  await expect(video).toHaveJSProperty("currentSrc", new URL("/cinematic/home-flight/beam-portrait.mp4", page.url()).href);
  await expect.poll(() => video.evaluate((player: HTMLVideoElement) => player.readyState)).toBeGreaterThanOrEqual(2);
  expect(await time()).toBeGreaterThanOrEqual(playingAt - 0.35);
  await expect(video).toHaveJSProperty("paused", false);
  await expect.poll(time).toBeGreaterThan(playingAt + 0.5);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the public archive, sources, registration and direct movie link work in server-rendered HTML", async ({ page }) => {
    const requests = observeRequests(page);
    await page.goto("/");
    await expectArchive(page);
    await page.getByText("ที่มาของภาพและวิธีอ่านค่า", { exact: true }).click();
    await expect(page.locator("#results details a").first()).toBeVisible();
    const movie = page.getByRole("link", { name: "เปิดคลิปจากโลกถึงแปลงนา" });
    await expect(movie).toHaveAttribute("href", /^\/cinematic\/home-flight\/beam-(desktop|portrait)\.mp4$/);
    await expect(play(page)).toHaveCount(0);
    expect(requests.movies).toEqual([]);
    await registration(page).click();
    await expect(page.getByRole("heading", { name: "เริ่มติดตามแปลงของคุณ" })).toBeVisible();
  });
});
