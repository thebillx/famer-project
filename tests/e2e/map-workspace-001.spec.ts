import { expect, test, type Page, type Route } from "@playwright/test";
import { fieldRai, insidePolygon, interiorPoint, lowestPoint, wholeFieldExtent, zonePlacement } from "../../apps/web/lib/fieldAttention";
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


/** A 4 x 4 PNG standing in for a provider preview. */
const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGNwaHCAIwbiOACgQxABlhLaEgAAAABJRU5ErkJggg==";

/** The context frame the API would return around A02, as CRS84 west,south,east,north. */
const CONTEXT_BOUNDS = "98.980000,18.780000,99.010000,18.809000";
const isObservationPreview = (url: URL) =>
  url.origin === "http://localhost:8000" && /^\/api\/v1\/fields\/[^/]+\/observations\/[^/]+\/preview$/.test(url.pathname);

function contextPreview(route: Route, bounds: string | null = CONTEXT_BOUNDS) {
  return route.fulfill({
    status: 200,
    contentType: "image/png",
    body: Buffer.from(TINY_PNG, "base64"),
    headers: bounds ? { "X-Preview-Bounds": bounds, "Access-Control-Expose-Headers": "X-Preview-Bounds" } : {}
  });
}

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
    await page.getByRole("button", { name: /A02/ }).click();
    await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toBeVisible();
    await expectShortCreditVisible(page);
  });
}

