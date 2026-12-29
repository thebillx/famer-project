import { expect, test, type Page, type Route } from "@playwright/test";

test.use({ channel: "chrome", launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

const registrationValues = {
  email: "cinematic-signup@example.test",
  password: "StrongPass12345",
  display_name: "ผู้สมัครทดสอบ",
  // Not asked for: made from the name.
  organization_name: "แปลงของผู้สมัครทดสอบ"
};

const user = {
  id: "00000000-0000-0000-0000-000000000001",
  email: registrationValues.email,
  display_name: registrationValues.display_name
};

const organization = {
  id: "00000000-0000-0000-0000-000000000010",
  name: registrationValues.organization_name,
  slug: "signup-fixture",
  status: "active"
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function mockRegistration(page: Page, firstResponse: Promise<void>) {
  const state = { csrfCalls: 0, registerCalls: 0, payloads: [] as unknown[] };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/csrf") {
      expect(route.request().method()).toBe("GET");
      state.csrfCalls += 1;
      return json(route, { csrf_token: "signup-ui-fixture" });
    }
    if (path === "/api/v1/auth/register") {
      expect(route.request().method()).toBe("POST");
      expect(route.request().headers()["x-csrf-token"]).toBe("signup-ui-fixture");
      state.registerCalls += 1;
      state.payloads.push(route.request().postDataJSON());
      if (state.registerCalls === 1) {
        await firstResponse;
        return json(route, { error: { code: "service_unavailable", message: "private fixture detail" } }, 503);
      }
      return json(route, { user, organization }, 201);
    }
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, [organization]);
    if (path === `/api/v1/organizations/${organization.id}/members`) {
      return json(route, [{ id: "membership-1", user_id: user.id, role: "organization_owner", status: "active" }]);
    }
    if (path === "/api/v1/farms") return json(route, []);
    return json(route, { error: { code: "unexpected_fixture_request", message: "Unexpected fixture request" } }, 500);
  });
  return state;
}

test("registration submits the four-field auth contract, retries safely, and reaches the authenticated farms route", async ({ page }) => {
  let release!: () => void;
  const state = await mockRegistration(page, new Promise(resolve => { release = resolve; }));
  await page.goto("/#start-field");
  await expect(page.locator("#start-field h2")).toBeFocused();
  await page.locator("#start-field").getByRole("link", { name: "สมัครสมาชิก", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const form = dialog.locator("form");

  await form.getByLabel("อีเมล").fill(registrationValues.email);
  await form.getByLabel("รหัสผ่าน").fill(registrationValues.password);
  await form.getByLabel("ชื่อของคุณ").fill(registrationValues.display_name);
  expect(state.csrfCalls).toBe(0);
  expect(state.registerCalls).toBe(0);

  const submit = form.getByRole("button", { name: "สมัครสมาชิก", exact: true });
  await submit.click();
  try {
    await expect.poll(() => state.registerCalls).toBe(1);
    await expect(dialog.getByRole("button", { name: "ปิดหน้าต่างสมัครสมาชิก" })).toBeDisabled();
    await page.goBack();
    await expect(dialog).toBeVisible();
    await expect(form.getByLabel("อีเมล")).toHaveValue(registrationValues.email);
    expect(state.registerCalls).toBe(1);
  } finally { release(); }
  const formError = form.getByRole("alert");
  await expect(formError).toContainText("สมัครสมาชิกไม่สำเร็จ ตรวจสอบข้อมูลที่กรอกแล้วลองอีกครั้ง");
  await expect(formError).not.toContainText("private fixture detail");
  await expect(submit).toBeEnabled();

  await submit.click();
  await expect(page).toHaveURL(/\/farms$/);
  await expect(page.getByRole("heading", { name: "วาดแปลงแรก แล้วจะรู้ว่าต้องไปดูไหม" })).toBeVisible();
  expect(state.csrfCalls).toBe(1);
  expect(state.registerCalls).toBe(2);
  expect(state.payloads).toEqual([registrationValues, registrationValues]);
  await page.goBack();
  await expect(page).toHaveURL(/#start-field$/);
  await expect(dialog).toBeHidden();
  await page.locator('#start-field a[aria-haspopup="dialog"]').click();
  await expect(dialog.getByLabel("อีเมล")).toHaveValue("");
});

test("Back dismisses signup, Forward opens a fresh form, and explicit close consumes the same entry", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#results");
  await expect(page.locator("#results h2")).toBeFocused();
  const invitation = page.locator('#results a[href="#start-field"]');
  await invitation.click();
  const trigger = page.locator('#start-field a[aria-haspopup="dialog"]');
  await expect(trigger).toBeInViewport();
  const y = await page.evaluate(() => window.scrollY);
  const length = await page.evaluate(() => history.length);
  await trigger.click();
  const dialog = page.getByRole("dialog");
  const email = dialog.getByLabel("อีเมล");
  await email.fill(registrationValues.email);
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(/#start-field$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
  for (const close of ["Escape", "button"]) {
    await page.goForward();
    await expect(email).toHaveValue("");
    if (close === "Escape") {
      await email.fill(registrationValues.email);
      await page.reload();
      await expect(email).toHaveValue("");
      await page.keyboard.press("Escape");
    } else {
      await dialog.getByRole("button", { name: "ปิดหน้าต่างสมัครสมาชิก" }).click();
    }
    await expect(trigger).toBeFocused();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => history.length)).toBe(length + 1);
  }
  await page.goBack();
  await expect(invitation).toBeFocused();
  await expect(page).toHaveURL(/#results$/);
});

test("the phone signup sheet shows every box whole and at full width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#start-field");
  await page.locator('#start-field a[aria-haspopup="dialog"]').click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const email = await dialog.getByLabel("อีเมล").boundingBox();
  const name = await dialog.getByLabel("ชื่อของคุณ").boundingBox();
  const submit = await dialog.getByRole("button", { name: "สมัครสมาชิก", exact: true }).boundingBox();
  expect(name!.width).toBe(email!.width);
  expect(name!.y + name!.height).toBeLessThan(submit!.y);
  // Nothing is left to scroll to before the first mistake.
  expect(await dialog.locator(".as-registration-fields").evaluate((box) => box.scrollHeight - box.clientHeight)).toBeLessThanOrEqual(0);
});

