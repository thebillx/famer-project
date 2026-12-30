import { expect, test, type Page, type Route } from "@playwright/test";
import { fieldRai, insidePolygon, interiorPoint, lowestPoint, wholeFieldExtent, zonePlacement } from "../../apps/web/lib/fieldAttention";
import { matchesMaeHiaWindow } from "../../apps/web/lib/archivedPhoto";
import archive from "../../apps/web/public/product/mae-hia/manifest.json";
import type { GeoJsonMultiPolygon, GeoJsonPolygon } from "../../apps/web/lib/types";

const user = {
  id: "00000000-0000-0000-0000-000000000001",
  email: "owner@example.test",
  display_name: "สมชาย"
} as const;

const organization = {
  id: "00000000-0000-0000-0000-000000000010",
  name: "องค์กรทดสอบ",
  slug: "test-org",
  status: "active"
} as const;

const farm = {
  id: "00000000-0000-0000-0000-000000000020",
  organization_id: organization.id,
  name: "สวนเหนือ",
  province: "เชียงใหม่",
  status: "active",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z"
} as const;

const fields = [
  {
    id: "00000000-0000-0000-0000-000000000031",
    farm_id: farm.id,
    organization_id: organization.id,
    name: "A01",
    geometry: {
      type: "Polygon",
      coordinates: [[[98.98, 18.79], [98.985, 18.79], [98.986, 18.794], [98.98, 18.79]]]
    },
    area_sqm: "1900",
    area_rai: "1.19",
    status: "active",
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-01T00:00:00Z"
  },
  {
    id: "00000000-0000-0000-0000-000000000032",
    farm_id: farm.id,
    organization_id: organization.id,
    name: "A02",
    geometry: {
      type: "Polygon",
      coordinates: [[[98.99, 18.79], [98.998, 18.79], [99.0, 18.797], [98.992, 18.799], [98.99, 18.79]]]
    },
    area_sqm: "5440",
    area_rai: "3.40",
    status: "active",
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-01T00:00:00Z"
  }
] as const;

const latest = {
  field_id: fields[1].id,
  status: "available",
  acquisition: {
    provider: "cdse_stac",
    collection: "sentinel-2-l2a",
    item_id: "S2_TEST_CURRENT",
    acquired_at: "2026-08-22T03:00:00Z",
    cloud_cover_percent: 6
  },
  searched_at: "2026-08-22T05:00:00Z",
  message_th: "พบข้อมูลประกอบภาพล่าสุด"
} as const;


function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function captureVisual(page: Page, name: string) {
  const directory = process.env.MAP_VISUAL_ARTIFACT_DIR;
  if (!directory) return;
  await page.waitForTimeout(3_000);
  await page.screenshot({ path: `${directory}/${name}.png`, fullPage: true });
}

async function mockWorkspace(
  page: Page,
  options: {
    fieldsResponse?: unknown;
    latestResponse?: unknown;
    latestTerminal?: boolean;
    inspectionResponse?: unknown;
    inspectionTerminal?: boolean;
    inspectionError?: boolean;
    membershipTerminal?: boolean;
    role?: string;
    styleDelayMs?: number;
    styleError?: boolean;
  } = {}
) {
  if (!process.env.MAP_VISUAL_REAL_TILES || options.styleDelayMs || options.styleError) {
    await page.route("https://tiles.openfreemap.org/**", async (route) => {
      if (options.styleDelayMs) await new Promise((resolve) => setTimeout(resolve, options.styleDelayMs));
      if (options.styleError) return json(route, { error: "style unavailable" }, 503);
      return json(route, { version: 8, sources: {}, layers: [] });
    });
  }
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return json(route, user);
    if (path === "/api/v1/farms") return json(route, [farm]);
    if (path === `/api/v1/farms/${farm.id}`) return json(route, farm);
    if (path === `/api/v1/farms/${farm.id}/fields`) return json(route, options.fieldsResponse ?? fields);
    if (path === `/api/v1/farms/${farm.id}/inspection-overview`) {
      if (options.inspectionTerminal) {
        return json(route, { error: { code: "invalid_refresh_token", message: "expired" } }, 401);
      }
      if (options.inspectionError) {
        return json(route, { error: { code: "inspection_unavailable", message: "temporary" } }, 503);
      }
      return json(route, options.inspectionResponse ?? fields.map((field) => ({
        field_id: field.id,
        status: "NO_ANALYSIS",
        needs_inspection: false,
        latest_observation_id: null,
        latest_acquired_at: null,
        latest_ndvi_mean: null,
        previous_observation_id: null,
        previous_acquired_at: null,
        previous_ndvi_mean: null,
        ndvi_delta: null,
        direction: null,
        changed_area_rai: null,
        common_support_ratio: null
      })));
    }
    if (path === `/api/v1/organizations/${organization.id}/members`) {
      if (options.membershipTerminal) {
        return json(route, { error: { code: "invalid_refresh_token", message: "expired" } }, 401);
      }
      return json(route, [{ id: "member-1", user_id: user.id, role: options.role ?? "organization_owner", status: "active" }]);
    }
    if (path.endsWith("/satellite/latest")) {
      if (options.latestTerminal) {
        return json(route, { error: { code: "invalid_refresh_token", message: "expired" } }, 401);
      }
      const fieldId = path.split("/")[4];
      return json(route, options.latestResponse ?? { ...latest, field_id: fieldId });
    }
    return json(route, { error: { code: "not_found", message: "not found" } }, 404);
  });
}


/** The field panel folds numbers and imagery behind one disclosure; open it before reading them. */
async function openFieldDetails(page: Page) {
  const details = page.getByLabel("รายละเอียดแปลงที่เลือก").locator("details[data-more-details]");
  if (!(await details.evaluate((element: HTMLDetailsElement) => element.open))) {
    await details.locator("> summary").click();
  }
  await expect(details).toHaveJSProperty("open", true);
}

const fieldRow = (page: Page, name: string) =>
  page.getByLabel("แปลงที่บันทึกไว้").getByRole("button", { name: new RegExp(`^${name}`) });