test("field selection synchronizes hierarchy, map, inspector, search, and keyboard states", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page);
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByRole("heading", { name: farm.name })).toBeVisible();
  // The map page's top strip holds only the logo and the way back to the farms.
  await expect(page.getByRole("banner")).toHaveText("แปลง");
  await expect(page.getByRole("banner").getByRole("link", { name: "AgriScope พื้นที่ทำงานแผนที่" })).toBeVisible();
  await expect(page.getByRole("banner")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByRole("link", { name: /บัญชี/ })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "ใช้พื้นทึบ" })).toHaveCount(0);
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
  const a02 = page.getByRole("button", { name: /A02/ });
  await a02.click();
  await expect(a02).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-id", fields[1].id);
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-fit-mode", "selected");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-priority", "false");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-layers-ready", "true");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก").getByRole("heading", { name: "A02" })).toBeVisible();
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toContainText("3.40 ไร่");
  await expect(page.getByText("กำลังโหลดแผนที่...")).toHaveCount(0);
  const closeInspector = page.getByRole("button", { name: "ปิดรายละเอียดแปลง" });
  await expect.poll(async () => closeInspector.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(44);
  await expect.poll(async () => closeInspector.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await captureVisual(page, "workspace-a02");
  await closeInspector.click();
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
  await expect(page.getByLabel("Field map")).not.toHaveAttribute("data-selected-field-id");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-fit-mode", "overview");

  await page.getByRole("button", { name: /A01/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-id", fields[0].id);
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-priority", "false");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await captureVisual(page, "workspace-a01");
  await page.getByPlaceholder("ค้นหาแปลง...").fill("A02");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-visible-field-count", "1");
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await captureVisual(page, "workspace-search");
  await page.getByPlaceholder("ค้นหาแปลง...").fill("");
  await a02.click();

});

test("the Mae Hia archive follows the selected geometry and closes when the selection changes", async ({ page }) => {
  const outline = archive.geometry.coordinates[0];
  const [a, b, c, d] = outline;
  const hole = [[98.9266, 18.7653], [98.9266, 18.7654], [98.9267, 18.7653], [98.9266, 18.7653]];
  const cases = [
    { name: "แปลงหมุนจุดเริ่มต้น", rings: [[c, d, a, b, c]], matches: true },
    { name: "พื้นที่แม่เหียะที่เลื่อนขอบ", rings: [outline.map(([x, y]) => [x + 0.001, y])], matches: false },
    { name: "แปลงกลับทิศ", rings: [[a, d, c, b, a]], matches: true },
    { name: "พื้นที่แม่เหียะที่เว้นพื้นที่ด้านใน", rings: [outline, hole], matches: false }
  ];
  await mockWorkspace(page, { fieldsResponse: cases.map(({ name, rings }, index) => ({
    ...fields[0], name, id: `00000000-0000-0000-0000-00000000004${index}`,
    geometry: { type: "Polygon", coordinates: rings }
  })) });
  await page.goto(`/farms/${farm.id}`);
  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  const disclosure = inspector.getByText("ดูภาพ Sentinel-2 สองวันจากพื้นที่นี้", { exact: true });
  for (const { name, matches } of cases) {
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await expect(inspector.getByRole("heading", { name, exact: true })).toBeVisible();
    if (matches) {
      await openFieldDetails(page);
      await disclosure.click();
      const article = inspector.getByRole("article", { name: "ภาพ Sentinel-2 สองวันที่แม่เหียะ" });
      await expect(article).toBeVisible();
      await expect(article.locator("time")).toHaveText(["2 ก.พ. 2568", "12 ก.พ. 2568"]);
      await expect(article).toContainText(`ต่างกัน ${archive.comparison.deltaNdvi.toFixed(3)}`);
    } else {
      await expect(disclosure).toHaveCount(0);
    }
  }
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
test(`the Mae Hia sample shows its real photos without asking the API at ${viewport.width}px`, async ({ page }) => {
  await page.setViewportSize(viewport);
  const sample = { ...fields[0], name: "แม่เหียะ A", geometry: archive.geometry };
  let latest = "2025-02-12T03:47:59.024Z";
  await mockWorkspace(page, { fieldsResponse: [sample] });
  await page.route(`http://localhost:8000/api/v1/farms/${farm.id}/inspection-overview`, (route) => json(route, [{
    field_id: sample.id, status: "MEASURED", needs_inspection: false,
    previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2025-02-02T03:48:59.024Z", previous_ndvi_mean: 0.476,
    latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: latest, latest_ndvi_mean: 0.474,
    ndvi_delta: -0.002, direction: "decreased", changed_area_rai: 0, common_support_ratio: 1
  }]));
  const previews: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/preview")) previews.push(request.url()); });
  await page.goto(`/farms/${farm.id}`);

  const card = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await expect(card.locator("figcaption")).toHaveText(["ครั้งก่อน · 2 ก.พ. 2568", "ล่าสุด · 12 ก.พ. 2568"]);
  await expect(card).toContainText("1 จุด = 10 ม. · Contains modified Copernicus Sentinel data (2025)");
  for (const image of await card.locator("img").all()) {
    await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(112);
  }
  expect(previews).toEqual([]);

  // A newer result is not what the archived photo shows, so the photo must go.
  latest = "2026-08-22T03:00:00Z";
  await page.reload();
  await expect(card.getByRole("button", { name: "ดูภาพดาวเทียมสองวัน" })).toBeVisible();
  await expect(card.locator("img")).toHaveCount(0);
});
}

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

  const summary = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await expect(summary).toContainText("A02 ควรไปดูก่อน");
  await expect(summary).toContainText("พืชบางส่วนเขียวน้อยลงกว่าครั้งก่อน");
  await expect(summary).not.toContainText("โรค");

  const list = page.getByLabel("แปลงที่บันทึกไว้");
  await expect(list.locator("li").first()).toContainText("A02");
  await expect(list.locator("li").first()).toContainText("ควรไปดู · ประมาณ 0.8 ไร่");
  await expect(page.getByRole("button", { name: /A02/ })).toHaveAttribute("data-inspection-priority", "true");
  await expect(page.getByRole("button", { name: /A01/ })).toContainText("ยังไม่ต้องไปดู");
  // Every row says its own status, so the map carries no colour key and the card no listen button.
  await expect(page.getByLabel("ความหมายของสีขอบแปลง")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /ฟัง|หยุด/ })).toHaveCount(0);
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-priority-field-count", "1");

  await page.getByRole("button", { name: /A02/ }).click();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-priority", "true");
  const trend = page.getByLabel("แนวโน้มล่าสุด");
  await expect(trend).toContainText("ดัชนีพืชพรรณ (NDVI) ลดลง 0.15");
  await expect(trend).toContainText("0.75 ไร่");
  await expect(trend).toContainText("12 ส.ค. 2569 → 22 ส.ค. 2569");
  await expect(trend).toContainText("เทียบเฉพาะพื้นที่ที่วัดได้ทั้งสองวัน");
  await expect(trend).not.toContainText("สุขภาพดี");
  await expect(trend).not.toContainText("โรค");
  await expect(trend).not.toContainText("สาเหตุคือ");
  const comparison = page.getByRole("link", { name: "ดูภาพก่อน–หลัง" });
  await expect(comparison).toBeVisible();
  await expect(comparison).toHaveAttribute(
    "href",
    `/fields/${fields[1].id}/compare?before=10000000-0000-0000-0000-000000000001&after=10000000-0000-0000-0000-000000000002`
  );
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

test("marking a field visited moves on to the next one, keeps its numbers and can be taken back", async ({ page }) => {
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
  const summary = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  const verdict = page.getByRole("region", { name: "สรุปแปลงนี้" });
  const list = page.getByLabel("แปลงที่บันทึกไว้");
  await expect(summary).toContainText("A02 ควรไปดูก่อน");
  await page.getByRole("button", { name: /A02/ }).click();

  await verdict.getByRole("button", { name: "ไปดูแล้ว" }).click();
  await expect(verdict.getByRole("button", { name: "กำลังบันทึก…" })).toBeDisabled();
  release?.();
  await expect(verdict.getByRole("heading", { name: "ไปดูแล้ว" })).toBeFocused();
  // 18:30 UTC is already the next day in Thailand.
  await expect(verdict).toContainText("บันทึกเมื่อ 24 ส.ค. 2569");
  await expect(verdict).not.toContainText("ไปดูที่");
  await expect(summary).toContainText("A01 ควรไปดูก่อน");
  await expect(summary).not.toContainText("และอีก");
  await expect(list.locator("li").first()).toContainText("A01");
  await expect(list.locator("li").nth(1)).toContainText("ไปดูแล้ว");
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-priority-field-count", "1");
  // The measured drop is still there: a visit never rewrites the evidence or reads as normal.
  await expect(page.getByLabel("แนวโน้มล่าสุด")).toContainText("ลดลง 0.15");
  await expect(verdict).not.toContainText("ยังไม่ต้องไปดู");

  await page.getByRole("button", { name: /A01/ }).click();
  await verdict.getByRole("button", { name: "ไปดูแล้ว" }).click();
  await expect(summary).toHaveAttribute("data-tone", "visited");
  await expect(summary).toContainText("ไปดูครบแล้ว");
  await expect(summary).toContainText("รอภาพดาวเทียมรอบใหม่");
  await expect(summary).not.toContainText("ปกติ");

  await verdict.getByRole("button", { name: "ยกเลิก ยังไม่ได้ไปดู" }).click();
  await expect(verdict.getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeFocused();
  await expect(summary).toContainText("A01 ควรไปดูก่อน");
  expect(calls).toEqual([`POST ${fields[1].id}`, `POST ${fields[0].id}`, `DELETE ${fields[0].id}`]);
});

test("a visited field beside one that cannot be compared never reads as all done", async ({ page }) => {
  await mockWorkspace(page, {
    inspectionResponse: [
      flaggedItem(fields[1], { visited_at: "2026-08-23T03:00:00Z" }),
      flaggedItem(fields[0], { status: "NOT_ASSESSABLE", needs_inspection: false, changed_area_rai: null, ndvi_delta: null, direction: null })
    ]
  });
  await page.goto(`/farms/${farm.id}`);
  const summary = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await expect(summary).toHaveAttribute("data-tone", "unsure");
  await expect(summary).toContainText("ไปดูแล้ว 1 แปลง · อีก 1 แปลงยังเทียบไม่ได้");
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
  await verdict.getByRole("button", { name: "ไปดูแล้ว" }).click();
  await expect(verdict.getByRole("alert")).toHaveText("บันทึกไม่สำเร็จ ลองอีกครั้ง");
  await expect(verdict.getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeVisible();

  status = 409;
  overview = [flaggedItem(fields[1], { latest_observation_id: "10000000-0000-0000-0000-000000000003", changed_area_rai: 1.2 })];
  await verdict.getByRole("button", { name: "ไปดูแล้ว" }).click();
  await expect(verdict).toContainText("ประมาณ 1.2 ไร่");
  await expect(verdict.getByRole("button", { name: "ไปดูแล้ว" })).toBeEnabled();
});

test("a view-only account sees the visit state without the button", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    role: "viewer",
    inspectionResponse: [flaggedItem(fields[1]), flaggedItem(fields[0], { visited_at: "2026-08-23T03:00:00Z" })]
  });
  await page.goto(`/farms/${farm.id}`);
  const verdict = page.getByRole("region", { name: "สรุปแปลงนี้" });
  for (const [name, heading] of [[/A02/, "ควรไปดูแปลงนี้"], [/A01/, "ไปดูแล้ว"]] as const) {
    await page.getByRole("button", { name }).click();
    await expect(verdict.getByRole("heading", { name: heading })).toBeVisible();
    await expect(verdict.getByRole("button")).toHaveCount(0);
  }
});

