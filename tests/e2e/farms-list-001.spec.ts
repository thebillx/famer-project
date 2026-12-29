import { readFile } from "node:fs/promises";
import { expect, test, type Page, type Route } from "@playwright/test";

const user = {
  id: "10000000-0000-0000-0000-000000000001",
  email: "farms@example.com",
  display_name: "ผู้ใช้แปลง"
};
const userB = {
  id: "10000000-0000-0000-0000-000000000002",
  email: "farms-b@example.com",
  display_name: "ผู้ใช้แปลง บี"
};
const organizations = [
  { id: "20000000-0000-0000-0000-000000000001", name: "สหกรณ์แม่ริม", slug: "mae-rim", status: "active" },
  { id: "20000000-0000-0000-0000-000000000002", name: "กลุ่มเกษตรเหนือ", slug: "north", status: "active" }
];
const farms = [
  {
    id: "30000000-0000-0000-0000-000000000001",
    organization_id: organizations[0].id,
    name: "สวนลำไยแม่ริม",
    province: "เชียงใหม่",
    status: "active",
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-20T05:00:00Z"
  },
  {
    id: "30000000-0000-0000-0000-000000000002",
    organization_id: "20000000-0000-0000-0000-000000000099",
    name: "<img src=x onerror=fetch('https://example.invalid')>",
    province: null,
    status: "active",
    created_at: "2026-08-02T00:00:00Z",
    updated_at: "2026-08-21T05:00:00Z"
  }
];
const farmB = {
  id: "30000000-0000-0000-0000-000000000099",
  organization_id: "20000000-0000-0000-0000-000000000099",
  name: "สวนของผู้ใช้บี",
  province: "ลำพูน",
  status: "active",
  created_at: "2026-08-03T00:00:00Z",
  updated_at: "2026-08-22T05:00:00Z"
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

type WorkspaceMock = {
  role?: string;
  farmResponse?: unknown;
  farmStatus?: number;
  organizationsResponse?: typeof organizations;
  delayMembership?: Promise<void>;
  delayFarms?: Promise<void>;
  membershipFailure?: boolean;
  memberStatus?: string;
  overviews?: Record<string, unknown[] | "error">;
  delayOverview?: Promise<void>;
};

async function mockWorkspace(page: Page, options: WorkspaceMock = {}) {
  const counts = new Map<string, number>();
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    counts.set(path, (counts.get(path) ?? 0) + 1);
    expect(request.method()).toBe("GET");

    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") {
      return json(route, options.organizationsResponse ?? organizations);
    }
    if (path.endsWith("/members")) {
      await options.delayMembership;
      if (options.membershipFailure) {
        return json(route, { error: { code: "unavailable", message: "Permission unavailable" } }, 503);
      }
      return json(route, [{
        id: "40000000-0000-0000-0000-000000000001",
        user_id: user.id,
        role: options.role ?? "organization_owner",
        status: options.memberStatus ?? "active"
      }]);
    }
    if (/^\/api\/v1\/farms\/[^/]+\/fields$/.test(path)) return json(route, []);
    const one = path.match(/^\/api\/v1\/farms\/([^/]+)$/);
    if (one) {
      const found = (Array.isArray(options.farmResponse) ? options.farmResponse as typeof farms : farms).find((farm) => farm.id === one[1]);
      return found ? json(route, found) : json(route, { error: { code: "not_found", message: "Not found" } }, 404);
    }
    if (path === "/api/v1/farms") {
      await options.delayFarms;
      return json(
        route,
        options.farmResponse ?? farms,
        options.farmStatus ?? 200
      );
    }
    const overview = path.match(/^\/api\/v1\/farms\/([^/]+)\/inspection-overview$/);
    if (overview) {
      await options.delayOverview;
      const response = options.overviews?.[overview[1]] ?? [];
      return response === "error"
        ? json(route, { error: { code: "unavailable", message: "Overview unavailable" } }, 503)
        : json(route, response);
    }
    return json(route, { error: { code: "unexpected", message: "Unexpected request" } }, 500);
  });
  return counts;
}

