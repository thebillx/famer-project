import { expect, test, type Page, type Route } from "@playwright/test";

/** Rename and delete a farm or a field: the edit links, every screen state, and the requests sent. */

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

test("farm card links to edit only for accounts that can manage", async ({ page }) => {
  await mockApi(page);
  await page.goto("/farms");
  await expect(page.getByRole("link", { name: `แก้ไขพื้นที่ ${farm.name}` })).toHaveAttribute("href", `/farms/${farm.id}/settings`);
});

test("viewer sees no farm edit link and a view-only settings page", async ({ page }) => {
  await mockApi(page, { role: "viewer" });
  await page.goto("/farms");
  await expect(page.getByText(farm.name).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /แก้ไขพื้นที่/ })).toHaveCount(0);
  await page.goto(`/farms/${farm.id}/settings`);
  await expect(page.getByRole("heading", { name: "บัญชีนี้ดูได้อย่างเดียว" })).toBeVisible();
  await expect(page.getByRole("button", { name: /บันทึก|ลบ/ })).toHaveCount(0);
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

test("deleting a farm asks once more, then returns to the farm list without it", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/farms/${farm.id}/settings`);
  await page.getByRole("button", { name: "ลบพื้นที่นี้" }).click();
  await page.getByRole("button", { name: "ไม่ลบ" }).click();
  expect(api.sent).toEqual([]);
  await page.getByRole("button", { name: "ลบพื้นที่นี้" }).click();
  await page.getByRole("button", { name: "ยืนยันลบพื้นที่" }).click();
  await expect(page).toHaveURL(/\/farms$/);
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
  await expect(page).toHaveURL(new RegExp(`/farms/${farm.id}/settings$`));
});

test("a missing farm says not found", async ({ page }) => {
  await mockApi(page, { missing: true });
  await page.goto(`/farms/${farm.id}/settings`);
  await expect(page.getByRole("alert").filter({ hasText: "ไม่พบพื้นที่นี้" })).toBeVisible();
});

test("field page links to edit; renaming sends only the name; deleting returns to the farm", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/fields/${field.id}`);
  // The name already starts with แปลง, so the label is not doubled ("แก้ไขแปลง แปลงเหนือ").
  await page.getByRole("link", { name: "แก้ไขแปลงเหนือ", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/fields/${field.id}/settings$`));
  await expect(page.getByRole("textbox", { name: "จังหวัด" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "ชื่อแปลง" }).fill("แปลงเหนือริมคลอง");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "บันทึกแล้ว" })).toBeVisible();
  await page.getByRole("button", { name: "ลบแปลงนี้" }).click();
  await page.getByRole("button", { name: "ยืนยันลบแปลง" }).click();
  await expect(page).toHaveURL(new RegExp(`/farms/${farm.id}$`));
  expect(api.sent).toEqual([
    { method: "PATCH", path: `/api/v1/fields/${field.id}`, body: { name: "แปลงเหนือริมคลอง" } },
    { method: "DELETE", path: `/api/v1/fields/${field.id}`, body: null }
  ]);
});

test("viewer sees no field edit link", async ({ page }) => {
  await mockApi(page, { role: "viewer" });
  await page.goto(`/fields/${field.id}`);
  // The signed-in header only renders once the field page has loaded fully.
  await expect(page.getByRole("status", { name: `บัญชีที่กำลังใช้งาน ${user.display_name}` })).toBeVisible();
  await expect(page.getByRole("link", { name: "เปลี่ยนบัญชี" })).toBeVisible();
  await expect(page.getByRole("link", { name: /แก้ไข/ })).toHaveCount(0);
});