/** Pick a field from the list, unfolding it first where a narrow screen keeps it behind one line. */
async function pick(page: Page, name: string) {
  await expect(page.locator("#field-list li").filter({ hasText: name })).toHaveCount(1);
  const toggle = page.locator('button[aria-controls="field-list"]');
  if (await toggle.isVisible() && await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await fieldRow(page, name).click();
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก").getByRole("heading", { level: 2 })).toHaveText(name);
}

/** Eight fields: the shortest list that earns a search box. */
const manyFields = Array.from({ length: 8 }, (_, index) => ({
  ...fields[index === 1 ? 1 : 0], id: `00000000-0000-0000-0000-0000000000a${index}`, name: `A0${index + 1}`
}));

async function mockWorkspaceWithMapCredits(page: Page) {
  await mockWorkspace(page);
  await page.route("https://tiles.openfreemap.org/**", (route) => json(route, {
    version: 8,
    sources: {
      basemap: {
        type: "geojson",
        attribution: "Fixture map contributors",
        data: { type: "FeatureCollection", features: [] }
      }
    },
    layers: [{ id: "basemap", type: "fill", source: "basemap" }]
  }));
}

/** The short credit is readable without a tap: inside the screen and with no panel over it. */
async function expectShortCreditVisible(page: Page) {
  const credit = page.getByText("© OpenStreetMap contributors", { exact: false }).first();
  await expect(credit).toBeInViewport({ ratio: 1 });
  const corner = await credit.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { left: box.left, bottom: window.innerHeight - box.bottom };
  });
  expect(corner.left).toBeLessThanOrEqual(12);
  expect(corner.bottom).toBeLessThanOrEqual(12);
  expect(await credit.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const panels = [...document.querySelectorAll("aside")].map((panel) => panel.getBoundingClientRect()).filter((panel) => panel.width);
    return panels.some((panel) => box.left < panel.right && box.right > panel.left && box.top < panel.bottom && box.bottom > panel.top);
  })).toBe(false);
}

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 560 }, { width: 900, height: 800 }]) {
  test(`the map credit stays in the bottom-left corner of the screen at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await mockWorkspace(page);
    await page.goto(`/farms/${farm.id}`);
    await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-layers-ready", "true");
    await expectShortCreditVisible(page);
    await pick(page, "A02");
    await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toBeVisible();
    await expectShortCreditVisible(page);
  });
}

test("field selection synchronizes list, map, panel and keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page);
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByRole("heading", { level: 1, name: farm.name })).toBeVisible();
  // The map page's top strip holds only the logo; signing out sits at the end of the list.
  await expect(page.getByRole("banner")).toHaveText("");
  await expect(page.getByRole("banner").getByRole("link", { name: "AgriScope พื้นที่ทำงานแผนที่" })).toBeVisible();
  await expect(page.getByRole("banner")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByRole("button", { name: "ออกจากระบบ" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "ใช้พื้นทึบ" })).toHaveCount(0);
  // Two fields need no search box.
  await expect(page.getByPlaceholder("ค้นหาแปลง...")).toHaveCount(0);
  for (const label of ["สลับชื่อแปลงบนแผนที่", "ปรับมุมมองให้เห็นแปลงทั้งหมด", "ขยายแผนที่", "ย่อแผนที่"]) {
    const control = page.getByRole("button", { name: label });
    await expect(control).toBeVisible();
    await expect(control).toHaveJSProperty("type", "button");
    await expect.poll(async () => control.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(36);
    await expect.poll(async () => control.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(36);
  }
  await captureVisual(page, "workspace-overview");
  await page.getByRole("button", { name: "สลับชื่อแปลงบนแผนที่" }).press("Enter");
  await expect(page.getByRole("button", { name: "แสดงชื่อแปลงบนแผนที่" })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "แสดงชื่อแปลงบนแผนที่" }).press("Enter");

  const map = page.getByLabel("Field map");
  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  // One field is open before any tap, and the address follows the one picked.
  await expect(fieldRow(page, "A01")).toHaveAttribute("aria-pressed", "true");
  await pick(page, "A02");
  await expect(page).toHaveURL(new RegExp(`\\?field=${fields[1].id}$`));
  await expect(fieldRow(page, "A02")).toHaveAttribute("aria-pressed", "true");
  await expect(fieldRow(page, "A01")).toHaveAttribute("aria-pressed", "false");
  await expect(map).toHaveAttribute("data-selected-field-id", fields[1].id);
  await expect(map).toHaveAttribute("data-map-fit-mode", "selected");
  await expect(map).toHaveAttribute("data-selected-field-priority", "false");
  await expect(map).toHaveAttribute("data-map-layers-ready", "true");
  await expect(page.getByText("กำลังโหลดแผนที่...")).toHaveCount(0);
  for (const control of [inspector.getByRole("button", { name: "ย่อเพื่อดูแผนที่" }), inspector.getByRole("button", { name: "แก้ไข A02" })]) {
    const box = await control.boundingBox();
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  }
  await captureVisual(page, "workspace-a02");

  await fieldRow(page, "A01").focus();
  await page.keyboard.press("Enter");
  await expect(map).toHaveAttribute("data-selected-field-id", fields[0].id);
  // A reload opens the same field again.
  await page.reload();
  await expect(inspector.getByRole("heading", { level: 2 })).toHaveText("A01");
});

test("a long list has a search that filters the list and the map but keeps the open answer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { fieldsResponse: manyFields, inspectionResponse: [] });
  await page.goto(`/farms/${farm.id}`);
  await pick(page, "A02");
  await page.getByPlaceholder("ค้นหาแปลง...").fill("A05");
  await expect(page.getByLabel("แปลงที่บันทึกไว้").getByRole("listitem")).toHaveCount(1);
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-visible-field-count", "1");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก").getByRole("heading", { level: 2 })).toHaveText("A02");
  await page.getByPlaceholder("ค้นหาแปลง...").fill("ไม่มีชื่อนี้");
  await expect(page.getByText("ไม่พบแปลงที่ตรงกับคำค้น")).toBeVisible();
});

test("only the exact Mae Hia window may use the archived photos", () => {
  const outline = archive.geometry.coordinates[0];
  const [a, b, c, d] = outline;
  const hole = [[98.9266, 18.7653], [98.9266, 18.7654], [98.9267, 18.7653], [98.9266, 18.7653]];
  const matches = (rings: number[][][]) => matchesMaeHiaWindow({ type: "Polygon", coordinates: rings } as GeoJsonPolygon);
  expect(matches([outline])).toBe(true);
  expect(matches([[c, d, a, b, c]])).toBe(true);
  expect(matches([[a, d, c, b, a]])).toBe(true);
  expect(matches([outline.map(([x, y]) => [x + 0.001, y])])).toBe(false);
  expect(matches([outline, hole])).toBe(false);
});

test("a field name hangs under the field's own lowest corner", () => {
  const ring = archive.geometry.coordinates[0];
  expect(lowestPoint([ring])).toEqual([98.926337, 18.764157]);
  // The starting corner does not matter, and a hole never takes the name.
  expect(lowestPoint([[...ring.slice(1), ring[1]], [[98.9, 18], [98.91, 18], [98.91, 18.01], [98.9, 18]]])).toEqual([98.926337, 18.764157]);
  expect(lowestPoint([])).toBeNull();
});

test("farm inspection overview prioritizes cached evidence across list map and inspector", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    inspectionResponse: [
      {
        field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true,
        latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
        previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
        ndvi_delta: -0.15, direction: "decreased", changed_area_rai: 0.75, common_support_ratio: 0.82
      },
      {
        field_id: fields[0].id, status: "MEASURED", needs_inspection: false,
        latest_observation_id: "20000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.64,
        previous_observation_id: "20000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.56,
        ndvi_delta: 0.08, direction: "increased", changed_area_rai: 0, common_support_ratio: 0.91
      }
    ]
  });
  await page.goto(`/farms/${farm.id}`);

  // The field to visit is first and already open: the page answers before any tap.
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก").getByRole("heading", { level: 2 })).toHaveText("A02");
  await expect(verdict.getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeVisible();
  await expect(verdict).toContainText("บางส่วนเขียวน้อยลง ประมาณ 0.8 ไร่ จากทั้งหมด 3.4 ไร่");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).not.toContainText(/โรค|สาเหตุคือ|สุขภาพดี|NDVI/);

  const list = page.getByLabel("แปลงที่บันทึกไว้");
  await expect(list.locator("li").first()).toHaveText("A02ควรไปดู");
  await expect(fieldRow(page, "A02")).toHaveAttribute("data-inspection-priority", "true");
  await expect(fieldRow(page, "A01")).toHaveText("A01ยังไม่ต้องไป");
  await expect(page.getByRole("button", { name: /ฟัง|หยุด/ })).toHaveCount(0);
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-priority-field-count", "1");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-priority", "true");

  await pick(page, "A01");
  await expect(verdict.getByRole("heading", { name: "ยังไม่ต้องไป" })).toBeVisible();
  await expect(verdict).toContainText("ภาพ 22 ส.ค. เทียบกับ 12 ส.ค. ไม่มีส่วนไหนเขียวน้อยลงชัดเจน");
  // A calm answer is one line: no pictures until asked for.
  await expect(page.getByRole("region", { name: "ภาพเทียบสองวัน" })).toHaveCount(0);
});

const LATEST_ID = "10000000-0000-0000-0000-000000000002";
const flaggedItem = (field: { id: string }, extra: Record<string, unknown> = {}) => ({
  field_id: field.id, status: "NEEDS_INSPECTION", needs_inspection: true,
  latest_observation_id: LATEST_ID, latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
  previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
  ndvi_delta: -0.15, direction: "decreased", changed_area_rai: 0.75, common_support_ratio: 0.82, visited_at: null, ...extra
});
const visitUrl = (fieldId: string) => `http://localhost:8000/api/v1/fields/${fieldId}/observations/${LATEST_ID}/visit`;

async function mockCsrf(page: Page) {
  await page.route("http://localhost:8000/api/v1/auth/csrf", (route) => json(route, { csrf_token: "visit-csrf" }));
}

test("marking a field visited moves the next one up and can be taken back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    inspectionResponse: [flaggedItem(fields[1]), flaggedItem(fields[0], { changed_area_rai: 0.3 })]
  });
  await mockCsrf(page);
  const calls: string[] = [];
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("http://localhost:8000/api/v1/fields/*/observations/*/visit", async (route) => {
    const fieldId = new URL(route.request().url()).pathname.split("/")[4];
    calls.push(`${route.request().method()} ${fieldId}`);
    if (route.request().method() === "DELETE") return route.fulfill({ status: 204 });
    await gate;
    return json(route, { field_id: fieldId, observation_id: LATEST_ID, visited_at: "2026-08-23T18:30:00Z" });
  });
  await page.goto(`/farms/${farm.id}`);
  const verdict = page.getByRole("region", { name: "สรุปแปลงนี้" });
  const list = page.getByLabel("แปลงที่บันทึกไว้");
  await expect(list.locator("li").first()).toContainText("A02");

  await verdict.getByRole("button", { name: "กดเมื่อไปดูมาแล้ว" }).click();
  await expect(verdict.getByRole("button", { name: "กำลังบันทึก…" })).toBeDisabled();
  release?.();
  // The answer just given stays open; the list moves the next field up.
  await expect(verdict.getByRole("heading", { name: "ไปดูแล้ว" })).toBeFocused();
  await expect(verdict).toContainText("ถ้าภาพรอบใหม่เขียวน้อยลงอีก จะบอกให้ไปดูใหม่");
  await expect(verdict).not.toContainText(/ยังไม่ต้องไป|ปกติ/);
  await expect(list.locator("li")).toHaveText(["A01ควรไปดู", "A02ไปดูแล้ว"]);
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-priority-field-count", "1");

  await pick(page, "A01");
  await verdict.getByRole("button", { name: "กดเมื่อไปดูมาแล้ว" }).click();
  await expect(verdict.getByRole("heading", { name: "ไปดูแล้ว" })).toBeFocused();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-priority-field-count", "0");

  await verdict.getByRole("button", { name: "ยกเลิก ยังไม่ได้ไป" }).click();
  await expect(verdict.getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeFocused();
  await expect(list.locator("li").first()).toHaveText("A01ควรไปดู");
  expect(calls).toEqual([`POST ${fields[1].id}`, `POST ${fields[0].id}`, `DELETE ${fields[0].id}`]);
});

