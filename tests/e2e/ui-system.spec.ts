import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";

const LOGIN_FAILURE = "เข้าสู่ระบบไม่สำเร็จ ตรวจสอบอีเมลและรหัสผ่านแล้วลองอีกครั้ง";
const CSRF_UI_FIXTURE = "csrf-ui-fixture";
const user = {
  id: "00000000-0000-0000-0000-000000000001",
  email: "viewer@example.com",
  display_name: "Viewer"
};
const organization = {
  id: "00000000-0000-0000-0000-000000000010",
  name: "Review Org",
  slug: "review-org",
  status: "active"
};
const farm = {
  id: "00000000-0000-0000-0000-000000000020",
  organization_id: organization.id,
  name: "Review Farm",
  province: "Chiang Mai",
  status: "active",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z"
};
const field = {
  id: "00000000-0000-0000-0000-000000000030",
  farm_id: farm.id,
  organization_id: organization.id,
  name: "Review Field",
  geometry: {
    type: "Polygon",
    coordinates: [[[98.98, 18.79], [98.99, 18.79], [98.99, 18.8], [98.98, 18.79]]]
  },
  area_sqm: "1200",
  area_rai: "0.75",
  status: "active",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z"
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function authModeButton(page: Page, name: "สมัครสมาชิก" | "เข้าสู่ระบบ") {
  return page.getByRole("group", { name: "สมัครสมาชิกหรือเข้าสู่ระบบ", exact: true })
    .getByRole("button", { name, exact: true });
}

async function mockWorkspace(page: Page, role = "viewer") {
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, [organization]);
    if (path === `/api/v1/organizations/${organization.id}/members`) {
      return json(route, [{ id: "membership-1", user_id: user.id, role, status: "active" }]);
    }
    if (path === "/api/v1/farms") return json(route, []);
    if (path === `/api/v1/farms/${farm.id}`) return json(route, farm);
    if (path === `/api/v1/farms/${farm.id}/fields`) return json(route, []);
    return json(route, { error: { code: "not_found", message: "Not found" } }, 404);
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
    .toBe(true);
}

function parseRgb(value: string) {
  const channels = value.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (!channels || channels.length !== 3) throw new Error(`Could not parse RGB color: ${value}`);
  return channels;
}

function contrastRatio(foreground: string, background: string) {
  const luminance = (value: string) => {
    const [red, green, blue] = parseRgb(value).map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

async function targetSize(locator: Locator) {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
}

test("global app colors are declared in the root token block", async () => {
  const source = await readFile("apps/web/app/globals.css", "utf8");
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rootTokenBlock = withoutComments.match(/:root\s*\{[^{}]*\}/);
  expect(rootTokenBlock, "expected a flat :root token block").not.toBeNull();

  const renderCss = withoutComments.replace(rootTokenBlock![0], "");
  const declarationValues = Array.from(
    renderCss.matchAll(/(?:^|[;{])\s*[\w-]+\s*:\s*([^;{}]+)/gm),
    (match) => match[1]
  );
  const rawColorPattern = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})(?![\da-f])|\b(?:rgb|hsl)a?\([^)]*\)/gi;
  const rawColors = declarationValues.flatMap((value) => value.match(rawColorPattern) ?? []);

  expect(rawColors).toEqual([]);
});