test("the entry page opens the area with the most fields to visit", async ({ page, baseURL }) => {
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (![new URL(baseURL ?? "http://localhost:3000").origin, "http://localhost:8000"].includes(url.origin) && !/openfreemap/.test(url.host)) {
      externalRequests.push(request.url());
    }
  });
  await page.route("https://tiles.openfreemap.org/**", (route) => json(route, { version: 8, sources: {}, layers: [] }));
  let release: (() => void) | undefined;
  const delayOverview = new Promise<void>((resolve) => { release = resolve; });
  await mockWorkspace(page, {
    delayOverview,
    overviews: {
      [farms[0].id]: [overviewItem("f1", "MEASURED", "2026-08-22T03:50:00Z")],
      [farms[1].id]: [overviewItem("f2", "NEEDS_INSPECTION", "2026-08-22T03:50:00Z")]
    }
  });
  await page.goto("/farms");
  // It waits for every area's saved answer rather than guessing.
  await expect(page.getByRole("status").filter({ hasText: "กำลังเปิดแปลงของคุณ…" })).toBeVisible();
  await expect(page).toHaveURL(/\/farms$/);
  release?.();
  await expect(page).toHaveURL(new RegExp(`/farms/${farms[1].id}$`));
  // A name is text, whatever it contains.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(farms[1].name);
  await expect(page.locator("main img")).toHaveCount(0);
  expect(externalRequests).toEqual([]);
});

test("with nothing to visit the first area opens, and other areas keep their own status", async ({ page }) => {
  const third = { ...farms[0], id: "30000000-0000-0000-0000-000000000003", name: "ไร่ดอยสะเก็ด" };
  const fourth = { ...farms[0], id: "30000000-0000-0000-0000-000000000004", name: "สวนสันกำแพง" };
  await mockWorkspace(page, {
    farmResponse: [farms[0], farms[1], third, fourth],
    overviews: {
      [farms[0].id]: [overviewItem("f1", "MEASURED", "2026-08-22T03:50:00Z")],
      [farms[1].id]: [overviewItem("f2", "MEASURED", "2026-08-22T03:50:00Z"), overviewItem("f3", "NOT_ASSESSABLE", "2026-08-22T03:50:00Z")],
      [third.id]: "error"
    }
  });
  await page.goto("/farms");
  await expect(page).toHaveURL(new RegExp(`/farms/${farms[0].id}$`));
  await page.getByText("เปลี่ยนหรือแก้ไขพื้นที่").click();
  const others = page.getByRole("list", { name: "พื้นที่อื่น" }).getByRole("listitem");
  // An unknown field, a failed read and an empty area never read as fine.
  await expect(others.locator("small")).toHaveText(["ยังบอกไม่ได้ 1 จาก 2 แปลง", "ยังอ่านผลไม่ได้", "ยังไม่มีแปลง"]);
  await others.nth(1).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/farms/${third.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(third.name);
});

test("another area with fields to visit is said without opening the menu", async ({ page }) => {
  await mockWorkspace(page, {
    overviews: { [farms[1].id]: [overviewItem("f1", "NEEDS_INSPECTION", "2026-08-22T03:50:00Z"), overviewItem("f2", "MEASURED", "2026-08-22T03:50:00Z")] }
  });
  await page.goto(`/farms/${farms[0].id}`);
  await expect(page.getByRole("link", { name: /ควรไปดู 1 จาก 2 แปลง/ })).toHaveAttribute("href", `/farms/${farms[1].id}`);
});

test("an area that cannot be read still opens instead of holding the entry page", async ({ page }) => {
  await mockWorkspace(page, { overviews: { [farms[0].id]: "error", [farms[1].id]: "error" } });
  await page.goto("/farms");
  await expect(page).toHaveURL(new RegExp(`/farms/${farms[0].id}$`));
});

test("the add page keeps the asked-for area, offers only areas the account manages, and can start a new one", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto(`/farms/new?farm=${farms[0].id}`);
  const area = page.getByLabel("อยู่ในพื้นที่ไหน");
  await expect(area).toHaveValue(farms[0].id);
  // farms[1] belongs to an organization this account is not in.
  await expect(area.locator("option")).toHaveText([farms[0].name, "+ พื้นที่ใหม่"]);
  await expect(page.getByLabel("ชื่อพื้นที่")).toHaveCount(0);
  await area.selectOption({ label: "+ พื้นที่ใหม่" });
  await expect(page.getByLabel("ชื่อพื้นที่")).toBeVisible();
  await expect(page.getByLabel("องค์กร")).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toBeDisabled();
});