test("the phone line sums up the area without calling an unknown field fine", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const visited = flaggedItem(fields[1], { visited_at: "2026-08-23T03:00:00Z" });
  const unknown = flaggedItem(fields[0], { status: "NOT_ASSESSABLE", needs_inspection: false, changed_area_rai: null, ndvi_delta: null, direction: null });
  const clear = { ...unknown, status: "MEASURED" };
  let overview: unknown[] = [];
  await mockWorkspace(page);
  await page.route(`http://localhost:8000/api/v1/farms/${farm.id}/inspection-overview`, (route) => json(route, overview));
  for (const [items, text, tone] of [
    [[flaggedItem(fields[1]), unknown], "ควรไปดู 1 จาก 2 แปลง", "attention"],
    [[visited, unknown], "ยังบอกไม่ได้ 1 จาก 2 แปลง", "unknown"],
    [[clear, { ...unknown, field_id: fields[1].id, status: "FIRST_OBSERVATION" }], "เพิ่งวัดได้ครั้งแรก 1 จาก 2 แปลง", "unknown"],
    [[visited, clear], "ไปดูครบแล้ว", "visited"],
    [[clear, { ...clear, field_id: fields[1].id }], "ยังไม่ต้องไป ทั้ง 2 แปลง", "clear"]
  ] as const) {
    overview = [...items];
    await page.goto(`/farms/${farm.id}`);
    const toggle = page.locator('button[aria-controls="field-list"]');
    await expect(toggle).toHaveText(text);
    await expect(toggle).toHaveAttribute("data-tone", tone);
  }
});

test("a failed visit mark says so and keeps the field flagged; a newer result is read again", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let overview = [flaggedItem(fields[1])];
  await mockWorkspace(page, { fieldsResponse: [fields[1]] });
  await mockCsrf(page);
  await page.route(`http://localhost:8000/api/v1/farms/${farm.id}/inspection-overview`, (route) => json(route, overview));
  let status = 503;
  await page.route(visitUrl(fields[1].id), (route) => json(route, {
    error: { code: status === 409 ? "visit_not_current" : "unavailable", message: "refused" }
  }, status));
  await page.goto(`/farms/${farm.id}`);
  const verdict = page.getByRole("region", { name: "สรุปแปลงนี้" });
  await verdict.getByRole("button", { name: "กดเมื่อไปดูมาแล้ว" }).click();
  await expect(verdict.getByRole("alert")).toHaveText("บันทึกไม่สำเร็จ ลองอีกครั้ง");
  await expect(verdict.getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeVisible();

  status = 409;
  overview = [flaggedItem(fields[1], { latest_observation_id: "10000000-0000-0000-0000-000000000003", changed_area_rai: 1.2 })];
  await verdict.getByRole("button", { name: "กดเมื่อไปดูมาแล้ว" }).click();
  await expect(verdict).toContainText("ประมาณ 1.2 ไร่");
  await expect(verdict.getByRole("button", { name: "กดเมื่อไปดูมาแล้ว" })).toBeEnabled();
});

test("a view-only account sees the visit state without the button", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    role: "viewer",
    inspectionResponse: [flaggedItem(fields[1]), flaggedItem(fields[0], { visited_at: "2026-08-23T03:00:00Z" })]
  });
  await page.goto(`/farms/${farm.id}`);
  const verdict = page.getByRole("region", { name: "สรุปแปลงนี้" });
  for (const [name, heading] of [["A02", "ควรไปดูแปลงนี้"], ["A01", "ไปดูแล้ว"]] as const) {
    await pick(page, name);
    await expect(verdict.getByRole("heading", { name: heading })).toBeVisible();
    await expect(verdict.getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^แก้ไข/ })).toHaveCount(0);
  }
});

const attentionOverview = [{
  field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true,
  latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
  previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
  ndvi_delta: -0.15, direction: "decreased", changed_area_rai: 0.75, common_support_ratio: 0.82
}];

test("the headline says where to look once the measured zone arrives", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { inspectionResponse: attentionOverview });
  // The zone answer is held back so the card's words change later, while the same card stays mounted.
  let releaseZone: () => void = () => undefined;
  const zoneReady = new Promise<void>((resolve) => { releaseZone = resolve; });
  await page.route("http://localhost:8000/api/v1/fields/*/change?*", async (route) => {
    await zoneReady;
    return json(route, {
      field_id: fields[1].id,
      before_observation_id: "10000000-0000-0000-0000-000000000001",
      after_observation_id: "10000000-0000-0000-0000-000000000002",
      status: "USABLE", changed_area_rai: 0.75,
      geometry: { type: "MultiPolygon", coordinates: [[[[98.997, 18.792], [98.9995, 18.792], [98.9995, 18.796], [98.997, 18.792]]]] }
    });
  });
  await page.goto(`/farms/${farm.id}`);

  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict.getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeVisible();
  await expect(verdict.getByRole("status")).toHaveText("กำลังหาว่าอยู่ตรงไหนของแปลง…");
  await expect(verdict).not.toContainText("สีส้ม");
  releaseZone();
  await expect(verdict.getByRole("heading", { name: "ไปดูด้านตะวันออกของแปลง" })).toBeVisible();
  await expect(verdict).toContainText("ส่วนสีส้มเขียวน้อยลง ประมาณ 0.8 ไร่");
  await expect(verdict.getByRole("status")).toHaveCount(0);
});

test("insufficient evidence never reads as a field to visit and duplicate names are flagged", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const sameName = fields.map((field) => ({ ...field, name: "แปลงเหนือ" }));
  await mockWorkspace(page, {
    fieldsResponse: sameName,
    inspectionResponse: [
      {
        field_id: fields[0].id, status: "NOT_ASSESSABLE", needs_inspection: false,
        latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.4,
        previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.6,
        ndvi_delta: null, direction: null, changed_area_rai: null, common_support_ratio: 0.2
      },
      {
        field_id: fields[1].id, status: "FIRST_OBSERVATION", needs_inspection: false,
        latest_observation_id: "10000000-0000-0000-0000-000000000003", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.5,
        previous_observation_id: null, previous_acquired_at: null, previous_ndvi_mean: null,
        ndvi_delta: null, direction: null, changed_area_rai: null, common_support_ratio: null
      }
    ]
  });
  await page.goto(`/farms/${farm.id}`);

  // Unassessable evidence is not "nothing to visit" (ADR-0010).
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict.getByRole("heading", { name: "ยังบอกไม่ได้" })).toBeVisible();
  await expect(verdict).not.toContainText(/ปกติ|ควรไปดู|ยังไม่ต้องไป/);
  const list = page.getByLabel("แปลงที่บันทึกไว้");
  await expect(list.locator('[data-attention="attention"]')).toHaveCount(0);
  await expect(list.locator('[data-attention="insufficient"]')).toContainText("ยังบอกไม่ได้");
  await expect(list.locator('[data-attention="awaiting"]')).toContainText("เพิ่งวัดได้ครั้งแรก");
  await expect(list.getByText("ชื่อซ้ำ")).toHaveCount(2);
  await expect(page.getByText("มีชื่อแปลงซ้ำกัน")).toBeVisible();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-priority-field-count", "0");
});

test("server status alone decides which fields to visit, in list order", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const needs = {
    latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
    previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
    ndvi_delta: -0.15, direction: "decreased", common_support_ratio: 0.82, status: "NEEDS_INSPECTION"
  };
  await mockWorkspace(page, {
    inspectionResponse: [
      // needs_inspection disagrees with status on purpose; status must win everywhere.
      { ...needs, field_id: fields[0].id, needs_inspection: false, changed_area_rai: 0.5 },
      { ...needs, field_id: fields[1].id, needs_inspection: true, changed_area_rai: 0.9 }
    ]
  });
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByLabel("แปลงที่บันทึกไว้").locator("li")).toHaveText(["A02ควรไปดู", "A01ควรไปดู"]);
  await expect(fieldRow(page, "A01")).toHaveAttribute("data-inspection-priority", "true");
  await expect(fieldRow(page, "A02")).toHaveAttribute("data-inspection-priority", "true");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-priority-field-count", "2");
});

test("farm map draws the measured change zone inside fields to visit, and only there", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const pair = {
    previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
    latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
    ndvi_delta: -0.15, direction: "decreased", common_support_ratio: 0.82
  };
  await mockWorkspace(page, {
    inspectionResponse: [
      { ...pair, field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true, changed_area_rai: 0.75 },
      { ...pair, field_id: fields[0].id, status: "MEASURED", needs_inspection: false, changed_area_rai: 0 }
    ]
  });
  const changeRequests: string[] = [];
  await page.route("http://localhost:8000/api/v1/fields/*/change?*", (route) => {
    const url = new URL(route.request().url());
    changeRequests.push(url.pathname + url.search);
    return json(route, {
      field_id: fields[1].id,
      before_observation_id: url.searchParams.get("before"),
      after_observation_id: url.searchParams.get("after"),
      algorithm_version: "ndvi-change-v1", geometry_hash: "hash",
      before_observation_ndvi_mean: 0.57, after_observation_ndvi_mean: 0.42,
      before_ndvi: 0.57, after_ndvi: 0.42, ndvi_delta: -0.15,
      changed_area_sqm: 1200, changed_area_rai: 0.75, threshold: -0.1,
      highlight_semantics: "NDVI_DECREASE_AT_OR_BELOW_THRESHOLD", status: "USABLE",
      support: { common_valid_pixel_count: 40, field_grid_pixel_count: 48, common_support_ratio: 0.83, minimum_required_ratio: 0.5, policy_version: "v1", denominator: "FIELD_GRID_PIXEL_CENTERS" },
      geometry: { type: "MultiPolygon", coordinates: [[[[98.996, 18.792], [98.998, 18.792], [98.998, 18.794], [98.996, 18.794], [98.996, 18.792]]]] }
    });
  });
  await page.goto(`/farms/${farm.id}`);

  const map = page.getByLabel("Field map");
  await expect(map).toHaveAttribute("data-change-zone-count", "1");
  await expect(map).toHaveAttribute("data-change-zone-layer", "true");
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict).toHaveAttribute("data-attention", "attention");
  await expect(verdict.getByRole("heading", { name: "ไปดูด้านตะวันออกของแปลง" })).toBeVisible();
  await expect(verdict).toContainText("ส่วนสีส้มเขียวน้อยลง ประมาณ 0.8 ไร่ จากทั้งหมด 3.4 ไร่");
  await expect(verdict).not.toContainText(/โรค|สาเหตุ/);
  // The panel says where to go, so no pin covers the open field's own patch.
  const pin = map.locator("[data-zone-pin]");
  await expect(pin).toHaveCount(0);

  await pick(page, "A01");
  await expect(verdict.getByRole("heading", { name: "ยังไม่ต้องไป" })).toBeVisible();
  await expect(pin).toHaveCount(1);
  await expect(pin).toHaveAttribute("aria-hidden", "true");
  await expect(pin).toContainText("ไปดูตรงนี้");
  await expect(pin).toContainText("ประมาณ 0.8 ไร่");
  await expect(pin).toContainText("A02");
  await page.getByRole("button", { name: "สลับชื่อแปลงบนแผนที่" }).click();
  await expect(page.locator('[data-field-names="hidden"]')).toHaveCount(1);
  await expect(pin.getByText("A02")).toBeHidden();
  await expect(pin.getByText("ไปดูตรงนี้")).toBeVisible();
  await page.getByRole("button", { name: "แสดงชื่อแปลงบนแผนที่" }).click();
  await expect(page.locator('[data-field-names="shown"]')).toHaveCount(1);
  expect(changeRequests).toEqual([
    `/api/v1/fields/${fields[1].id}/change?before=10000000-0000-0000-0000-000000000001&after=10000000-0000-0000-0000-000000000002`
  ]);
});

