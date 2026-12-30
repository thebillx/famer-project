import { expect, test, type Page, type Route } from "@playwright/test";

/** Rename and delete an area or a field in the box over the main page: who sees it, every state, and the requests sent. */

const user = { id: "00000000-0000-0000-0000-000000000001", email: "owner@example.test", display_name: "ผู้ดูแลแปลง" };
const organization = { id: "00000000-0000-0000-0000-000000000010", name: "สหกรณ์ตัวอย่าง", slug: "sample", status: "active" };
const farm = {
  id: "00000000-0000-0000-0000-000000000020",
  organization_id: organization.id,
  name: "สวนลำไยแม่ริม",
  province: "เชียงใหม่",
  status: "active",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-20T05:00:00Z"
};
const field = {
  id: "00000000-0000-0000-0000-000000000031",
  farm_id: farm.id,
  organization_id: organization.id,
  name: "แปลงเหนือ",
  geometry: { type: "Polygon", coordinates: [[[98.98, 18.79], [98.99, 18.79], [98.99, 18.8], [98.98, 18.8], [98.98, 18.79]]] },
  area_sqm: "5440",
  area_rai: "3.40",
  status: "active",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z"
};

type Role = "organization_owner" | "viewer";
type Sent = { method: string; path: string; body: unknown };

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

const areaBox = (page: Page) => page.getByRole("dialog", { name: "แก้ไขพื้นที่" });
const fieldBox = (page: Page) => page.getByRole("dialog", { name: "แก้ไขแปลง" });

async function mockApi(page: Page, options: { role?: Role; missing?: boolean; failWrites?: boolean } = {}) {
  const sent: Sent[] = [];
  const state = { farm: { ...farm }, field: { ...field }, farmDeleted: false, fieldDeleted: false };
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== "GET") sent.push({ method, path, body: request.postData() ? JSON.parse(request.postData()!) : null });
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/auth/csrf") return json(route, { csrf_token: "record-settings-csrf" });
    if (path === "/api/v1/organizations") return json(route, [organization]);
    if (path === `/api/v1/organizations/${organization.id}/members`) {
      return json(route, [{ id: "member-1", user_id: user.id, role: options.role ?? "organization_owner", status: "active" }]);
    }
    const notFound = () => json(route, { error: { code: "not_found", message: "Resource not found" } }, 404);
    const failed = () => json(route, { error: { code: "internal_error", message: "boom" } }, 500);
    if (path === "/api/v1/farms") return json(route, state.farmDeleted ? [] : [state.farm]);
    if (path === `/api/v1/farms/${farm.id}`) {
      if (options.missing || state.farmDeleted) return notFound();
      if (method === "PATCH") {
        if (options.failWrites) return failed();
        state.farm = { ...state.farm, ...JSON.parse(request.postData()!) };
        return json(route, state.farm);
      }
      if (method === "DELETE") {
        if (options.failWrites) return failed();
        state.farmDeleted = true;
        return route.fulfill({ status: 204 });
      }
      return json(route, state.farm);
    }
    if (path === `/api/v1/farms/${farm.id}/inspection-overview`) return json(route, []);
    if (path === `/api/v1/farms/${farm.id}/fields`) return json(route, state.fieldDeleted ? [] : [state.field]);
    if (path === `/api/v1/fields/${field.id}`) {
      if (options.missing || state.fieldDeleted) return notFound();
      if (method === "PATCH") {
        if (options.failWrites) return failed();
        state.field = { ...state.field, ...JSON.parse(request.postData()!) };
        return json(route, state.field);
      }
      if (method === "DELETE") {
        if (options.failWrites) return failed();
        state.fieldDeleted = true;
        return route.fulfill({ status: 204 });
      }
      return json(route, state.field);
    }
    if (path === `/api/v1/fields/${field.id}/observations`) return json(route, []);
    return notFound();
  });
  return { sent, state };
}

test("the area menu opens the edit box, and closing it returns to the same button", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/farms/${farm.id}`);
  await page.getByText("ตัวเลือกพื้นที่").click();
  const open = page.getByRole("button", { name: "แก้ไขพื้นที่นี้" });
  for (const close of [() => page.keyboard.press("Escape"), () => areaBox(page).getByRole("button", { name: "ปิด" }).click()]) {
    await open.click();
    await expect(areaBox(page).getByLabel("ชื่อพื้นที่")).toHaveValue(farm.name);
    await close();
    await expect(areaBox(page)).toHaveCount(0);
    await expect(open).toBeFocused();
  }
});

test("a viewer sees no edit buttons and a view-only box", async ({ page }) => {
  await mockApi(page, { role: "viewer" });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toBeVisible();
  await page.getByText("ตัวเลือกพื้นที่").click();
  await expect(page.getByRole("button", { name: /แก้ไข/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /เพิ่มแปลง/ })).toHaveCount(0);
  for (const [path, box] of [[`/farms/${farm.id}/settings`, areaBox(page)], [`/fields/${field.id}/settings`, fieldBox(page)]] as const) {
    await page.goto(path);
    await expect(box.getByRole("heading", { name: "บัญชีนี้ดูได้อย่างเดียว" })).toBeVisible();
    await expect(box.getByRole("button", { name: /บันทึก|ลบ/ })).toHaveCount(0);
  }
});

test("rename a farm sends only the changed values and says saved", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/farms/${farm.id}/settings`);
  const name = page.getByRole("textbox", { name: "ชื่อพื้นที่" });
  await expect(name).toHaveValue(farm.name);
  const save = page.getByRole("button", { name: "บันทึก", exact: true });
  await expect(save).toBeDisabled();
  await name.fill("  สวนลำไยแม่ริมเหนือ  ");
  await page.getByRole("textbox", { name: "จังหวัด" }).fill("");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "บันทึกแล้ว" })).toBeVisible();
  expect(api.sent).toEqual([{ method: "PATCH", path: `/api/v1/farms/${farm.id}`, body: { name: "สวนลำไยแม่ริมเหนือ", province: null } }]);
  await expect(save).toBeDisabled();
  // The form is not torn down by the refresh after saving: focus stays on the same button.
  await expect(save).toBeFocused();
  await expect(page.getByText("กำลังเปิดข้อมูลพื้นที่…")).toHaveCount(0);
});