test("a late signup close keeps the section the reader went back to", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#results");
  await expect(page.locator("#results h2")).toBeFocused();
  const invitation = page.locator('#results a[href="#start-field"]');
  await invitation.click();
  await page.locator('#start-field a[aria-haspopup="dialog"]').click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // Hold the browser's close event until after the second Back.
  await page.evaluate(() => document.addEventListener("close", event => {
    if (!event.isTrusted) return;
    event.stopImmediatePropagation();
    document.documentElement.dataset.closeHeld = "true";
  }, true));
  await dialog.getByRole("button", { name: "ปิดหน้าต่างสมัครสมาชิก" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-close-held", "true");
  await page.goBack();
  await expect(page).toHaveURL(/#results$/);
  await expect(invitation).toBeFocused();
  const y = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => document.querySelector("dialog")!.dispatchEvent(new Event("close")));
  await expect(invitation).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
});

test("invalid registration in the ending scene stays local and makes no API request", async ({ page }) => {
  const apiRequests: string[] = [];
  await page.route("**/api/v1/**", async (route) => {
    apiRequests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.abort();
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.locator("#start-field").getByRole("link", { name: "สมัครสมาชิก", exact: true }).click();

  const form = page.getByRole("dialog").locator("form");
  await form.getByRole("button", { name: "สมัครสมาชิก", exact: true }).click();
  await expect(form.getByText("กรุณากรอกอีเมล", { exact: true })).toBeVisible();
  await expect(form.getByLabel("อีเมล")).toHaveAttribute("aria-invalid", "true");
  expect(apiRequests).toEqual([]);
});

test("a signed-in user can retry logout and the protected page hides its actions after success", async ({ page }) => {
  let release!: () => void;
  const firstResponse = new Promise<void>(resolve => { release = resolve; });
  let logoutCalls = 0;
  let signedOut = false;
  await mockRegistration(page, Promise.resolve());
  await page.route("**/api/v1/auth/me", route => signedOut
    ? json(route, { error: { code: "authentication_required" } }, 401)
    : route.fallback());
  await page.route("**/api/v1/auth/refresh", route =>
    json(route, { error: { code: "invalid_refresh_token" } }, 401));
  await page.route("**/api/v1/auth/logout", async route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers()["x-csrf-token"]).toBe("signup-ui-fixture");
    logoutCalls += 1;
    if (logoutCalls === 1) {
      await firstResponse;
      return json(route, { error: { code: "service_unavailable" } }, 503);
    }
    signedOut = true;
    return route.fulfill({ status: 204 });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/farms");
  const logout = page.getByRole("button", { name: "ออกจากระบบ", exact: true });
  await expect(page.getByRole("link", { name: "วาดแปลงแรก" })).toBeVisible();
  await logout.focus();
  await page.keyboard.press("Enter");
  try {
    await expect(page.getByRole("button", { name: "กำลังออกจากระบบ…" })).toBeDisabled();
    await expect.poll(() => logoutCalls).toBe(1);
  } finally { release(); }
  await expect(page.getByRole("alert").filter({ hasText: "ยังยืนยันการออกจากระบบไม่ได้" })).toBeVisible();
  await expect(page.getByRole("link", { name: "วาดแปลงแรก" })).toBeVisible();
  await logout.click();
  await expect(page).toHaveURL(/\/login\?mode=login$/);
  await expect(page.getByRole("heading", { name: "เข้าสู่ระบบ", exact: true })).toBeVisible();
  expect(logoutCalls).toBe(2);

  await page.goto("/farms");
  await expect(page.getByRole("alert").filter({ hasText: "เซสชันหมดอายุ" })).toBeVisible();
  await expect(logout).toHaveCount(0);
  await expect(page.getByRole("link", { name: "วาดแปลงแรก" })).toHaveCount(0);
});

test("the data page is readable without an account and says what deleting really does", async ({ page }) => {
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { name: "ข้อมูลของคุณ", level: 1 })).toBeVisible();
    await expect(page.getByText("แต่ข้อมูลยังอยู่ในระบบ")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});