for (const [name, options, text] of [
  ["a viewer", { role: "viewer" }, "บัญชีนี้มีสิทธิ์ดูข้อมูลเท่านั้น"],
  ["an unknown role", { role: "future_admin" }, "บัญชีนี้มีสิทธิ์ดูข้อมูลเท่านั้น"],
  ["a failed role check", { membershipFailure: true }, "ยังเปิดหน้าเพิ่มแปลงไม่ได้"]
] as const) {
  test(`the add page stays closed for ${name}`, async ({ page }) => {
    await mockWorkspace(page, options);
    await page.goto("/farms/new");
    await expect(page.getByText(text)).toBeVisible();
    await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toHaveCount(0);
  });
}

test("a failed save names the step that failed, keeps the made area, and clears when another area is picked", async ({ page }) => {
  await mockWorkspace(page);
  const posts: string[] = [];
  let areaFails = true;
  let held: Promise<void> | undefined;
  await page.route("http://localhost:8000/api/v1/auth/csrf", (route) => json(route, { csrf_token: "test-csrf" }));
  await page.route(/\/api\/v1\/farms(\/[^/]+\/fields)?$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const path = new URL(route.request().url()).pathname;
    posts.push(path);
    await held;
    if (path.endsWith("/farms") && !areaFails) return json(route, { ...farms[0], id: "made-area", name: "สวนใหม่" }, 201);
    return json(route, { error: { code: "invalid_request", message: "Rejected" } }, 422);
  });
  await page.goto(`/farms/new?farm=${farms[0].id}`);
  await page.getByLabel("ชื่อแปลง").fill("แปลงทดสอบ");
  const area = page.getByLabel("อยู่ในพื้นที่ไหน");
  await area.selectOption({ label: "+ พื้นที่ใหม่" });
  await page.getByLabel("ชื่อพื้นที่").fill("สวนใหม่");
  await page.getByRole("button", { name: /กรอกพิกัด/ }).click();
  for (const [index, [lat, lng]] of [["18.7901", "98.9801"], ["18.7911", "98.9811"], ["18.7911", "98.9801"]].entries()) {
    await page.getByLabel("ละติจูด").fill(lat);
    await page.getByLabel("ลองจิจูด").fill(lng);
    await page.getByRole("button", { name: `เพิ่มจุดที่ ${index + 1}`, exact: true }).click();
  }
  const save = page.getByRole("button", { name: "บันทึกแปลง" });
  const areaError = page.getByText("สร้างพื้นที่ไม่สำเร็จ กรุณาลองอีกครั้ง");
  const fieldError = page.getByText("บันทึกแปลงไม่สำเร็จ กรุณาตรวจสอบขอบเขตและลองอีกครั้ง");
  await save.click();
  await expect(areaError).toBeVisible();

  areaFails = false;
  await save.click();
  await expect(fieldError).toBeVisible();
  await expect(areaError).toHaveCount(0);
  await expect(area).toHaveValue("made-area");
  // Trying again sends only the field: the area is already made.
  let release: (() => void) | undefined;
  held = new Promise<void>((resolve) => { release = resolve; });
  await save.click();
  // While it is being sent, neither the area nor the button can start another.
  await expect(area).toBeDisabled();
  await expect(page.locator("button[aria-busy=true], button:disabled").filter({ hasText: /บันทึก/ })).toBeVisible();
  release?.();
  await expect.poll(() => posts.length).toBe(4);
  await expect(fieldError).toBeVisible();
  expect(posts).toEqual(["/api/v1/farms", "/api/v1/farms", "/api/v1/farms/made-area/fields", "/api/v1/farms/made-area/fields"]);

  // The old failure is not about the area picked next.
  await area.selectOption({ label: "+ พื้นที่ใหม่" });
  await expect(areaError).toHaveCount(0);
  await expect(fieldError).toHaveCount(0);
  await expect(page.getByLabel("ชื่อแปลง")).toHaveValue("แปลงทดสอบ");
});