for (const { extent, rai } of [{ extent: "ทั้งแปลง", rai: 3.4 }, { extent: "เกือบทั้งแปลง", rai: 3.2 }]) {
test(`a change across ${rai} of 3.4 rai never points at one spot`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    inspectionResponse: [{
      field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true,
      previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
      latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
      ndvi_delta: -0.15, direction: "decreased", changed_area_rai: rai, common_support_ratio: 1
    }]
  });
  await page.route("http://localhost:8000/api/v1/fields/*/change?*", (route) => {
    const url = new URL(route.request().url());
    return json(route, {
      field_id: fields[1].id,
      before_observation_id: url.searchParams.get("before"), after_observation_id: url.searchParams.get("after"),
      algorithm_version: "ndvi-change-v1", geometry_hash: "hash",
      before_observation_ndvi_mean: 0.57, after_observation_ndvi_mean: 0.42,
      before_ndvi: 0.57, after_ndvi: 0.42, ndvi_delta: -0.15,
      changed_area_sqm: rai * 1600, changed_area_rai: rai, threshold: -0.1,
      highlight_semantics: "NDVI_DECREASE_AT_OR_BELOW_THRESHOLD", status: "USABLE",
      support: { common_valid_pixel_count: 48, field_grid_pixel_count: 48, common_support_ratio: 1, minimum_required_ratio: 0.5, policy_version: "v1", denominator: "FIELD_GRID_PIXEL_CENTERS" },
      geometry: { type: "MultiPolygon", coordinates: [fields[1].geometry.coordinates] }
    });
  });
  await page.goto(`/farms/${farm.id}`);

  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict.getByRole("heading", { name: `ไปดู${extent}`, exact: true })).toBeVisible();
  await expect(verdict).toContainText(`ส่วนสีส้มเขียวน้อยลง ${extent}`);
  for (const partial of ["บางส่วน", "กลางแปลง", "ด้าน"]) await expect(verdict).not.toContainText(partial);
  await pick(page, "A01");
  await expect(page.getByLabel("Field map").locator("[data-zone-pin]")).toContainText(`ไปดู${extent}`);
});
}

test("verdict copy states only what each non-actionable status establishes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const empty = {
    previous_observation_id: null, previous_acquired_at: null, previous_ndvi_mean: null,
    latest_observation_id: null, latest_acquired_at: null, latest_ndvi_mean: null,
    ndvi_delta: null, direction: null, changed_area_rai: null, common_support_ratio: null
  };
  await mockWorkspace(page, {
    inspectionResponse: [
      {
        ...empty, field_id: fields[1].id, status: "NOT_ASSESSABLE", needs_inspection: false,
        previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z",
        latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z"
      },
      { ...empty, field_id: fields[0].id, status: "NO_ANALYSIS", needs_inspection: false }
    ]
  });
  await page.goto(`/farms/${farm.id}`);

  await pick(page, "A02");
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict).toHaveAttribute("data-attention", "insufficient");
  await expect(verdict.getByRole("heading", { name: "ยังบอกไม่ได้" })).toBeVisible();
  for (const unsupported of ["พื้นที่", "เมฆ", "ไปดู", "ปกติ"]) await expect(verdict).not.toContainText(unsupported);

  await pick(page, "A01");
  await expect(verdict).toHaveAttribute("data-attention", "awaiting");
  await expect(verdict.getByRole("heading", { name: "ยังบอกไม่ได้" })).toBeVisible();
  await expect(verdict).toContainText("ยังไม่ได้วัดความเขียวของแปลงนี้");
  for (const unsupported of ["ภาพเดียว", "สองวัน", "ไปดู", "ปกติ"]) await expect(verdict).not.toContainText(unsupported);
});

for (const outcome of [
  { name: "a cloudy image", observation: { status: "POOR_QUALITY", cloud_percent: 82, analysis_eligible: false }, says: "ภาพ 22 ส.ค. มีเมฆมาก (82%) จึงวัดความเขียวไม่ได้ รอภาพรอบใหม่", retry: false },
  { name: "no image", observation: null, says: "ยังไม่มีภาพดาวเทียมของแปลงนี้ รอภาพรอบใหม่", retry: false },
  { name: "an image too unclear to measure", observation: {}, error: { status: 422, code: "satellite_insufficient_quality" }, says: "เห็นแปลงไม่ชัดพอจะวัด รอภาพรอบใหม่", retry: false },
  { name: "the daily limit", observation: {}, error: { status: 503, code: "provider_quota_exhausted" }, says: "ใช้โควต้าประมวลผลภาพดาวเทียมของวันนี้ครบแล้ว", retry: true },
  { name: "a search that fails", searchFails: true, observation: null, says: "ยังวัดไม่สำเร็จ ลองอีกครั้ง", retry: true }
]) {
  test(`an unmeasured field waits for the person, then explains ${outcome.name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockWorkspace(page);
    let searches = 0;
    const api = `http://localhost:8000/api/v1/fields/${fields[0].id}`;
    await page.route("http://localhost:8000/api/v1/auth/csrf", (route) => json(route, { csrf_token: "test-csrf" }));
    await page.route(`${api}/satellite/search-latest`, (route) => {
      searches += 1;
      if (outcome.searchFails) return json(route, { error: { code: "internal", message: "down" } }, 500);
      return json(route, outcome.observation ? { ...latest, field_id: fields[0].id }
        : { field_id: fields[0].id, status: "no_data", acquisition: null, searched_at: latest.searched_at, message_th: "-" });
    });
    await page.route(`${api}/observations`, (route) => json(route, outcome.observation ? [{
      observation_id: "10000000-0000-0000-0000-000000000009", field_id: fields[0].id, acquired_at: "2026-08-22T03:00:00Z",
      cloud_percent: 6, source: "Sentinel-2", status: "USABLE", imagery_available: true, geometry_hash: "a".repeat(64),
      analysis_eligible: true, analysis_ready: false, comparison_eligible: true, ...outcome.observation
    }] : []));
    await page.route(`${api}/observations/backfill`, (route) => json(route, {}));
    await page.route(`${api}/observations/*/ndvi-summary`, (route) => json(route, { error: { code: outcome.error?.code, message: "-" } }, outcome.error?.status));
    await page.goto(`/farms/${farm.id}?field=${fields[0].id}`);

    const verdict = page.getByLabel("สรุปแปลงนี้");
    const measure = verdict.getByRole("button", { name: "วัดความเขียวของแปลงนี้" });
    await expect(measure).toBeVisible();
    expect(searches).toBe(0);
    await measure.click();
    await expect(verdict.getByRole("status")).toContainText(outcome.says);
    await expect(verdict.getByRole("heading", { name: "ยังบอกไม่ได้" })).toBeVisible();
    await expect(verdict.getByRole("button")).toHaveCount(outcome.retry ? 1 : 0);
    expect(searches).toBe(1);
  });
}

test("a field measured once leads with its greenness, and says when no earlier image helps", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const once = flaggedItem(fields[0], {
    status: "FIRST_OBSERVATION", needs_inspection: false, previous_observation_id: null, previous_acquired_at: null, previous_ndvi_mean: null,
    ndvi_delta: null, direction: null, changed_area_rai: null, common_support_ratio: null,
    level_guidance: { code: "HIGH", tone: "positive", title: "พืชเขียวดี", meaning: "-", actions: ["-"], caution: "-", policy_version: "agriscope-ndvi-guidance-v1" }
  });
  await mockWorkspace(page, { inspectionResponse: [once], fieldsResponse: [fields[0]] });
  await mockCsrf(page);
  const api = `http://localhost:8000/api/v1/fields/${fields[0].id}`;
  const ranges: unknown[] = [];
  await page.route(`${api}/satellite/search-latest`, (route) => json(route, { ...latest, field_id: fields[0].id }));
  await page.route(`${api}/observations/backfill`, (route) => {
    ranges.push(route.request().postDataJSON());
    return json(route, {});
  });
  await page.route(`${api}/observations`, (route) => json(route, [{
    observation_id: "10000000-0000-0000-0000-000000000009", field_id: fields[0].id, acquired_at: "2026-08-12T03:00:00Z",
    cloud_percent: 88, source: "Sentinel-2", status: "POOR_QUALITY", imagery_available: true, geometry_hash: "a".repeat(64),
    analysis_eligible: false, analysis_ready: false, comparison_eligible: false
  }]));
  await page.goto(`/farms/${farm.id}`);

  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict.getByRole("heading", { name: "พืชเขียวดี" })).toBeVisible();
  await expect(verdict).not.toContainText(/ยังบอกไม่ได้|ปกติ|ไปดู|ยังไม่ต้องไป/);
  expect(ranges).toEqual([]);
  await verdict.getByRole("button", { name: "หาภาพก่อนหน้ามาเทียบ" }).click();
  await expect(verdict.getByRole("status")).toContainText("มีเมฆมาก (88%)");
  await expect(verdict.getByRole("button")).toHaveCount(0);
  expect(ranges).toEqual([{ start_at: "2026-07-08T03:00:00.000Z", end_at: "2026-08-22T03:00:00Z" }]);
});