test("an empty farm name cannot be saved", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/farms/${farm.id}/settings`);
  await page.getByRole("textbox", { name: "ชื่อพื้นที่" }).fill("   ");
  await expect(page.getByText("กรุณาตั้งชื่อพื้นที่")).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึก", exact: true })).toBeDisabled();
  expect(api.sent).toEqual([]);
});

test("deleting the last area asks once more, then lands on the empty entry page", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/farms/${farm.id}/settings`);
  await page.getByRole("button", { name: "ลบพื้นที่นี้" }).click();
  await page.getByRole("button", { name: "ไม่ลบ" }).click();
  expect(api.sent).toEqual([]);
  await page.getByRole("button", { name: "ลบพื้นที่นี้" }).click();
  await page.getByRole("button", { name: "ยืนยันลบพื้นที่" }).click();
  await expect(page).toHaveURL(/\/farms$/);
  await expect(page.getByRole("heading", { name: "วาดแปลงแรก แล้วจะรู้ว่าต้องไปดูไหม" })).toBeVisible();
  await expect(page.getByText(farm.name)).toHaveCount(0);
  expect(api.sent).toEqual([{ method: "DELETE", path: `/api/v1/farms/${farm.id}`, body: null }]);
});

test("failed save and failed delete say so and keep the form", async ({ page }) => {
  await mockApi(page, { failWrites: true });
  await page.goto(`/farms/${farm.id}/settings`);
  await page.getByRole("textbox", { name: "ชื่อพื้นที่" }).fill("ชื่อใหม่");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "บันทึกไม่สำเร็จ ลองอีกครั้ง" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "ชื่อพื้นที่" })).toHaveValue("ชื่อใหม่");
  await page.getByRole("button", { name: "ลบพื้นที่นี้" }).click();
  await page.getByRole("button", { name: "ยืนยันลบพื้นที่" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "ลบไม่สำเร็จ ลองอีกครั้ง" })).toBeVisible();
  await expect(areaBox(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/farms/${farm.id}`));
});

test("a missing farm says not found", async ({ page }) => {
  await mockApi(page, { missing: true });
  await page.goto(`/farms/${farm.id}/settings`);
  await expect(page.getByRole("alert").filter({ hasText: "ไม่พบแปลงหรือคุณไม่มีสิทธิ์เข้าถึง" })).toBeVisible();
});

test("a rename asked for offline is saved when the connection returns, and the box shows it", async ({ page, context }) => {
  const api = await mockApi(page);
  await page.goto(`/farms/${farm.id}`);
  await page.getByRole("button", { name: `แก้ไข ${field.name}` }).click();
  await expect(fieldBox(page).getByLabel("จังหวัด")).toHaveCount(0);
  await context.setOffline(true);
  await fieldBox(page).getByLabel("ชื่อแปลง").fill("แปลงเหนือริมคลอง");
  await fieldBox(page).getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(fieldBox(page).getByRole("status")).toContainText("ไม่มีอินเทอร์เน็ต");
  await context.setOffline(false);
  await expect(page.locator("aside h2")).toHaveText("แปลงเหนือริมคลอง");
  await expect(fieldBox(page).getByLabel("ชื่อแปลง")).toHaveValue("แปลงเหนือริมคลอง");
  // Nothing left to save: pressing again cannot bring the old name back.
  await expect(fieldBox(page).getByRole("button", { name: "บันทึก", exact: true })).toHaveAttribute("aria-disabled", "true");
});

test("editing a field sends only the name; deleting it stays on the area", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/farms/${farm.id}`);
  await page.getByRole("button", { name: `แก้ไข ${field.name}` }).click();
  await expect(fieldBox(page).getByLabel("จังหวัด")).toHaveCount(0);
  await fieldBox(page).getByLabel("ชื่อแปลง").fill("แปลงเหนือริมคลอง");
  await fieldBox(page).getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "บันทึกแล้ว" })).toBeVisible();
  // The page behind already shows the new name.
  await expect(page.locator("aside h2")).toHaveText("แปลงเหนือริมคลอง");
  await fieldBox(page).getByRole("button", { name: "ลบแปลงนี้" }).click();
  await fieldBox(page).getByRole("button", { name: "ยืนยันลบแปลง" }).click();
  await expect(fieldBox(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/farms/${farm.id}$`));
  await expect(page.getByText("ยังไม่มีแปลงในพื้นที่นี้")).toBeVisible();
  expect(api.sent).toEqual([
    { method: "PATCH", path: `/api/v1/fields/${field.id}`, body: { name: "แปลงเหนือริมคลอง" } },
    { method: "DELETE", path: `/api/v1/fields/${field.id}`, body: null }
  ]);
});

test("on a phone the save button stays above the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 714 });
  await mockApi(page);
  await page.goto(`/farms/${farm.id}`);
  await page.locator('button[aria-controls="field-list"]').click();
  await page.getByText("ตัวเลือกพื้นที่").click();
  await page.getByRole("button", { name: "แก้ไขพื้นที่นี้" }).click();
  const save = await areaBox(page).getByRole("button", { name: "บันทึก" }).boundingBox();
  // An iPhone 17 leaves 377px above its keyboard, and Safari ignores taps in the lowest strip of that.
  expect(save!.y + save!.height).toBeLessThan(350);
});