test("initial loading withholds the add action, and a failed role check keeps it closed", async ({ page }) => {
  let release: (() => void) | undefined;
  const delayFarms = new Promise<void>((resolve) => { release = resolve; });
  await mockWorkspace(page, { delayFarms, farmResponse: [], membershipFailure: true });
  await page.goto("/farms");
  await expect(page.getByRole("status").filter({ hasText: "กำลังโหลดรายการแปลง…" })).toBeVisible();
  await expect(page.getByRole("link", { name: /เพิ่มแปลง/ })).toHaveCount(0);
  release?.();
  await expect(page.getByRole("alert").filter({ hasText: "ยังตรวจสอบสิทธิ์การสร้างแปลงไม่ได้" })).toBeVisible();
  await expect(page.getByRole("link", { name: /เพิ่มแปลง/ })).toHaveCount(0);
});

test("empty states distinguish manager, viewer, and no organization", async ({ page }) => {
  await mockWorkspace(page, { farmResponse: [], role: "organization_owner" });
  await page.goto("/farms");
  await expect(page.getByRole("heading", { name: "วาดแปลงแรก แล้วจะรู้ว่าต้องไปดูไหม" })).toBeVisible();
  await expect(page.getByRole("link", { name: "วาดแปลงแรก", exact: true })).toHaveAttribute("href", "/farms/new");

  await page.unrouteAll({ behavior: "wait" });
  await mockWorkspace(page, { farmResponse: [], role: "viewer" });
  await page.reload();
  await expect(page.getByText("ยังไม่มีแปลงที่เข้าถึงได้")).toBeVisible();
  await expect(page.getByRole("link", { name: /เพิ่มแปลง/ })).toHaveCount(0);

  await page.unrouteAll({ behavior: "wait" });
  await mockWorkspace(page, { farmResponse: [], organizationsResponse: [] });
  await page.reload();
  await expect(page.getByText("บัญชีนี้ยังไม่มีพื้นที่ทำงานขององค์กร")).toBeVisible();
});

test("the first-field page works without its map and says the answer shown is an example", async ({ page }) => {
  await mockWorkspace(page, { farmResponse: [], role: "organization_owner" });
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/farms");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("วาดแปลงแรก แล้วจะรู้ว่าต้องไปดูไหม");
  await expect(page.getByText("ตัวอย่าง", { exact: true })).toBeVisible();
  await expect(page.locator("[data-map-watermark]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ออกจากระบบ" })).toBeVisible();
  await page.getByRole("link", { name: "วาดแปลงแรก", exact: true }).click();
  await expect(page).toHaveURL(/\/farms\/new$/);
  expect(errors).toEqual([]);
});

test("drawing the first field opens on the same map picture, with its credit, while the new map loads", async ({ page }) => {
  await mockWorkspace(page, { farmResponse: [], role: "organization_owner" });
  let hold = false;
  const style = { version: 8, sources: {}, layers: [{ id: "ground", type: "background", paint: { "background-color": "#1c5a2c" } }] };
  await page.route("https://tiles.openfreemap.org/**", (route) => (hold ? undefined : json(route, style)));
  await page.goto("/farms");
  await expect(page.locator("[data-ready=true]")).toBeAttached();
  hold = true; // The next page's map now never arrives.
  await page.getByRole("link", { name: "วาดแปลงแรก", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "เพิ่มแปลง" })).toBeVisible();
  const still = page.locator('img[src^="data:image/jpeg"]');
  await expect(still).toBeVisible();
  const box = await still.boundingBox();
  expect(box).toMatchObject({ x: 0, y: 0, width: page.viewportSize()!.width, height: page.viewportSize()!.height });
  await expect(page.locator("[data-map-watermark]")).toHaveCount(1);
  await expect(page.getByPlaceholder("กรุณากรอกชื่อพื้นที่")).toBeVisible();
  // Clearing the ready-made name says what to put there instead.
  const naming = page.getByText("ตั้งชื่อให้รู้ว่าเป็นแปลงไหน เช่น นาหลังบ้าน");
  await expect(naming).toHaveCount(0);
  await page.getByPlaceholder("กรุณากรอกชื่อแปลง").fill("");
  await expect(naming).toBeVisible();
  // It was only for that one step: a reload starts without it.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "เพิ่มแปลง" })).toBeVisible();
  await expect(still).toHaveCount(0);
});