test("a view-only account measures without claiming that earlier images were searched", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { role: "viewer" });
  await mockCsrf(page);
  const api = `http://localhost:8000/api/v1/fields/${fields[0].id}`;
  const observation = {
    observation_id: "10000000-0000-0000-0000-000000000009", field_id: fields[0].id, acquired_at: "2026-08-22T03:00:00Z",
    cloud_percent: 6, source: "Sentinel-2", status: "USABLE", imagery_available: true, geometry_hash: "a".repeat(64),
    analysis_eligible: true, analysis_ready: false, comparison_eligible: true
  };
  const analysis = { ...observation, algorithm_version: "agriscope-ndvi-summary-v1+agriscope-ndvi-raster-v1", bounds: [98.9, 18.7, 98.91, 18.71] };
  let historySearches = 0;
  await page.route(`${api}/satellite/search-latest`, (route) => json(route, { ...latest, field_id: fields[0].id }));
  await page.route(`${api}/observations/backfill`, (route) => { historySearches += 1; return json(route, {}, 403); });
  await page.route(`${api}/observations`, (route) => json(route, [observation]));
  await page.route(`${api}/observations/*/ndvi-*`, (route) => json(route, analysis));
  await page.route(`${api}/observations/*/ndvi-raster/image`, (route) => route.fulfill({ contentType: "image/png", body: "png" }));
  await page.goto(`/farms/${farm.id}?field=${fields[0].id}`);

  const verdict = page.getByLabel("สรุปแปลงนี้");
  await verdict.getByRole("button", { name: "วัดความเขียวของแปลงนี้" }).click();
  await expect(verdict.getByRole("status")).toHaveText("รออีกภาพมาเทียบ");
  expect(historySearches).toBe(0);
});

test("each field keeps its own zone state: one ready, one failed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const pair = {
    previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
    latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
    ndvi_delta: -0.15, direction: "decreased", common_support_ratio: 0.82
  };
  await mockWorkspace(page, {
    inspectionResponse: [
      { ...pair, field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true, changed_area_rai: 0.75 },
      { ...pair, field_id: fields[0].id, status: "NEEDS_INSPECTION", needs_inspection: true, changed_area_rai: 0.2 }
    ]
  });
  await page.route("http://localhost:8000/api/v1/fields/*/change?*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes(fields[0].id)) {
      return json(route, { error: { code: "change_unavailable", message: "temporary" } }, 503);
    }
    return json(route, {
      field_id: fields[1].id,
      before_observation_id: url.searchParams.get("before"),
      after_observation_id: url.searchParams.get("after"),
      status: "USABLE", changed_area_rai: 0.75,
      geometry: { type: "MultiPolygon", coordinates: [[[[98.996, 18.792], [98.998, 18.792], [98.998, 18.794], [98.996, 18.794], [98.996, 18.792]]]] }
    });
  });
  await page.goto(`/farms/${farm.id}`);

  const map = page.getByLabel("Field map");
  await expect(map).toHaveAttribute("data-change-zone-count", "1");
  await pick(page, "A01");
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict.getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeVisible();
  await expect(verdict).toContainText("ยังโหลดตำแหน่งในแปลงไม่ได้");
  await pick(page, "A02");
  await expect(verdict.getByRole("heading", { name: "ไปดูด้านตะวันออกของแปลง" })).toBeVisible();
  await expect(verdict).not.toContainText("ยังโหลดตำแหน่ง");
});

test("a change result for another observation pair draws no zone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    inspectionResponse: [{
      field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true, changed_area_rai: 0.75,
      previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
      latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
      ndvi_delta: -0.15, direction: "decreased", common_support_ratio: 0.82
    }]
  });
  await page.route("http://localhost:8000/api/v1/fields/*/change?*", (route) => json(route, {
    field_id: fields[1].id,
    before_observation_id: "10000000-0000-0000-0000-000000000009",
    after_observation_id: "10000000-0000-0000-0000-000000000002",
    status: "USABLE", changed_area_rai: 0.75,
    geometry: { type: "MultiPolygon", coordinates: [[[[98.996, 18.792], [98.998, 18.792], [98.998, 18.794], [98.996, 18.792]]]] }
  }));
  await page.goto(`/farms/${farm.id}`);

  const map = page.getByLabel("Field map");
  await expect(map).toHaveAttribute("data-priority-field-count", "1");
  await expect(map).toHaveAttribute("data-change-zone-count", "0");
  await expect(map.locator("[data-zone-pin]")).toHaveCount(0);
  await pick(page, "A02");
  await expect(page.getByLabel("สรุปแปลงนี้").getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeVisible();
  await expect(page.getByLabel("สรุปแปลงนี้")).not.toContainText("สีส้ม");
});

test("inspection overview failure keeps farm geometry usable", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { inspectionError: true });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByLabel("Field map")).toBeVisible();
  await expect(page.getByText("ยังอ่านไม่ได้ว่าแปลงไหนควรไปดู")).toBeVisible();
  await pick(page, "A02");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toBeVisible();
  await expect(page.getByLabel("สรุปแปลงนี้")).toContainText("ยังโหลดผลไม่ได้");
  await expect(page.getByLabel("สรุปแปลงนี้")).not.toContainText(/ยังไม่ต้องไป|ปกติ/);
});

test("terminal auth from inspection overview hides protected farm geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { inspectionTerminal: true });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByRole("heading", { name: "กรุณาเข้าสู่ระบบ" })).toBeVisible();
  await expect(page.getByLabel("Field map")).toHaveCount(0);
});

test("seeded demo satellite evidence is labelled synthetic and hides live-provider actions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const providerRequests: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("/satellite/search-latest")
      || request.url().includes("/satellite/preview")
      || request.url().includes("/satellite/ndvi-summary")
    ) {
      providerRequests.push(request.url());
    }
  });

  await mockWorkspace(page, {
    latestResponse: {
      field_id: fields[1].id,
      status: "available",
      acquisition: {
        provider: "agriscope-demo",
        collection: "synthetic-demo-v1",
        item_id: "demo-inspect-2026-09-20-2",
        acquired_at: "2026-09-20T03:00:00Z",
        cloud_cover_percent: 10
      },
      searched_at: "2026-09-27T19:00:00Z",
      message_th: "พบข้อมูลสาธิตล่าสุด"
    }
  });

  await page.goto(`/farms/${farm.id}`);
  await pick(page, "A02");

  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  // The demo label is never folded away.
  await expect(inspector.locator("details[data-more-details]")).toHaveJSProperty("open", false);
  await expect(inspector.getByText("ข้อมูลจำลอง ไม่ใช่ภาพจริง", { exact: true })).toBeVisible();
  await openFieldDetails(page);
  await expect(inspector.getByText("ถ่ายโดย")).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: /หาภาพ(ล่าสุด|ใหม่)/ })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ดูภาพสีจริงของแปลง" })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ดูสรุป NDVI" })).toHaveCount(0);
  expect(providerRequests).toEqual([]);
});

test("farm workspace keeps geometry visible when imagery data is unavailable", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    latestResponse: {
      field_id: fields[1].id,
      status: "no_data",
      acquisition: null,
      searched_at: "2026-08-22T05:00:00Z",
      message_th: "ไม่พบข้อมูล"
    }
  });
  await page.goto(`/farms/${farm.id}`);
  await pick(page, "A02");
  await openFieldDetails(page);
  await expect(page.getByText("ข้อมูลยังไม่เพียงพอ")).toBeVisible();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-id", fields[1].id);
  await captureVisual(page, "workspace-unavailable");
});

test("empty farm keeps the map and one manager action", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { fieldsResponse: [] });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByLabel("Field map")).toBeVisible();
  await expect(page.getByText("ยังไม่มีแปลงในพื้นที่นี้")).toBeVisible();
  await expect(page.getByRole("link", { name: "+ เพิ่มแปลงแรก", exact: true })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "วาดแปลงแรก", exact: true })).toBeHidden();
  await captureVisual(page, "workspace-empty");
  // On a phone the list is folded away, so the map itself offers the next step.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("link", { name: "วาดแปลงแรก", exact: true })).toBeVisible();
});