test("today card fetches two-day imagery only when asked and recovers from failures", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    inspectionResponse: [{
      field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true,
      latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
      previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
      ndvi_delta: -0.15, direction: "decreased", changed_area_rai: 0.75, common_support_ratio: 0.82
    }]
  });
  const previewCalls: string[] = [];
  let failLatest = true;
  await page.route(isObservationPreview, async (route) => {
    const url = new URL(route.request().url());
    previewCalls.push(url.pathname + url.search);
    if (url.pathname.includes("000000000002") && failLatest) {
      return json(route, { error: { code: "rate_limited", message: "slow down" } }, 429);
    }
    return contextPreview(route);
  });
  await page.goto(`/farms/${farm.id}`);

  const card = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await expect(card).toContainText("A02 ควรไปดูก่อน");
  await expect(card).toHaveAttribute("data-tone", "attention");
  // No provider-backed preview is requested until the person asks.
  await page.waitForTimeout(300);
  expect(previewCalls).toHaveLength(0);

  await card.getByRole("button", { name: "ดูภาพดาวเทียมสองวัน" }).click();
  await expect(card.getByRole("img", { name: /A02 ครั้งก่อน/ })).toBeVisible();
  await expect(card.getByRole("alert")).toContainText("ขอภาพบ่อยเกินไป");
  expect(previewCalls.sort()).toEqual([
    `/api/v1/fields/${fields[1].id}/observations/10000000-0000-0000-0000-000000000001/preview?view=context`,
    `/api/v1/fields/${fields[1].id}/observations/10000000-0000-0000-0000-000000000002/preview?view=context`
  ]);
  // The white outline is A02's own polygon placed by the returned frame: (98.99, 18.79) -> (33.333, 65.517).
  const outline = card.locator("[data-field-outline] path").first();
  await expect(outline).toHaveAttribute("d", /^M33\.333 65\.517L60\.000 65\.517L66\.667 41\.379L40\.000 34\.483L33\.333 65\.517Z$/);

  failLatest = false;
  await card.getByRole("button", { name: "ลองโหลดภาพอีกครั้ง" }).click();
  await expect(card.getByRole("img", { name: /A02 ล่าสุด/ })).toBeVisible();
  await expect(card).toContainText("Contains modified Copernicus Sentinel data");

  await card.getByRole("button", { name: "ดูแปลงนี้บนแผนที่" }).click();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-id", fields[1].id);
});