test("public auth frame is Thai-first, sample-safe, and separate from app navigation", async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin;
  const offOriginRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== appOrigin) offOriginRequests.push(request.url());
  });

  await page.goto("/login");

  await expect(page.getByRole("link", { name: "AgriScope Thailand หน้าหลัก" })).toHaveAttribute("href", "/");
  await expect(page.locator(".as-sidebar")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "แปลง", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "สมัครสมาชิก", exact: true })).toBeVisible();
  await expect(authModeButton(page, "สมัครสมาชิก")).toHaveAttribute("aria-pressed", "true");
  await expect(authModeButton(page, "เข้าสู่ระบบ")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("img", { name: "ภาพประกอบขอบเขตแปลงตัวอย่างบนพื้นผิวแผนที่" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "รหัสผ่าน", exact: true })).toHaveAccessibleDescription(
    "อย่างน้อย 12 ตัว มี A-Z, a-z และ 0-9 ครบ"
  );
  await expect(page.getByRole("textbox", { name: /องค์กร/ })).toHaveCount(0);
  await expect(page.locator("main .as-auth-layout > :first-child")).toHaveClass(/as-auth-form-panel/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(248, 247, 239)");
  await expect(page.locator(".as-auth-modes")).toHaveCSS("background-color", "rgb(239, 238, 229)");
  await expect(page.locator(".as-auth-title")).toHaveCSS("font-size", "40px");
  await expect(page.locator(".as-auth-layout")).toHaveCSS("backdrop-filter", "none");
  const fontStack = await page.locator("body").evaluate((element) => getComputedStyle(element).fontFamily);
  expect(fontStack).toContain("Sukhumvit Set");
  expect(fontStack).toContain("Noto Sans Thai");

  const visibleCopy = await page.locator("body").innerText();
  expect(visibleCopy).not.toContain("12.4%");
  expect(visibleCopy).not.toMatch(/\b(?:Live|Ready|health|risk|alert|diagnosis|prescription)\b/i);
  expect(offOriginRequests).toEqual([]);
});

test("schema errors are inline, associated, and cleared when auth mode changes", async ({ page }) => {
  await page.goto("/login");
  await page.locator("form").getByRole("button", { name: "สมัครสมาชิก", exact: true }).click();

  const email = page.getByRole("textbox", { name: "อีเมล", exact: true });
  const emailError = page.getByText("กรุณากรอกอีเมล", { exact: true });
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(emailError).toBeVisible();
  const describedBy = await email.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`#${describedBy!.split(" ").at(-1)}`)).toHaveText("กรุณากรอกอีเมล");

  await authModeButton(page, "เข้าสู่ระบบ").click();
  await expect(page.getByRole("heading", { level: 1, name: "เข้าสู่ระบบ", exact: true })).toBeVisible();
  await expect(emailError).toHaveCount(0);
  await expect(email).toHaveAttribute("autocomplete", "email");
  await expect(page.getByRole("textbox", { name: "รหัสผ่าน", exact: true })).toHaveAttribute("autocomplete", "current-password");
});

test("login pending state prevents duplicate submit and failure copy stays generic", async ({ page }) => {
  let csrfCalls = 0;
  let loginCalls = 0;
  const requestPaths: string[] = [];
  let releaseRequest: (() => void) | undefined;
  const requestReleased = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });

  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    requestPaths.push(path);
    if (path === "/api/v1/auth/csrf") {
      expect(route.request().method()).toBe("GET");
      csrfCalls += 1;
      return json(route, { csrf_token: CSRF_UI_FIXTURE });
    }
    if (path !== "/api/v1/auth/login") {
      return json(route, { error: { code: "unexpected", message: "Unexpected request" } }, 500);
    }
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers()["x-csrf-token"]).toBe(CSRF_UI_FIXTURE);
    loginCalls += 1;
    await requestReleased;
    return json(
      route,
      { error: { code: "invalid_credentials", message: "viewer@example.com does not exist" } },
      401
    );
  });

  await page.goto("/login");
  await authModeButton(page, "เข้าสู่ระบบ").click();
  await page.getByRole("textbox", { name: "อีเมล", exact: true }).fill("viewer@example.com");
  await page.getByRole("textbox", { name: "รหัสผ่าน", exact: true }).fill("StrongPassword123");
  const submit = page.locator("form button[type='submit']");
  expect(requestPaths).toEqual([]);
  expect(csrfCalls).toBe(0);
  expect(loginCalls).toBe(0);
  await submit.click();

  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await expect(page.getByText("กำลังเข้าสู่ระบบ…", { exact: true })).toBeVisible();
  await expect.poll(() => csrfCalls).toBe(1);
  await expect.poll(() => loginCalls).toBe(1);
  await submit.click({ force: true });
  expect(csrfCalls).toBe(1);
  expect(loginCalls).toBe(1);

  releaseRequest?.();
  await expect(page.getByRole("alert").filter({ hasText: LOGIN_FAILURE })).toHaveText(LOGIN_FAILURE);
  await expect(page.getByText("viewer@example.com does not exist")).toHaveCount(0);
  expect(requestPaths).toEqual(["/api/v1/auth/csrf", "/api/v1/auth/login"]);

  await authModeButton(page, "สมัครสมาชิก").click();
  await expect(page.getByText(LOGIN_FAILURE)).toHaveCount(0);
});