test("mobile farm keeps the map dominant and opens selected details as a bottom sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspaceWithMapCredits(page);
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByLabel("Field map")).toBeVisible();
  // One line on top, the map, and the answer: the list stays folded until asked for.
  await expect(page.getByLabel("แปลงที่บันทึกไว้")).toBeHidden();
  await pick(page, "A02");
  await expect(page.getByLabel("แปลงที่บันทึกไว้")).toBeHidden();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-fit-mode", "selected");
  const geometry = await page.evaluate(() => {
    const map = document.querySelector<HTMLElement>("[aria-label='แผนที่แปลง']");
    const inspector = document.querySelector<HTMLElement>("[aria-label='รายละเอียดแปลงที่เลือก']");
    if (!map || !inspector) return null;
    const mapRect = map.getBoundingClientRect();
    const inspectorRect = inspector.getBoundingClientRect();
    const style = getComputedStyle(inspector);
    return {
      mapWidth: mapRect.width,
      mapHeight: mapRect.height,
      inspectorTop: inspectorRect.top,
      inspectorBottom: inspectorRect.bottom,
      inspectorHeight: inspectorRect.height,
      position: style.position
    };
  });

  expect(geometry?.mapWidth).toBeGreaterThan(300);
  expect(geometry?.mapHeight).toBeGreaterThan(500);
  expect(geometry?.position).toBe("fixed");
  expect(geometry?.inspectorBottom).toBeLessThanOrEqual(845);
  expect(geometry?.inspectorHeight).toBeLessThanOrEqual(500);
  const map = page.getByLabel("Field map");
  // Phones pinch to zoom: no map buttons, and the required credits sit in the panel, not on the map.
  await expect(map.getByRole("button")).toHaveCount(0);
  await expect(map.locator(".maplibregl-ctrl-attrib")).toHaveCount(0);
  await expectShortCreditVisible(page);
  await page.locator('button[aria-controls="field-list"]').click();
  // The open list takes the screen; the answer comes back when it folds.
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toBeHidden();
  await page.getByText("ตัวเลือกพื้นที่").click();
  await page.getByText("ที่มาของภาพแผนที่").click();
  await expect(page.getByLabel("แปลงทั้งหมด", { exact: true }).getByText("Fixture map contributors")).toBeVisible();
});

test("typing in the phone's field search keeps the input and its focus in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, { fieldsResponse: manyFields, inspectionResponse: [] });
  await page.goto(`/farms/${farm.id}`);
  await page.locator('button[aria-controls="field-list"]').click();
  const search = page.getByPlaceholder("ค้นหาแปลง...");
  // Below 16px, phones zoom the page on focus.
  expect(await search.evaluate((input) => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(16);
  await search.focus();
  const top = () => search.evaluate((input) => input.getBoundingClientRect().top);
  const before = await top();
  await search.pressSequentially("A05");
  await expect(page.getByLabel("แปลงที่บันทึกไว้").getByRole("listitem")).toHaveCount(1);
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport();
  expect(Math.abs(await top() - before)).toBeLessThan(2);
  await pick(page, "A05");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toBeVisible();
});

async function scanMapPixels(
  page: Page,
  screenshot: Buffer,
  mapRect: { x: number; y: number; width: number; height: number },
  scanBottom = mapRect.y + mapRect.height
) {
  return page.evaluate(async ({ pngBase64, mapRect, scanBottom }) => {
    const response = await fetch(`data:image/png;base64,${pngBase64}`);
    const bitmap = await createImageBitmap(await response.blob());
    const width = bitmap.width;
    const height = bitmap.height;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D context is unavailable");
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, width, height);
    const scaleX = width / window.innerWidth;
    const scaleY = height / window.innerHeight;
    const left = Math.max(0, Math.floor(mapRect.x * scaleX));
    const right = Math.min(width, Math.ceil((mapRect.x + mapRect.width) * scaleX));
    const top = Math.max(0, Math.floor(mapRect.y * scaleY));
    const bottom = Math.min(height, Math.ceil(scanBottom * scaleY));
    let gold = 0;
    let dark = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const offset = (y * width + x) * 4;
        const red = image.data[offset];
        const green = image.data[offset + 1];
        const blue = image.data[offset + 2];
        const warmGold = red > 115 && red > green * 0.96 && green > blue * 1.08 && red - blue > 20;
        const darkCasing = red < 80 && green < 100 && blue < 90;
        if (warmGold) {
          gold += 1;
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
        if (darkCasing) dark += 1;
      }
    }
    bitmap.close();
    return { gold, dark, bounds: { minX, minY, maxX, maxY }, width, height };
  }, { pngBase64: screenshot.toString("base64"), mapRect, scanBottom });
}

test("landscape mobile keeps the selected polygon visible above the bottom inspector", async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await mockWorkspace(page);
  await page.goto(`/farms/${farm.id}`);

  await pick(page, "A02");
  const map = page.getByLabel("Field map");
  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  await expect(map).toHaveAttribute("data-map-fit-mode", "selected");
  await expect(map).toHaveAttribute("data-map-layers-ready", "true");
  await expect(inspector).toBeVisible();
  await expect(map.getByRole("button")).toHaveCount(0);

  const mapBox = await map.boundingBox();
  const inspectorBox = await inspector.boundingBox();
  if (!mapBox || !inspectorBox) throw new Error("Map and inspector geometry must be measurable");
  expect(inspectorBox.y).toBeGreaterThanOrEqual(0);
  expect(inspectorBox.y).toBeLessThan(mapBox.y + mapBox.height);
  expect(inspectorBox.y + inspectorBox.height).toBeLessThanOrEqual(376);

  const visiblePixels = await scanMapPixels(page, await page.screenshot(), mapBox, inspectorBox.y);
  // The selected field is a warm gold outline with a thin dark edge and a soft white glow.
  expect(visiblePixels.gold).toBeGreaterThan(300);
  expect(visiblePixels.bounds.maxX - visiblePixels.bounds.minX).toBeGreaterThan(20);
  expect(visiblePixels.bounds.maxY - visiblePixels.bounds.minY).toBeGreaterThan(20);

  await inspector.evaluate((element) => { element.style.visibility = "hidden"; });
  const unmaskedPixels = await scanMapPixels(page, await page.screenshot(), mapBox);
  expect(unmaskedPixels.gold).toBeGreaterThan(300);
  expect(unmaskedPixels.bounds.maxY).toBeLessThan(Math.ceil(inspectorBox.y * (unmaskedPixels.height / 375)));
});