test("today imagery without a valid frame fails closed instead of showing an unplaced image", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, {
    inspectionResponse: [{
      field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true,
      latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
      previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
      ndvi_delta: -0.15, direction: "decreased", changed_area_rai: 0.75, common_support_ratio: 0.82
    }]
  });
  await page.route(isObservationPreview, (route) =>
    contextPreview(route, route.request().url().includes("000000000001/") ? null : "99.010000,18.780000,98.980000,18.809000"));
  await page.goto(`/farms/${farm.id}`);

  const card = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await card.getByRole("button", { name: "ดูภาพดาวเทียมสองวัน" }).click();
  await expect(card.getByRole("alert")).toHaveCount(2);
  await expect(card.getByRole("alert").first()).toContainText("โหลดภาพไม่สำเร็จ");
  await expect(card.locator("img")).toHaveCount(0);
  await expect(card.locator("[data-field-outline]")).toHaveCount(0);
});

const attentionOverview = [{
  field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true,
  latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
  previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
  ndvi_delta: -0.15, direction: "decreased", changed_area_rai: 0.75, common_support_ratio: 0.82
}];

test("today card says where to look once the measured zone arrives", async ({ page }) => {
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

  const card = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await expect(card).toHaveAttribute("data-tone", "attention");
  const body = (await card.locator("p").first().textContent())?.trim() ?? "";
  expect(body).toContain("เขียวน้อยลง");

  await card.evaluate((element) => { element.setAttribute("data-test-instance", "same"); });
  releaseZone();
  await expect(card.locator("p").first()).not.toHaveText(body);
  await expect(card.locator("p").first()).toContainText("ตรง");
  await expect(card).toHaveAttribute("data-test-instance", "same");
});