test("coming back to the tab keeps the first-field page until a fresh check says otherwise", async ({ page }) => {
  await mockWorkspace(page, { farmResponse: [], role: "organization_owner" });
  await page.goto("/farms");
  const title = page.getByRole("heading", { name: "วาดแปลงแรก แล้วจะรู้ว่าต้องไปดูไหม" });
  await expect(title).toBeVisible();
  await title.evaluate((element) => { (window as unknown as { firstTitle: Element }).firstTitle = element; });
  const comeBack = () => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); });

  // Same answer: the page, and so its map, is never taken down.
  const checked = page.waitForResponse((response) => /\/members/.test(response.url()));
  await comeBack();
  await checked;
  await page.waitForTimeout(300);
  await expect(title).toBeVisible();
  expect(await title.evaluate((element) => element === (window as unknown as { firstTitle: Element }).firstTitle)).toBe(true);

  // The role was taken away meanwhile: the drawing action goes.
  await page.unrouteAll({ behavior: "wait" });
  await mockWorkspace(page, { farmResponse: [], role: "viewer" });
  await comeBack();
  await expect(page.getByText("ยังไม่มีแปลงที่เข้าถึงได้")).toBeVisible();
  await expect(page.getByRole("link", { name: "วาดแปลงแรก" })).toHaveCount(0);
});

test("coming back to the first-field page after the session ended asks to sign in", async ({ page }) => {
  await mockWorkspace(page, { farmResponse: [], role: "organization_owner" });
  await page.goto("/farms");
  await expect(page.getByRole("link", { name: "วาดแปลงแรก", exact: true })).toBeVisible();
  await page.route("http://localhost:8000/api/v1/**", (route) =>
    json(route, { error: { code: "authentication_required", message: "Authentication required" } }, 401));
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); });
  await expect(page.getByRole("alert").filter({ hasText: "เซสชันหมดอายุ" })).toBeVisible();
  await expect(page.getByRole("link", { name: "วาดแปลงแรก" })).toHaveCount(0);
});

test("unknown and disabled memberships fail closed", async ({ page }) => {
  await mockWorkspace(page, { role: "future_admin", farmResponse: [] });
  await page.goto("/farms");
  await expect(page.getByText("ยังไม่มีแปลงที่เข้าถึงได้")).toBeVisible();
  await expect(page.getByRole("link", { name: /เพิ่มแปลง/ })).toHaveCount(0);

  await page.unrouteAll({ behavior: "wait" });
  await mockWorkspace(page, { role: "organization_owner", memberStatus: "disabled", farmResponse: [] });
  await page.reload();
  await expect(page.getByText("ยังไม่มีแปลงที่เข้าถึงได้")).toBeVisible();
  await expect(page.getByRole("link", { name: /เพิ่มแปลง/ })).toHaveCount(0);
});

test("cached empty data never becomes a false empty state after refresh failure", async ({ page }) => {
  let farmCalls = 0;
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, organizations);
    if (path.endsWith("/members")) {
      return json(route, [{ id: "member", user_id: user.id, role: "viewer", status: "active" }]);
    }
    if (path === "/api/v1/farms") {
      farmCalls += 1;
      return farmCalls === 1
        ? json(route, [])
        : json(route, { error: { code: "unavailable", message: "raw detail" } }, 503);
    }
    return json(route, {}, 404);
  });
  await page.goto("/farms");
  await expect(page.getByText("ยังไม่มีแปลงที่เข้าถึงได้")).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("alert").filter({ hasText: "ยังยืนยันไม่ได้ว่ารายการแปลงว่างอยู่" })).toBeVisible();
  await expect(page.getByText("แปลงที่เข้าถึงได้ 0 แห่ง")).toHaveCount(0);
  await expect(page.getByText("ยังไม่มีแปลงที่เข้าถึงได้")).toHaveCount(0);
  await expect(page.getByText("raw detail")).toHaveCount(0);
  expect(farmCalls).toBe(2);
});

