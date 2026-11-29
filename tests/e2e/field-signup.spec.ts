import { expect, test, type Page, type Route } from "@playwright/test";

test.use({ channel: "chrome", launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

const registrationValues = {
  email: "cinematic-signup@example.test",
  password: "StrongPass12345",
  display_name: "ผู้สมัครทดสอบ",
  organization_name: "องค์กรทดสอบ"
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

async function mockRegistration(page: Page) {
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
  const state = await mockRegistration(page);
  await page.goto("/");
  const journey = page.locator("#journey");
  await expect(journey).toHaveAttribute("data-enhanced", "true", { timeout: 25_000 });
  await page.mouse.move(180, 320);
  await page.mouse.wheel(0, page.viewportSize()!.height * 2.88);
  await journey.getByRole("button", { name: "สมัครสมาชิก", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const form = dialog.locator("form");

  await form.getByLabel("อีเมล").fill(registrationValues.email);
  await form.getByLabel("รหัสผ่าน").fill(registrationValues.password);
  await form.getByLabel("ชื่อของคุณ").fill(registrationValues.display_name);
  await form.getByLabel("ชื่อองค์กร").fill(registrationValues.organization_name);
  expect(state.csrfCalls).toBe(0);
  expect(state.registerCalls).toBe(0);

  const submit = form.getByRole("button", { name: "สร้างบัญชี", exact: true });
  await submit.click();
  const formError = form.getByRole("alert");
  await expect(formError).toContainText("สร้างบัญชีไม่สำเร็จ กรุณาตรวจสอบข้อมูลและลองอีกครั้ง");
  await expect(formError).not.toContainText("private fixture detail");
  await expect(submit).toBeEnabled();

  await submit.click();
  await expect(page).toHaveURL(/\/farms$/);
  await expect(page.getByRole("heading", { name: "ฟาร์มของคุณ", exact: true })).toBeVisible();
  expect(state.csrfCalls).toBe(1);
  expect(state.registerCalls).toBe(2);
  expect(state.payloads).toEqual([registrationValues, registrationValues]);
});

test("invalid in-scene registration stays local and makes no API request", async ({ page }) => {
  const apiRequests: string[] = [];
  await page.route("**/api/v1/**", async (route) => {
    apiRequests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.abort();
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.locator("#journey").getByRole("link", { name: "สมัครสมาชิก", exact: true }).click();

  const form = page.getByRole("dialog").locator("form");
  await form.getByRole("button", { name: "สร้างบัญชี", exact: true }).click();
  await expect(form.getByText("กรุณากรอกอีเมล", { exact: true })).toBeVisible();
  await expect(form.getByLabel("อีเมล")).toHaveAttribute("aria-invalid", "true");
  expect(apiRequests).toEqual([]);
});