test("today card says nothing to visit only when every field has a usable comparison", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const pair = {
    latest_observation_id: "10000000-0000-0000-0000-000000000002", latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.6,
    previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.6
  };
  const measured = { ...pair, field_id: fields[0].id, status: "MEASURED", needs_inspection: false, ndvi_delta: 0.01, direction: "increased", changed_area_rai: 0, common_support_ratio: 0.9 };
  let overview: unknown[] = [
    measured,
    { ...pair, field_id: fields[1].id, status: "NOT_ASSESSABLE", needs_inspection: false, ndvi_delta: null, direction: null, changed_area_rai: null, common_support_ratio: 0.2 }
  ];
  await mockWorkspace(page);
  await page.route(`http://localhost:8000/api/v1/farms/${farm.id}/inspection-overview`, (route) => json(route, overview));
  await page.goto(`/farms/${farm.id}`);

  const card = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await expect(card).toHaveAttribute("data-tone", "unsure");
  await expect(card).toContainText("เทียบได้ 1 แปลง ไม่มีแปลงที่ต้องไปดู · อีก 1 แปลงยังเทียบไม่ได้");
  await expect(card).not.toContainText("ปกติ");

  overview = [measured, { ...measured, field_id: fields[1].id }];
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(card).toHaveAttribute("data-tone", "clear");
  await expect(card).toContainText("ยังไม่มีแปลงที่ต้องไปดู");
  await expect(card).toContainText("ปกติ");
});

test("today imagery is never re-requested by a refetch or a new pair without a new press", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const needs = (latest: string) => ({
    field_id: fields[1].id, status: "NEEDS_INSPECTION", needs_inspection: true,
    latest_observation_id: latest, latest_acquired_at: "2026-08-22T03:00:00Z", latest_ndvi_mean: 0.42,
    previous_observation_id: "10000000-0000-0000-0000-000000000001", previous_acquired_at: "2026-08-12T03:00:00Z", previous_ndvi_mean: 0.57,
    ndvi_delta: -0.15, direction: "decreased", changed_area_rai: 0.75, common_support_ratio: 0.82
  });
  let overview: unknown[] = [needs("10000000-0000-0000-0000-000000000002")];
  await mockWorkspace(page);
  await page.route(`http://localhost:8000/api/v1/farms/${farm.id}/inspection-overview`, (route) => json(route, overview));
  const previewCalls: string[] = [];
  await page.route(isObservationPreview, (route) => {
    previewCalls.push(new URL(route.request().url()).pathname);
    return contextPreview(route);
  });
  await page.goto(`/farms/${farm.id}`);

  const card = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await card.getByRole("button", { name: "ดูภาพดาวเทียมสองวัน" }).click();
  await expect(card.getByRole("img", { name: /A02 ล่าสุด/ })).toBeVisible();
  expect(previewCalls).toHaveLength(2);

  // Same pair, new response objects: no new provider request. (A focus refetch also revalidates
  // the account, which re-mounts the workspace, so the card may return to its button.)
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(card).toContainText("A02 ควรไปดูก่อน");
  await page.waitForTimeout(500);
  expect(previewCalls).toHaveLength(2);

  // A new latest image: back to the button, nothing fetched until pressed again.
  overview = [needs("10000000-0000-0000-0000-000000000003")];
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(card.getByRole("button", { name: "ดูภาพดาวเทียมสองวัน" })).toBeVisible();
  await page.waitForTimeout(300);
  expect(previewCalls).toHaveLength(2);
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

  const summary = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  // Unassessable evidence is not "nothing to visit" (ADR-0010).
  await expect(summary).toHaveAttribute("data-tone", "unsure");
  await expect(summary).toContainText("ยังบอกไม่ได้ทุกแปลง");
  await expect(summary).not.toContainText("ยังไม่มีแปลงที่ต้องไปดู");
  await expect(summary).not.toContainText("ปกติ");
  await expect(summary).not.toContainText("ควรไปดูก่อน");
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

  const summary = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await expect(summary).toContainText("A02 ควรไปดูก่อน");
  await expect(summary).toContainText("และอีก 1 แปลงที่ควรไปดู");
  const rows = page.getByLabel("แปลงที่บันทึกไว้").locator("li");
  await expect(rows.first()).toContainText("A02");
  await expect(rows.nth(1)).toContainText("ควรไปดู · ประมาณ 0.5 ไร่");
  await expect(page.getByRole("button", { name: /A01/ })).toHaveAttribute("data-inspection-priority", "true");
  await expect(page.getByRole("button", { name: /A02/ })).toHaveAttribute("data-inspection-priority", "true");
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
  const pin = map.locator("[data-zone-pin]");
  await expect(pin).toHaveCount(1);
  await expect(pin).toHaveAttribute("aria-hidden", "true");
  await expect(pin).toContainText("ไปดูตรงนี้");
  await expect(pin).toContainText("ประมาณ 0.8 ไร่");
  await expect(pin).toContainText("A02");
  await page.getByRole("button", { name: /A02/ }).click();
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict).toHaveAttribute("data-attention", "attention");
  await expect(verdict.getByRole("heading", { name: "ควรไปดูแปลงนี้" })).toBeVisible();
  await expect(verdict).toContainText("ประมาณ 0.8 ไร่ (ทั้งแปลง 3.4 ไร่)");
  await expect(verdict.locator("[data-zone-state]")).toHaveAttribute("data-zone-state", "ready");
  await expect(verdict.locator("[data-zone-state] strong")).toHaveText("ด้านตะวันออกของแปลง");
  await page.getByRole("button", { name: "สลับชื่อแปลงบนแผนที่" }).click();
  await expect(page.locator('[data-field-names="hidden"]')).toHaveCount(1);
  await expect(page.locator("[data-zone-pin]").getByText("A02")).toBeHidden();
  await expect(page.locator("[data-zone-pin]").getByText("ไปดูตรงนี้")).toBeVisible();
  await page.getByRole("button", { name: "แสดงชื่อแปลงบนแผนที่" }).click();
  await expect(page.locator('[data-field-names="shown"]')).toHaveCount(1);
  await expect(verdict).toContainText("พื้นที่สีส้มบนแผนที่");
  await expect(verdict).not.toContainText("โรค");
  await expect(verdict).not.toContainText("สาเหตุ");
  await page.getByRole("button", { name: "ปิดรายละเอียดแปลง" }).click();
  await page.getByRole("button", { name: /A01/ }).click();
  await expect(page.getByLabel("สรุปแปลงนี้").getByRole("heading", { name: "ยังไม่ต้องไปดู" })).toBeVisible();
  await expect(page.getByLabel("สรุปแปลงนี้")).not.toContainText("ไปดูที่");
  expect(changeRequests).toEqual([
    `/api/v1/fields/${fields[1].id}/change?before=10000000-0000-0000-0000-000000000001&after=10000000-0000-0000-0000-000000000002`
  ]);
});