test("auth controls meet target sizes and expose two-tone focus contrast", async ({ page }) => {
  await page.goto("/login");

  const controls = [
    page.getByRole("link", { name: "AgriScope Thailand หน้าหลัก" }),
    authModeButton(page, "สมัครสมาชิก"),
    authModeButton(page, "เข้าสู่ระบบ"),
    page.getByRole("textbox", { name: "อีเมล", exact: true }),
    page.locator("form").getByRole("button", { name: "สมัครสมาชิก", exact: true })
  ];
  for (const control of controls) {
    const size = await targetSize(control);
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }

  const submit = page.locator("form").getByRole("button", { name: "สมัครสมาชิก", exact: true });
  await submit.focus();
  const primaryFocus = await submit.evaluate((element) => {
    const style = getComputedStyle(element);
    return { outline: style.outlineColor, background: style.backgroundColor, shadow: style.boxShadow };
  });
  expect(contrastRatio(primaryFocus.outline, primaryFocus.background)).toBeGreaterThanOrEqual(3);
  expect(primaryFocus.shadow).not.toBe("none");

  const email = page.getByRole("textbox", { name: "อีเมล", exact: true });
  await email.focus();
  const fieldFocus = await email.evaluate((element) => {
    const style = getComputedStyle(element);
    const root = getComputedStyle(document.documentElement);
    return {
      shadow: style.boxShadow,
      focusDark: root.getPropertyValue("--as-focus-dark").trim(),
      canvas: root.getPropertyValue("--as-bg").trim()
    };
  });
  expect(fieldFocus.shadow).not.toBe("none");
  const colors = await page.evaluate(([foreground, background]) => {
    const probe = document.createElement("span");
    probe.style.color = foreground;
    probe.style.backgroundColor = background;
    document.body.append(probe);
    const computed = getComputedStyle(probe);
    const result = [computed.color, computed.backgroundColor];
    probe.remove();
    return result;
  }, [fieldFocus.focusDark, fieldFocus.canvas]);
  expect(contrastRatio(colors[0], colors[1])).toBeGreaterThanOrEqual(3);
});

test("forced-colors keeps a visible system focus outline", async ({ browser }) => {
  const context = await browser.newContext({ forcedColors: "active" });
  const page = await context.newPage();
  await page.goto("/login");
  const email = page.getByRole("textbox", { name: "อีเมล", exact: true });
  await email.focus();

  const focus = await email.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth), color: style.outlineColor };
  });
  expect(focus.style).toBe("solid");
  expect(focus.width).toBeGreaterThanOrEqual(3);
  expect(focus.color).not.toBe("rgba(0, 0, 0, 0)");
  await context.close();
});