for (const width of [820, 1024, 1280, 1440]) {
  test(`desktop panels cover the canvas and leave the selected field and controls usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 800 });
    await mockWorkspaceWithMapCredits(page);
    await page.goto(`/farms/${farm.id}`);
    await pick(page, "A02");
    const map = page.getByLabel("Field map");
    await expect(map).toHaveAttribute("data-map-synced-field-id", fields[1].id);
    const canvas = map.locator("canvas");
    const rail = page.getByLabel("แปลงทั้งหมด", { exact: true });
    const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
    // At 960px and below the list folds into one line over the map instead of standing beside it.
    const beside = width > 960;
    await expect(rail.locator('button[aria-controls="field-list"]')).toBeVisible({ visible: !beside });
    const mapBox = await canvas.boundingBox();
    const inspectorBox = await inspector.boundingBox();
    const railBox = beside ? await rail.boundingBox() : null;
    if (!mapBox || !inspectorBox) throw new Error("Map and inspector must be measurable");
    if (!beside) expect((await rail.boundingBox())!.height).toBeLessThan(70);
    for (const panel of railBox ? [rail, inspector] : [inspector]) {
      const hasMapBehind = await panel.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const stack = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return element.contains(stack[0]) && stack.some((layer) => layer.matches(".maplibregl-canvas"));
      });
      expect(hasMapBehind).toBe(true);
      await expect(panel).toHaveCSS("backdrop-filter", /blur\(/);
    }
    const safeLeft = railBox ? railBox.x + railBox.width : mapBox.x;
    expect(inspectorBox.x - safeLeft).toBeGreaterThan(300);
    for (const label of ["สลับชื่อแปลงบนแผนที่", "ปรับมุมมองให้เห็นแปลงทั้งหมด", "ขยายแผนที่", "ย่อแผนที่"]) {
      await map.getByRole("button", { name: label }).click({ trial: true });
    }
    await expect(map.locator(".maplibregl-ctrl-attrib")).toHaveCount(0);
    await expectShortCreditVisible(page);
    // The controls keep the corner, and the open panel stops above them even with every detail expanded.
    await inspector.evaluate((element) => element.querySelectorAll("details").forEach((item) => { item.open = true; }));
    const controlsBox = await map.locator(".agri-map-controls").boundingBox();
    const expandedBox = await inspector.boundingBox();
    if (!controlsBox || !expandedBox) throw new Error("Map controls must be measurable");
    expect(width - (controlsBox.x + controlsBox.width)).toBeLessThanOrEqual(21);
    expect(page.viewportSize()!.height - (controlsBox.y + controlsBox.height)).toBeLessThanOrEqual(21);
    expect(expandedBox.y + expandedBox.height).toBeLessThan(controlsBox.y);
    // Reveal the underlying canvas for this frame so a field clipped by a panel cannot pass.
    const screenshot = await page.screenshot({
      scale: "css",
      style: "body *:not(canvas.maplibregl-canvas, :has(canvas.maplibregl-canvas)) { visibility: hidden !important; }"
    });
    const { gold, bounds } = await scanMapPixels(page, screenshot, mapBox);
    expect(gold).toBeGreaterThan(300);
    expect(bounds.minX).toBeGreaterThan(safeLeft);
    expect(bounds.maxX).toBeLessThan(inspectorBox.x);
    expect(bounds.maxX - bounds.minX).toBeGreaterThan(20);
    expect(bounds.maxY - bounds.minY).toBeGreaterThan(20);
    await page.mouse.move((bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2);
    await expect(canvas).toHaveCSS("cursor", "pointer");
  });
}

test("reduced transparency gives the floating farm panels an opaque surface", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-transparency", value: "reduce" }]
  });
  await mockWorkspace(page);
  await page.goto(`/farms/${farm.id}`);
  await pick(page, "A02");
  await expect(page.getByRole("checkbox", { name: "ใช้พื้นทึบ" })).toHaveCount(0);
  for (const panel of [page.getByLabel("แปลงทั้งหมด", { exact: true }), page.getByLabel("รายละเอียดแปลงที่เลือก")]) {
    await expect(panel).toHaveCSS("backdrop-filter", "none");
    await expect(panel).toHaveCSS("background-color", /^rgb\(\d+, \d+, \d+\)$/);
  }
});

test("map selection opens the inspector and scrolls the matching field row", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) {
      const fieldButton = this.querySelector("button");
      if (fieldButton) {
        (window as typeof window & { __agriScrolledField?: string }).__agriScrolledField = fieldButton.textContent ?? "";
      }
      return original.call(this, options);
    };
  });
  await mockWorkspace(page);
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-layers-ready", "true");
  await page.getByRole("button", { name: "ปรับมุมมองให้เห็นแปลงทั้งหมด" }).click();
  const canvas = page.locator(".maplibregl-canvas");
  const mapBox = await canvas.boundingBox();
  const railBox = await page.getByLabel("แปลงทั้งหมด", { exact: true }).boundingBox();
  if (!mapBox || !railBox) throw new Error("Map and field list must be measurable");
  const panelBox = await page.getByLabel("รายละเอียดแปลงที่เลือก").boundingBox();
  // A02 occupies the eastern part of the two-field overview, between the two panels.
  const left = railBox.x + railBox.width;
  const x = left + (panelBox!.x - left) * 0.7;
  const y = mapBox.y + mapBox.height / 2;
  // The map is still gliding to the overview, so keep pointing until A02 is under the pointer.
  await expect(async () => {
    await page.mouse.move(x, y);
    await page.mouse.move(x + 1, y);
    await expect(canvas).toHaveCSS("cursor", "pointer", { timeout: 200 });
  }).toPass();
  await page.mouse.click(x, y);
  await expect(fieldRow(page, "A02")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as typeof window & { __agriScrolledField?: string }).__agriScrolledField)).toContain("A02");
});

test("same-route farm switching clears the previous selection before new fields resolve", async ({ page }) => {
  const nextFarm = { ...farm, id: "00000000-0000-0000-0000-000000000021", name: "สวนใต้" };
  const nextField = {
    ...fields[0],
    id: "00000000-0000-0000-0000-000000000041",
    farm_id: nextFarm.id,
    name: "B01"
  };
  let releaseNextFields: (() => void) | undefined;
  const nextFieldsReleased = new Promise<void>((resolve) => {
    releaseNextFields = resolve;
  });

  await mockWorkspace(page);
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === `/api/v1/farms/${nextFarm.id}`) return json(route, nextFarm);
    if (path === `/api/v1/farms/${nextFarm.id}/fields`) {
      await nextFieldsReleased;
      return json(route, [nextField]);
    }
    return route.fallback();
  });
  await page.goto(`/farms/${farm.id}`);
  await pick(page, "A02");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toContainText("A02");

  await page.evaluate((next) => {
    (globalThis as typeof globalThis & {
      next: { router: { push: (url: string) => void } };
    }).next.router.push(next);
  }, `/farms/${nextFarm.id}`);

  try {
    await expect(page).toHaveURL(`/farms/${nextFarm.id}`);
    await expect(page.getByRole("heading", { name: nextFarm.name })).toBeVisible();
    await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
    await expect(page.getByText("A02", { exact: true })).toHaveCount(0);
  } finally {
    releaseNextFields?.();
  }
  await expect(fieldRow(page, "B01")).toBeVisible();
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก").getByRole("heading", { level: 2 })).toHaveText("B01");
});

test("terminal auth from farm imagery hides protected farm geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { latestTerminal: true });
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByRole("heading", { name: "กรุณาเข้าสู่ระบบ" })).toBeVisible();
  await expect(page.getByText(user.display_name)).toHaveCount(0);
  await expect(page.getByLabel("Field map")).toHaveCount(0);
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
});

test("terminal auth from membership permission hides protected farm geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { membershipTerminal: true });
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByRole("heading", { name: "กรุณาเข้าสู่ระบบ" })).toBeVisible();
  await expect(page.getByText(user.display_name)).toHaveCount(0);
  await expect(page.getByLabel("Field map")).toHaveCount(0);
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
});

test("map lifecycle keeps the latest selection and exposes style failure without a spinner", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { styleDelayMs: 250 });
  await page.goto(`/farms/${farm.id}`);
  await pick(page, "A02");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-id", fields[1].id);
  await expect(page.getByText("กำลังโหลดแผนที่...")).toHaveCount(0);

  await page.unrouteAll({ behavior: "wait" });
  await mockWorkspace(page, { styleError: true });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByRole("heading", { name: "โหลดแผนที่พื้นฐานไม่สำเร็จ" })).toBeVisible();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-style-fallback", "true");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-layers-ready", "true");
  await expect(page.getByText("กำลังโหลดแผนที่...")).toHaveCount(0);
});


test("real cached Sentinel-2 demo is labelled real and hides live-provider actions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const providerRequests: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("/satellite/search-latest")
      || request.url().includes("/satellite/preview")
      || request.url().includes("/satellite/ndvi-summary")
    ) {
      providerRequests.push(request.url());
    }
  });

  await mockWorkspace(page, {
    latestResponse: {
      field_id: fields[1].id,
      status: "available",
      acquisition: {
        provider: "cdse_stac",
        collection: "sentinel-2-l2a",
        item_id: "S2_REAL_CACHED_DEMO_ITEM",
        acquired_at: "2026-09-20T03:00:00Z",
        cloud_cover_percent: 12.5
      },
      searched_at: "2026-09-28T05:00:00Z",
      message_th: "พบ Sentinel-2 จริงที่เก็บไว้ล่วงหน้าสำหรับสาธิต"
    }
  });

  await page.goto(`/farms/${farm.id}`);
  await pick(page, "A02");

  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  await openFieldDetails(page);
  const facts = inspector.getByRole("region", { name: "ภาพที่ใช้ดูแปลงนี้" });
  await expect(facts.locator("dl > div")).toHaveText(["ถ่ายเมื่อ20 ก.ย. 2569", "เมฆในภาพ13%", "ถ่ายโดยดาวเทียม Sentinel-2"]);
  await expect(facts).toContainText("ภาพจริงที่เก็บไว้เป็นตัวอย่าง ไม่ใช่ภาพวันนี้");
  // Farmers read this panel: no system words.
  await expect(inspector).not.toContainText(/cache|CDSE|flow|API|เซิร์ฟเวอร์/);
  await expect(inspector.getByRole("button", { name: /หาภาพ(ล่าสุด|ใหม่)/ })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ดูภาพสีจริงของแปลง" })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ดูสรุป NDVI" })).toHaveCount(0);
  await expect(inspector).toContainText("ไม่ใช่แนวเขตที่ดินตามโฉนด");
  expect(providerRequests).toEqual([]);
});

// zonePlacement: a 10 x 10 unit field; x grows east, y grows north (GeoJSON lon/lat order).
const placementField: GeoJsonPolygon = { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] };

/** A closed 1 x 1 square whose vertex mean is (x + 0.5, y + 0.5). */
const square = (x: number, y: number) => [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]];
const placementZone = (...parts: number[][][][]): GeoJsonMultiPolygon => ({ type: "MultiPolygon", coordinates: parts });

test("whole-field wording starts at 90 percent and never guesses an unknown size", () => {
  expect(wholeFieldExtent(7.3, "7.2933")).toBe("ทั้งแปลง");
  expect(wholeFieldExtent(9.9, "10")).toBe("ทั้งแปลง");
  expect(wholeFieldExtent(9.8, "10")).toBe("เกือบทั้งแปลง");
  expect(wholeFieldExtent(9, "10")).toBe("เกือบทั้งแปลง");
  expect(wholeFieldExtent(8.9, "10")).toBeNull();
  expect(wholeFieldExtent(null, "10")).toBeNull();
  expect(wholeFieldExtent(1, "")).toBeNull();
  expect(fieldRai("7.2933")).toBe("7.3 ไร่");
  expect(fieldRai("0.04")).toBe("ไม่ถึง 0.1 ไร่");
});

test("zone placement names the side of the field each part sits in", () => {
  expect(zonePlacement(placementField, placementZone(square(4.5, 8)))).toEqual(["ด้านเหนือ"]);
  expect(zonePlacement(placementField, placementZone(square(4.5, 1)))).toEqual(["ด้านใต้"]);
  expect(zonePlacement(placementField, placementZone(square(8, 4.5)))).toEqual(["ด้านตะวันออก"]);
  expect(zonePlacement(placementField, placementZone(square(1, 4.5)))).toEqual(["ด้านตะวันตก"]);
  expect(zonePlacement(placementField, placementZone(square(8, 8)))).toEqual(["มุมตะวันออกเฉียงเหนือ"]);
  expect(zonePlacement(placementField, placementZone(square(1, 8)))).toEqual(["มุมตะวันตกเฉียงเหนือ"]);
  expect(zonePlacement(placementField, placementZone(square(8, 1)))).toEqual(["มุมตะวันออกเฉียงใต้"]);
  expect(zonePlacement(placementField, placementZone(square(1, 1)))).toEqual(["มุมตะวันตกเฉียงใต้"]);
});

test("zone placement keeps a dead band of 0.17 of the field around the centre", () => {
  expect(zonePlacement(placementField, placementZone(square(4.5, 4.5)))).toEqual(["กลางแปลง"]);
  // Centre x = 6.6 -> 0.16 east of the middle: still the centre.
  expect(zonePlacement(placementField, placementZone(square(6.1, 4.5)))).toEqual(["กลางแปลง"]);
  // Centre x = 6.8 -> 0.18 east of the middle: east.
  expect(zonePlacement(placementField, placementZone(square(6.3, 4.5)))).toEqual(["ด้านตะวันออก"]);
  // Centre y = 3.2 -> 0.18 south of the middle: south.
  expect(zonePlacement(placementField, placementZone(square(4.5, 2.7)))).toEqual(["ด้านใต้"]);
});

test("zone placement lists each distinct side once, in polygon order", () => {
  expect(zonePlacement(placementField, placementZone(square(8, 4.5), square(1, 1), square(8.5, 4)))).toEqual([
    "ด้านตะวันออก",
    "มุมตะวันตกเฉียงใต้"
  ]);
});

test("zone placement ignores the repeated closing vertex", () => {
  // Without dropping the closing vertex, the mean of this triangle-ish ring would shift west.
  const ring = [[[9, 4], [10, 5], [9, 6], [9, 4]]];
  expect(zonePlacement(placementField, placementZone(ring))).toEqual(["ด้านตะวันออก"]);
});

test("zone placement returns nothing for a degenerate field", () => {
  const flat: GeoJsonPolygon = { type: "Polygon", coordinates: [[[0, 0], [10, 0], [0, 0]]] };
  expect(zonePlacement(flat, placementZone(square(4.5, 4.5)))).toEqual([]);
  expect(zonePlacement({ type: "Polygon", coordinates: [] }, placementZone(square(4.5, 4.5)))).toEqual([]);
});

test("interior point keeps the vertex mean when it is inside a convex part", () => {
  expect(interiorPoint(square(2, 3))).toEqual([2.5, 3.5]);
});

test("interior point of a concave part lies inside it, not at the outside vertex mean", () => {
  // A U shape opening north: the vertex mean (1.5, 1.75) sits in the empty notch.
  const u = [[[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3], [0, 0]]];
  const mean = [1.5, 1.75];
  expect(insidePolygon(mean, u)).toBe(false);
  const point = interiorPoint(u);
  expect(point).not.toBeNull();
  expect(insidePolygon(point!, u)).toBe(true);
});

test("interior point of a part with a central hole is never in the hole", () => {
  const holed = [
    [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
    [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]
  ];
  expect(insidePolygon([2, 2], holed)).toBe(false);
  const point = interiorPoint(holed);
  expect(point).not.toBeNull();
  expect(insidePolygon(point!, holed)).toBe(true);
});

test("interior point returns nothing for a degenerate part", () => {
  expect(interiorPoint([[[0, 0], [1, 0], [0, 0]]])).toBeNull();
  expect(interiorPoint([[[0, 0], [1, 0], [2, 0], [0, 0]]])).toBeNull();
  expect(interiorPoint([])).toBeNull();
});

test("a drop over almost the whole field waits for the next image, and a small drop is still said", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { inspectionResponse: [
    flaggedItem(fields[1], { status: "MEASURED", needs_inspection: false, changed_area_rai: 0.1 }),
    flaggedItem(fields[0], { status: "AWAITING_CONFIRMATION", needs_inspection: false })
  ] });
  await page.goto(`/farms/${farm.id}`);
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(page.getByLabel("แปลงที่บันทึกไว้").locator("li").first()).toHaveText("A01รอภาพยืนยัน");
  await expect(verdict.getByRole("heading", { name: "รอภาพถัดไปยืนยัน" })).toBeVisible();
  await expect(verdict).toContainText("เขียวน้อยลงมากเกือบทั้งส่วนที่วัดได้ในครั้งเดียว");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-priority-field-count", "0");

  await pick(page, "A02");
  await expect(verdict.getByRole("heading", { name: "ยังไม่ต้องไป" })).toBeVisible();
  await expect(verdict).toContainText("เขียวน้อยลงแค่ 0.1 ไร่ จากทั้งหมด 3.4 ไร่");
  await expect(verdict).not.toContainText("ไม่มีส่วนไหนเขียวน้อยลง");
});

for (const { newest, said } of [{ newest: "2026-08-27T03:00:00Z", said: true }, { newest: "2026-08-22T03:00:10Z", said: false }]) {
  test(`a newer image without an answer is ${said ? "said" : "not claimed for the same day"}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockWorkspace(page, {
      latestResponse: { ...latest, field_id: fields[0].id, acquisition: { ...latest.acquisition, acquired_at: newest } },
      inspectionResponse: [flaggedItem(fields[0], { status: "MEASURED", needs_inspection: false, changed_area_rai: 0 })]
    });
    await page.goto(`/farms/${farm.id}?field=${fields[0].id}`);
    const verdict = page.getByLabel("สรุปแปลงนี้");
    await expect(verdict.getByRole("heading", { name: "ยังไม่ต้องไป" })).toBeVisible();
    await expect(verdict.getByText("มีภาพใหม่ 27 ส.ค. แต่ยังใช้บอกผลไม่ได้ ผลนี้มาจากภาพ 22 ส.ค.")).toHaveCount(said ? 1 : 0);
  });
}