for (const { extent, rai } of [{ extent: "ทั้งแปลง", rai: 3.4 }, { extent: "เกือบทั้งแปลง", rai: 3.2 }]) {
test(`a change across ${rai} of 3.4 rai never points at one spot, and demo data offers no image retry`, async ({ page }) => {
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
  await page.route(isObservationPreview, (route) =>
    json(route, { error: { code: "demo_preview_unavailable", message: "synthetic" } }, 422));
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByLabel("Field map").locator("[data-zone-pin]")).toContainText(`ไปดู${extent}`);
  const card = page.getByLabel("สรุปพื้นที่ควรตรวจ");
  await expect(card).toContainText(`พืชเขียวน้อยลงกว่าครั้งก่อน${extent} ประมาณ ${rai} ไร่`);
  await card.getByRole("button", { name: "ดูภาพดาวเทียมสองวัน" }).click();
  await expect(card).toContainText("ข้อมูลตัวอย่างนี้ไม่มีภาพสีจริง");
  await expect(card.getByRole("button", { name: "ลองโหลดภาพอีกครั้ง" })).toHaveCount(0);
  await expect(card).not.toContainText("Copernicus");

  await page.getByRole("button", { name: /A02/ }).click();
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict.locator("[data-zone-state] strong")).toHaveText(extent);
  for (const partial of ["บางส่วน", "กลางแปลง", "ตรงจุดนั้น"]) {
    await expect(card).not.toContainText(partial);
    await expect(verdict).not.toContainText(partial);
  }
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

  await page.getByRole("button", { name: /A02/ }).click();
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict).toHaveAttribute("data-attention", "insufficient");
  await expect(verdict.getByRole("heading", { name: "ยังบอกไม่ได้" })).toBeVisible();
  for (const unsupported of ["พื้นที่", "ภาพถัดไป", "เมฆ", "ไปดูที่"]) await expect(verdict).not.toContainText(unsupported);

  await page.getByRole("button", { name: /A01/ }).click();
  await expect(verdict).toHaveAttribute("data-attention", "awaiting");
  await expect(verdict.getByRole("heading", { name: "ยังไม่มีผลวัด" })).toBeVisible();
  for (const unsupported of ["ภาพครั้งถัดไป", "สองวัน", "ไปดูที่"]) await expect(verdict).not.toContainText(unsupported);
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
  await page.getByRole("button", { name: /A01/ }).click();
  const verdict = page.getByLabel("สรุปแปลงนี้");
  await expect(verdict.locator("[data-zone-state]")).toHaveAttribute("data-zone-state", "error");
  await expect(verdict).toContainText("ยังโหลดตำแหน่งจุดที่ลดลงไม่ได้");
  await page.getByRole("button", { name: /A02/ }).click();
  await expect(verdict.locator("[data-zone-state]")).toHaveAttribute("data-zone-state", "ready");
  await expect(verdict.locator("[data-zone-state] strong")).toHaveText("ด้านตะวันออกของแปลง");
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
  await page.getByRole("button", { name: /A02/ }).click();
  await expect(page.getByLabel("สรุปแปลงนี้").locator("[data-zone-state]")).toHaveAttribute("data-zone-state", "missing");
  await expect(page.getByLabel("สรุปแปลงนี้")).toContainText("ยังระบุตำแหน่งในแปลงไม่ได้");
});