test("phone top bar keeps farms, account switch and sign-out reachable without a menu", async ({ page }) => {
  await mockWorkspace(page, "organization_owner");
  // This bar belongs to the page while it waits; hold the answer so it stays.
  await page.route("http://localhost:8000/api/v1/farms", () => undefined);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/farms");

  const nav = page.getByRole("navigation", { name: "เมนูพื้นที่ทำงาน" });
  await expect(nav).toBeVisible();
  await expect(page.locator(".as-menu-toggle, .as-sidebar")).toHaveCount(0);
  const farmsLink = nav.getByRole("link", { name: "แปลง", exact: true });
  await expect(farmsLink).toHaveAttribute("aria-current", "page");
  for (const target of [
    farmsLink,
    page.getByRole("link", { name: "เปลี่ยนบัญชี" }),
    page.getByRole("button", { name: "ออกจากระบบ", exact: true })
  ]) {
    await expect(target).toBeVisible();
    const size = await targetSize(target);
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }
  // The page clips sideways overflow, so check the last action itself ends inside the screen.
  for (const width of [390, 375, 361, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const right = await page.getByRole("button", { name: "ออกจากระบบ", exact: true })
      .evaluate((element) => element.getBoundingClientRect().right);
    expect(right, `sign-out at ${width}px`).toBeLessThanOrEqual(width);
  }
  // The account name leaves the narrow bar visually but is still announced.
  await expect(page.getByRole("status", { name: `บัญชีที่กำลังใช้งาน ${user.display_name}` })).toHaveCount(1);
  await expectNoHorizontalOverflow(page);
});

test("farms announces loading before the delayed collection resolves", async ({ page }) => {
  let releaseFarms: (() => void) | undefined;
  const farmsReleased = new Promise<void>((resolve) => {
    releaseFarms = resolve;
  });

  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, [organization]);
    if (path === `/api/v1/organizations/${organization.id}/members`) {
      return json(route, [{ id: "membership-1", user_id: user.id, role: "viewer", status: "active" }]);
    }
    if (path === "/api/v1/farms") {
      await farmsReleased;
      return json(route, [farm]);
    }
    return json(route, { error: { code: "not_found", message: "Not found" } }, 404);
  });

  await page.goto("/farms");
  const loadingStatus = page.getByRole("status").filter({ hasText: "กำลังโหลดรายการแปลง…" });
  try {
    await expect(loadingStatus).toBeVisible();
    await expect(page.getByRole("link", { name: farm.name })).toHaveCount(0);
  } finally {
    releaseFarms?.();
  }

  await expect(loadingStatus).toHaveCount(0);
  // With an area to show, the entry page goes straight to it.
  await expect(page).toHaveURL(new RegExp(`/farms/${farm.id}$`));
});

test("authenticated shell is Thai-first with one primary nav and a working skip target", async ({ page }) => {
  await mockWorkspace(page, "organization_owner");
  await page.route("http://localhost:8000/api/v1/farms", () => undefined);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/farms");

  const skipLink = page.getByRole("link", { name: "ข้ามไปยังเนื้อหา" });
  await expect(skipLink).toHaveAttribute("href", "#main-content");
  await skipLink.focus();
  await expect(skipLink).toBeVisible();
  await expect(page.locator("main#main-content")).toHaveCount(1);
  await expect(page.getByRole("navigation")).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "เมนูพื้นที่ทำงาน" })).toBeVisible();
  await expect(page.getByRole("link", { name: "แปลง", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: /เข้าสู่ระบบ|สมัครสมาชิก/ })).toHaveCount(0);
  await expect(page.locator(".as-sidebar")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test("reduced motion removes non-essential app transforms and transitions", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await mockWorkspace(page, "organization_owner");
  await page.goto("/farms");
  const action = page.getByRole("link", { name: "วาดแปลงแรก" });
  await action.hover();
  const motion = await action.evaluate((element) => {
    const style = getComputedStyle(element);
    return { duration: style.transitionDuration, transform: style.transform };
  });
  expect(motion.duration.split(",").every((value) => Number.parseFloat(value) <= 0.00001)).toBe(true);
  expect(motion.transform).toBe("none");
  await context.close();
});

test("login and authenticated frames do not overflow the required viewport matrix", async ({ page }) => {
  await mockWorkspace(page);
  const viewports = [
    { width: 320, height: 800 },
    { width: 375, height: 812 },
    { width: 414, height: 896 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
    { width: 1920, height: 1080 }
  ];

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto("/login");
    await expectNoHorizontalOverflow(page);
    await page.goto("/farms");
    await expectNoHorizontalOverflow(page);
  }
});

test("farm smoke routes retain active navigation and loading, permission, and error states", async ({ page }) => {
  await mockWorkspace(page, "viewer");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/farms");
  await expect(page.getByText("ยังไม่มีแปลงให้ดู")).toBeVisible();
  await expect(page.getByRole("link", { name: /เพิ่มแปลง/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ออกจากระบบ" })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.locator("main#main-content")).toHaveCount(1);
  // This is where that link leads, so the page does not repeat it.
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByText("ยังไม่มีขอบเขตแปลงที่บันทึกไว้")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.unrouteAll({ behavior: "wait" });
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, [organization]);
    if (path.endsWith("/members")) return json(route, []);
    if (path === "/api/v1/farms") {
      return json(route, { error: { code: "unavailable", message: "Farm service unavailable" } }, 503);
    }
    return json(route, []);
  });
  await page.goto("/farms");
  await expect(page.getByRole("alert").filter({ hasText: "โหลดรายการแปลงไม่สำเร็จ" })).toBeVisible();
  await expect(page.getByText("บริการรายการแปลงยังไม่พร้อมใช้งาน กรุณาลองใหม่อีกครั้ง")).toBeVisible();
  await expect(page.getByText("Farm service unavailable")).toHaveCount(0);
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Live", { exact: true })).toHaveCount(0);
});

