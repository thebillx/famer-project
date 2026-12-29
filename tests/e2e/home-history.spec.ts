import { expect, test, type Page } from "@playwright/test";

test.use({ channel: "chrome", launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

function position(page: Page) {
  return page.locator("#journey").evaluate(section => ({
    camera: Number(section.style.getPropertyValue("--flight-progress")),
    scroll: window.scrollY,
    card: document.getElementById("field-card-track")!.scrollLeft,
  }));
}

for (const origin of ["earth", "mid-flight", "reduced motion"] as const) {
  test("Back from the header archive link restores " + origin + " and its keyboard order", async ({ page }) => {
    const reduced = origin === "reduced motion";
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await page.goto("/");
    await expect(page.locator(reduced ? "#journey[data-static]" : "#journey[data-enhanced=true]")).toBeVisible();
    if (origin === "mid-flight") {
      await page.keyboard.press("PageDown");
      await expect.poll(async () => (await position(page)).camera).toBeCloseTo(.2);
    }
    const archiveLink = page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "ดูภาพดาวเทียมจริง" });
    const archiveTitle = page.locator("#results h2");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(archiveLink).toBeFocused();
    const before = await position(page);
    await page.keyboard.press("Enter");
    await expect(archiveTitle).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(archiveLink).toBeFocused();
    await expect(archiveLink).toBeInViewport();
    await expect.poll(() => position(page)).toEqual(before);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("navigation", { name: "เมนูหลัก" }).getByRole("link", { name: "เข้าสู่ระบบ" })).toBeFocused();
    await page.goForward();
    await expect(archiveTitle).toBeFocused();
    await expect(archiveTitle).toBeInViewport();
  });
}

test("the archive return link and its disclosures survive a visit to another page", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#results");
  await expect(page.locator("#results h2")).toBeFocused();
  await page.locator("#field-reading").click();
  const invitation = page.locator('#results a[href="#start-field"]');
  await invitation.scrollIntoViewIfNeeded();
  const before = await position(page);
  await invitation.click();
  await expect(page.locator("#start-field h2")).toBeFocused();
  await page.locator('#start-field a[href="/overview"]').click();
  await expect(page).toHaveURL(/\/overview$/);
  await page.goBack();
  await expect(page.locator("#start-field h2")).toBeFocused();
  await page.goBack();
  await expect(invitation).toBeFocused();
  await expect(invitation).toBeInViewport();
  await expect(page.locator("#results details")).toHaveAttribute("open");
  await expect.poll(() => position(page)).toEqual(before);
});

for (const mobile of [false, true]) {
  test.describe(mobile ? "stacked touch cards" : "pinned keyboard cards", () => {
    test.use({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      isMobile: mobile, hasTouch: mobile,
    });
    test("Back and Forward keep the answer card and its archive destination", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: mobile ? "reduce" : "no-preference" });
      await page.goto("/#explore-field");
      await expect(page.locator("#explore-field h2")).toBeFocused();
      const link = page.getByRole("link", { name: "เราวัดความเขียวยังไง" });
      if (mobile) {
        await link.scrollIntoViewIfNeeded();
      } else {
        await page.locator("#field-card-track").press("End");
        await expect(link).toBeFocused();
        await expect.poll(async () => (await position(page)).card).toBeGreaterThan(0);
      }
      await expect(link).toBeInViewport({ ratio: 1 });
      const before = await position(page);
      if (mobile) await link.tap();
      else await page.keyboard.press("Enter");
      const summary = page.locator("#field-reading");
      await expect(summary).toBeFocused();
      await page.goBack();
      await expect(page).toHaveURL(/#explore-field$/);
      await expect(link).toBeFocused();
      await expect(link).toBeInViewport({ ratio: 1 });
      await expect.poll(() => position(page)).toEqual(before);
      await page.goForward();
      await expect(page).toHaveURL(/#field-reading$/);
      await expect(summary).toBeFocused();
      await expect(summary).toBeInViewport();
    });
  });
}