test("inspection overview failure keeps farm geometry usable", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { inspectionError: true });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByLabel("Field map")).toBeVisible();
  await expect(page.getByText("โหลดสถานะพื้นที่ควรตรวจไม่สำเร็จ")).toBeVisible();
  await page.getByRole("button", { name: /A02/ }).click();
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toBeVisible();
  await expect(page.getByLabel("แนวโน้มล่าสุด")).toContainText("ยังอ่านหลักฐานรวมไม่ได้");
});

test("terminal auth from inspection overview hides protected farm geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { inspectionTerminal: true });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByRole("heading", { name: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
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
  await page.getByRole("button", { name: /A02/ }).click();

  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  // Demo evidence opens the details by itself so the demo label is never folded away.
  await expect(inspector.locator("details[data-more-details]")).toHaveJSProperty("open", true);
  await expect(inspector.getByText("ข้อมูลจำลอง · ไม่ใช่ภาพจริง")).toBeVisible();
  await expect(inspector.getByText("ถ่ายโดย")).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ตรวจสอบภาพดาวเทียมล่าสุด" })).toHaveCount(0);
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
  await page.getByRole("button", { name: /A02/ }).click();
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
  await expect(page.getByRole("link", { name: "เพิ่มแปลงแรก", exact: true })).toHaveCount(1);
  await captureVisual(page, "workspace-empty");
});

test("mobile farm keeps the map dominant and opens selected details as a bottom sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspaceWithMapCredits(page);
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByLabel("Field map")).toBeVisible();
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);

  await page.getByRole("button", { name: /A02/ }).click();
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
  await expect(page.getByRole("button", { name: "ปิดรายละเอียดแปลง" })).toBeVisible();
  const map = page.getByLabel("Field map");
  // Phones pinch to zoom: no map buttons, and the required credits sit in the panel, not on the map.
  await expect(map.getByRole("button")).toHaveCount(0);
  await expect(map.locator(".maplibregl-ctrl-attrib")).toHaveCount(0);
  await expectShortCreditVisible(page);
  await page.getByRole("button", { name: "ปิดรายละเอียดแปลง" }).click();
  await page.getByText("ที่มาของภาพแผนที่").click();
  await expect(page.getByLabel("แปลงทั้งหมด", { exact: true }).getByText("Fixture map contributors")).toBeVisible();
});