test("terminal auth error takes precedence over earlier permission noise", async ({ page }) => {
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, organizations);
    if (path === `/api/v1/organizations/${organizations[0].id}/members`) {
      return json(route, { error: { code: "unavailable", message: "Permission unavailable" } }, 503);
    }
    if (path === `/api/v1/organizations/${organizations[1].id}/members`) {
      return json(route, { error: { code: "authentication_required", message: "Authentication required" } }, 401);
    }
    if (path === "/api/v1/auth/csrf") return json(route, { csrf_token: "csrf-mixed-fixture" });
    if (path === "/api/v1/auth/refresh") {
      return json(route, { error: { code: "invalid_refresh_token", message: "Invalid refresh" } }, 401);
    }
    // No area to open, so the page stays here and has to choose which problem to tell.
    if (path === "/api/v1/farms") return json(route, []);
    return json(route, {}, 404);
  });
  await page.goto("/farms");

  await expect(page.getByRole("alert").filter({ hasText: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
  await expect(page.getByText(/ยังไม่มีแปลง|ยังตรวจสอบสิทธิ์การสร้างแปลงไม่ได้/)).toHaveCount(0);
});

test("429 is not retried automatically and explicit retry can recover", async ({ page }) => {
  let farmCalls = 0;
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, organizations);
    if (path.endsWith("/members")) {
      return json(route, [{ id: "member", user_id: user.id, role: "viewer", status: "active" }]);
    }
    if (path === "/api/v1/farms") {
      farmCalls += 1;
      if (farmCalls === 1) {
        return json(route, { error: { code: "rate_limited", message: "raw detail" } }, 429);
      }
      return json(route, farms);
    }
    return json(route, {}, 404);
  });
  await page.goto("/farms");

  await expect(page.getByRole("alert").filter({ hasText: "มีคำขอมากเกินไป กรุณาลองใหม่ภายหลัง" })).toBeVisible();
  expect(farmCalls).toBe(1);
  await expect(page.getByText("raw detail")).toHaveCount(0);
  await page.getByRole("button", { name: "ลองโหลดอีกครั้ง" }).click();
  await expect(page).toHaveURL(new RegExp(`/farms/${farms[0].id}$`));
});

for (const scenario of [
  { name: "403", status: 403, title: "บัญชีนี้ไม่มีสิทธิ์เปิดรายการแปลง" },
  { name: "404", status: 404, title: "ไม่พบรายการที่มองเห็นได้" },
  { name: "422", status: 422, title: "ไม่พบรายการที่มองเห็นได้" },
  { name: "5xx", status: 503, title: "โหลดรายการแปลงไม่สำเร็จ" }
]) {
  test(`${scenario.name} farm failures are typed and never retried automatically`, async ({ page }) => {
    const counts = await mockWorkspace(page, {
      farmResponse: { error: { code: "fixture_error", message: "raw detail" } },
      farmStatus: scenario.status
    });
    await page.goto("/farms");

    await expect(page.getByRole("alert").filter({ hasText: scenario.title })).toBeVisible();
    await expect(page.getByText("raw detail")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "วาดแปลงแรก แล้วจะรู้ว่าต้องไปดูไหม" })).toHaveCount(0);
    expect(counts.get("/api/v1/farms")).toBe(1);
  });
}

test("network failure is explicit and never retried automatically", async ({ page }) => {
  let farmCalls = 0;
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/organizations") return json(route, organizations);
    if (path.endsWith("/members")) {
      return json(route, [{ id: "member", user_id: user.id, role: "viewer", status: "active" }]);
    }
    if (path === "/api/v1/farms") {
      farmCalls += 1;
      return route.abort("connectionfailed");
    }
    return json(route, {}, 404);
  });
  await page.goto("/farms");

  await expect(page.getByRole("alert").filter({ hasText: "โหลดรายการแปลงไม่สำเร็จ" })).toBeVisible();
  expect(farmCalls).toBe(1);
});

test("tenant query purge covers every existing authenticated query root", async () => {
  const source = await readFile("apps/web/lib/tenantQueries.ts", "utf8");
  for (const root of [
    "current-user",
    "farms",
    "farm",
    "fields",
    "field",
    "observations",
    "observation-analysis",
    "farm-inspection-overview",
    "field-change",
    "organizations",
    "organization-members",
    "satellite-latest"
  ]) {
    expect(source).toContain(`"${root}"`);
  }
});