test("field and satellite failures remain errors rather than empty states", async ({ page }) => {
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === `/api/v1/farms/${farm.id}`) return json(route, farm);
    if (path === `/api/v1/farms/${farm.id}/fields`) {
      return json(route, { error: { code: "unavailable", message: "Fields unavailable" } }, 503);
    }
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, [organization]);
    if (path.endsWith("/members")) {
      return json(route, [{ id: "membership-1", user_id: user.id, role: "organization_owner", status: "active" }]);
    }
    return json(route, { error: { code: "not_found", message: "Not found" } }, 404);
  });

  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByRole("alert").filter({ hasText: "โหลดข้อมูลแปลงไม่สำเร็จ" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Fields unavailable")).toHaveCount(0);
  await expect(page.getByText("ยังไม่มีขอบเขตแปลงที่บันทึกไว้")).toHaveCount(0);

  await page.unrouteAll({ behavior: "wait" });
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === `/api/v1/farms/${farm.id}`) return json(route, farm);
    if (path === `/api/v1/farms/${farm.id}/fields`) return json(route, [field]);
    if (path === `/api/v1/fields/${field.id}/satellite/latest`) {
      return json(route, { error: { code: "unavailable", message: "Satellite unavailable" } }, 503);
    }
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, [organization]);
    if (path.endsWith("/members")) {
      return json(route, [{ id: "membership-1", user_id: user.id, role: "organization_owner", status: "active" }]);
    }
    return json(route, { error: { code: "not_found", message: "Not found" } }, 404);
  });

  await page.reload();
  await page.getByText("ดูภาพย้อนหลังและตัวเลข", { exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "ยังไม่สามารถตรวจสอบข้อมูลดาวเทียมได้ กรุณาลองใหม่ภายหลัง" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Satellite unavailable")).toHaveCount(0);
  await expect(page.getByText("ยังไม่มีการตรวจสอบภาพดาวเทียมล่าสุด")).toHaveCount(0);
});

test("an address that leads nowhere says so in Thai and offers a way on", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "ไม่พบหน้านี้" })).toBeVisible();
  await expect(page.getByRole("link", { name: "ไปแปลงของฉัน" })).toHaveAttribute("href", "/farms");
  await expect(page.getByText("This page could not be found")).toHaveCount(0);
});

test("losing the connection is said once and clears when it is back", async ({ page, context }) => {
  await mockWorkspace(page, "organization_owner");
  await page.goto("/farms");
  await expect(page.getByRole("link", { name: "วาดแปลงแรก" })).toBeVisible();
  const notice = page.getByRole("status").filter({ hasText: "ไม่มีอินเทอร์เน็ต" });
  await expect(notice).toHaveCount(0);
  await context.setOffline(true);
  await expect(notice).toBeVisible();
  await context.setOffline(false);
  await expect(notice).toHaveCount(0);
});

for (const [name, status, says] of [
  ["the service is down", 503, "ติดต่อระบบไม่ได้ตอนนี้"],
  ["too many tries", 429, "ลองหลายครั้งเกินไป"]
] as const) {
  test(`signing in does not blame the password when ${name}`, async ({ page }) => {
    await page.route("http://localhost:8000/api/v1/**", (route) =>
      new URL(route.request().url()).pathname.endsWith("/csrf")
        ? json(route, { csrf_token: CSRF_UI_FIXTURE })
        : json(route, { error: { code: "unavailable", message: "raw detail" } }, status));
    await page.goto("/login?mode=login");
    await page.getByLabel("อีเมล").fill("viewer@example.com");
    await page.getByLabel("รหัสผ่าน").fill("StrongPass12345");
    await page.locator("form").getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: says })).toBeVisible();
    await expect(page.getByText(LOGIN_FAILURE)).toHaveCount(0);
  });
}