test("typing in mobile field search keeps the input in view and clears a filtered-out selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page);
  await page.goto(`/farms/${farm.id}`);
  await page.getByRole("button", { name: /A02/ }).click();
  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  await expect(inspector).toContainText("A02");
  // selectField scrolls the map to the top in a requestAnimationFrame; let that settle before measuring the search input.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  const search = page.getByPlaceholder("ค้นหาแปลง...");
  expect(await search.evaluate((input) => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(16);
  await search.evaluate((input) => {
    input.scrollIntoView({ block: "start" });
    input.focus({ preventScroll: true });
  });
  const searchTop = () => search.evaluate((input) => input.getBoundingClientRect().top);
  const originalTop = await searchTop();
  await search.pressSequentially("A");
  await expect(page.getByRole("button", { name: /A02/ })).toHaveAttribute("aria-pressed", "true");
  await expect(inspector).toBeHidden();
  await expect(search).toBeFocused();
  expect(Math.abs(await searchTop() - originalTop)).toBeLessThan(2);

  await page.getByRole("button", { name: /A01/ }).click();
  await expect(inspector).toBeVisible();
  await expect(inspector).toContainText("A01");
  // selectField scrolls the map to the top in a requestAnimationFrame; let that settle before focusing.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(search).toHaveValue("A");
  await search.focus();
  await search.pressSequentially("02");
  await expect(inspector).toHaveCount(0);
  await expect(page.getByRole("button", { name: /A02/ })).toBeVisible();
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport();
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

  await page.getByRole("button", { name: /A02/ }).click();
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
    await page.getByRole("button", { name: /A02/ }).click();
    const map = page.getByLabel("Field map");
    await expect(map).toHaveAttribute("data-map-synced-field-id", fields[1].id);
    const canvas = map.locator("canvas");
    const rail = page.getByLabel("แปลงทั้งหมด", { exact: true });
    const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
    await expect(rail).toBeVisible({ visible: width > 960 });
    const mapBox = await canvas.boundingBox();
    const inspectorBox = await inspector.boundingBox();
    const railBox = await rail.boundingBox();
    if (!mapBox || !inspectorBox) throw new Error("Map and inspector must be measurable");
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
  await page.getByRole("button", { name: /A02/ }).click();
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
  await page.getByRole("button", { name: "ปิดรายละเอียดแปลง" }).click();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-fit-mode", "overview");
  const canvas = page.locator(".maplibregl-canvas");
  const mapBox = await canvas.boundingBox();
  const railBox = await page.getByLabel("แปลงทั้งหมด", { exact: true }).boundingBox();
  if (!mapBox || !railBox) throw new Error("Map and field list must be measurable");
  // A02 occupies the eastern part of the two-field overview.
  const left = railBox.x + railBox.width;
  const x = left + (mapBox.x + mapBox.width - left) * 0.75;
  const y = mapBox.y + mapBox.height / 2;
  await page.mouse.move(x, y);
  await expect(canvas).toHaveCSS("cursor", "pointer");
  await page.mouse.click(x, y);
  await expect(page.getByRole("button", { name: /A02/ })).toHaveAttribute("aria-pressed", "true");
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
  await page.getByRole("button", { name: /A02/ }).click();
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
  await expect(page.getByRole("button", { name: /B01/ })).toBeVisible();
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
});

test("terminal auth from farm imagery hides protected farm geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { latestTerminal: true });
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByRole("heading", { name: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
  await expect(page.getByText(user.display_name)).toHaveCount(0);
  await expect(page.getByLabel("Field map")).toHaveCount(0);
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
});

test("terminal auth from membership permission hides protected farm geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { membershipTerminal: true });
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByRole("heading", { name: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
  await expect(page.getByText(user.display_name)).toHaveCount(0);
  await expect(page.getByLabel("Field map")).toHaveCount(0);
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
});

test("map lifecycle keeps the latest selection and exposes style failure without a spinner", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { styleDelayMs: 250 });
  await page.goto(`/farms/${farm.id}`);
  await page.getByRole("button", { name: /A02/ }).click();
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
  await page.getByRole("button", { name: /A02/ }).click();

  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  await openFieldDetails(page);
  const facts = inspector.getByRole("region", { name: "ภาพที่ใช้ดูแปลงนี้" });
  await expect(facts.locator("dl > div")).toHaveText(["ถ่ายเมื่อ20 ก.ย. 2569", "เมฆในภาพ13%", "ถ่ายโดยดาวเทียม Sentinel-2"]);
  await expect(facts).toContainText("ภาพจริงที่เก็บไว้เป็นตัวอย่าง ไม่ใช่ภาพวันนี้");
  // Farmers read this panel: no system words.
  await expect(inspector).not.toContainText(/cache|CDSE|flow|API|เซิร์ฟเวอร์/);
  await expect(inspector.getByRole("button", { name: "ตรวจสอบภาพดาวเทียมล่าสุด" })).toHaveCount(0);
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