test("principal A content is suppressed at terminal auth and never reappears for principal B", async ({ page }) => {
  let phase: "a" | "terminal" | "b" = "a";
  const paths: string[] = [];
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    paths.push(`${request.method()} ${path}`);

    if (path === "/api/v1/auth/csrf") return json(route, { csrf_token: "csrf-transition-fixture" });
    if (path === "/api/v1/auth/refresh") {
      return json(route, { error: { code: "invalid_refresh_token", message: "Invalid refresh" } }, 401);
    }
    if (path === "/api/v1/auth/login") return route.fulfill({ status: 204, body: "" });
    if (path === "/api/v1/auth/me") {
      if (phase === "terminal") {
        return json(route, { error: { code: "authentication_required", message: "Authentication required" } }, 401);
      }
      return json(route, phase === "a" ? user : userB);
    }
    if (path === "/api/v1/organizations") {
      return json(route, phase === "a" ? [organizations[0]] : [{ ...organizations[0], id: farmB.organization_id, name: "องค์กรบี" }]);
    }
    if (path.endsWith("/members")) {
      const activeUser = phase === "a" ? user : userB;
      return json(route, [{ id: "member", user_id: activeUser.id, role: "viewer", status: "active" }]);
    }
    if (path === "/api/v1/farms") return json(route, phase === "a" ? [farms[0]] : [farmB]);
    if (path === `/api/v1/farms/${phase === "a" ? farms[0].id : farmB.id}`) return json(route, phase === "a" ? farms[0] : farmB);
    if (/\/(fields|inspection-overview)$/.test(path)) return json(route, []);
    return json(route, {}, 404);
  });

  await page.goto("/farms");
  await expect(page.getByText(farms[0].name).first()).toBeVisible();

  phase = "terminal";
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("alert").filter({ hasText: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
  await expect(page.getByText(farms[0].name)).toHaveCount(0);

  await page.getByRole("link", { name: "ไปหน้าเข้าสู่ระบบ" }).click();
  phase = "b";
  // A returning user lands on the sign-in form, not on sign-up.
  await expect(page.getByRole("heading", { name: "เข้าสู่ระบบ" })).toBeVisible();
  await page.getByLabel("อีเมล").fill(userB.email);
  await page.getByLabel("รหัสผ่าน").fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).last().click();

  await expect(page.getByText(farmB.name).first()).toBeVisible();
  await expect(page.getByText(farms[0].name)).toHaveCount(0);
  expect(paths.filter((path) => path === "POST /api/v1/auth/login")).toHaveLength(1);
});

test("terminal authentication failure hides tenant content and offers login", async ({ page }) => {
  const paths: string[] = [];
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    paths.push(path);
    if (path === "/api/v1/auth/me") {
      return json(route, { error: { code: "authentication_required", message: "Authentication required" } }, 401);
    }
    if (path === "/api/v1/auth/csrf") return json(route, { csrf_token: "csrf-auth-fixture" });
    if (path === "/api/v1/auth/refresh") {
      return json(route, { error: { code: "invalid_refresh_token", message: "Invalid refresh" } }, 401);
    }
    return json(route, { error: { code: "unexpected", message: "Unexpected request" } }, 500);
  });
  await page.goto("/farms");

  await expect(page.getByRole("alert").filter({ hasText: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
  await expect(page.getByRole("link", { name: "ไปหน้าเข้าสู่ระบบ" })).toHaveAttribute("href", "/login?mode=login");
  await expect(page.getByText(/สวนลำไยแม่ริม|สหกรณ์แม่ริม/)).toHaveCount(0);
  expect(paths).toEqual(["/api/v1/auth/me", "/api/v1/auth/csrf", "/api/v1/auth/refresh"]);
});

function overviewItem(fieldId: string, status: string, acquiredAt: string | null) {
  return {
    field_id: fieldId,
    status,
    needs_inspection: status === "NEEDS_INSPECTION",
    latest_observation_id: acquiredAt ? `obs-${fieldId}` : null,
    latest_acquired_at: acquiredAt,
    latest_ndvi_mean: null,
    previous_observation_id: null,
    previous_acquired_at: null,
    previous_ndvi_mean: null,
    ndvi_delta: null,
    direction: null,
    changed_area_rai: null,
    common_support_ratio: null,
    level_guidance: null,
    change_guidance: null
  };
}