test("a second field gets the next free name beside the first ones", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { fieldsResponse: [{ ...fields[0], name: "แปลง 1" }, { ...fields[1], name: "แปลง 3" }] });
  await page.route("http://localhost:8000/api/v1/organizations", (route) => json(route, [organization]));
  await page.goto(`/farms/new?farm=${farm.id}`);
  const name = page.getByLabel("ชื่อแปลง");
  await expect(name).toHaveValue("แปลง 2");
  await expect(page.getByRole("button", { name: "ขยายแผนที่" })).toBeVisible();
  await name.fill("");
  await expect(name).toHaveValue("");
});

test("earlier images are tried from the likely clear ones, not from the newest cloudy one", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const once = flaggedItem(fields[0], {
    status: "FIRST_OBSERVATION", needs_inspection: false, previous_observation_id: null, previous_acquired_at: null, previous_ndvi_mean: null,
    ndvi_delta: null, direction: null, changed_area_rai: null, common_support_ratio: null
  });
  await mockWorkspace(page, { inspectionResponse: [once], fieldsResponse: [fields[0]] });
  await mockCsrf(page);
  const api = `http://localhost:8000/api/v1/fields/${fields[0].id}`;
  const entry = (id: number, day: string, cloud: number) => ({
    observation_id: `10000000-0000-0000-0000-0000000000${id}`, field_id: fields[0].id, acquired_at: `2026-08-${day}T03:00:00Z`,
    cloud_percent: cloud, source: "Sentinel-2", status: "USABLE", imagery_available: true, geometry_hash: "a".repeat(64),
    analysis_eligible: true, analysis_ready: false, comparison_eligible: true
  });
  const tried: string[] = [];
  await page.route(`${api}/satellite/search-latest`, (route) => json(route, { ...latest, field_id: fields[0].id }));
  await page.route(`${api}/observations/backfill`, (route) => json(route, {}));
  await page.route(`${api}/observations`, (route) => json(route, [entry(21, "18", 78), entry(22, "15", 55), entry(23, "12", 12), entry(24, "10", 4)]));
  await page.route(`${api}/observations/*/ndvi-summary`, (route) => {
    tried.push(new URL(route.request().url()).pathname.split("/").at(-2)!.slice(-2));
    return json(route, { error: { code: "satellite_insufficient_quality", message: "-" } }, 422);
  });
  await page.goto(`/farms/${farm.id}`);
  await page.getByLabel("สรุปแปลงนี้").getByRole("button", { name: "หาภาพก่อนหน้ามาเทียบ" }).click();
  await expect.poll(() => tried).toEqual(["23", "24", "22"]);
});

test("the field outline does not wait for slow ground pictures", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page);
  await page.route("https://tiles.openfreemap.org/**", (route) => new URL(route.request().url()).pathname.endsWith(".png")
    ? undefined
    : json(route, {
      version: 8,
      sources: { ground: { type: "raster", tileSize: 256, tiles: ["https://tiles.openfreemap.org/{z}/{x}/{y}.png"] } },
      layers: [{ id: "ground", type: "raster", source: "ground" }]
    }));
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-layers-ready", "true");
  await expect(page.getByText("กำลังโหลดแผนที่...")).toBeVisible();
});

test("a field that got greener says so before the small part that did not", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const greener = (field: { id: string }, changed_area_rai: number) => flaggedItem(field, {
    status: "MEASURED", needs_inspection: false, changed_area_rai, ndvi_delta: 0.42, direction: "increased",
    change_guidance: { code: "INCREASED", tone: "positive", title: "-", meaning: "-", actions: [], caution: "-", policy_version: "agriscope-ndvi-guidance-v1" }
  });
  await mockWorkspace(page, { inspectionResponse: [greener(fields[0], 0), greener(fields[1], 0.1)] });
  await page.goto(`/farms/${farm.id}`);
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await pick(page, "A02");
  await expect(verdict).toContainText("โดยรวมเขียวขึ้น มีบางส่วนเขียวน้อยลงแค่ 0.1 ไร่ จากทั้งหมด 3.4 ไร่");
  await pick(page, "A01");
  await expect(verdict).toContainText("โดยรวมเขียวขึ้น");
  await expect(verdict).not.toContainText("น้อยลง");
});
