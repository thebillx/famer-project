import { expect, test, type Page, type Route } from "@playwright/test";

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
      return json(route, [{ id: "member-1", user_id: user.id, role: "organization_owner", status: "active" }]);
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

test("field selection synchronizes hierarchy, map, inspector, search, and keyboard states", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page);
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByRole("heading", { name: farm.name })).toBeVisible();
  await expect(page.getByRole("status", { name: `บัญชีที่กำลังใช้งาน ${user.display_name}` })).toBeVisible();
  await expect(page.getByRole("link", { name: /บัญชี/ })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "ใช้พื้นทึบ" })).toHaveCount(0);
  for (const label of ["สลับชื่อแปลงบนแผนที่", "ปรับมุมมองให้เห็นแปลงทั้งหมด", "ขยายแผนที่", "ย่อแผนที่"]) {
    const control = page.getByRole("button", { name: label });
    await expect(control).toBeVisible();
    await expect(control).toHaveJSProperty("type", "button");
    await expect.poll(async () => control.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(44);
    await expect.poll(async () => control.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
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
  const a = [98.927, 18.765], b = [98.9286, 18.765];
  const c = [98.9286, 18.7664], d = [98.927, 18.7664];
  const outline = [a, b, c, d, a];
  const hole = [[98.9274, 18.7654], [98.9274, 18.7655], [98.9275, 18.7654], [98.9274, 18.7654]];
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
      await disclosure.click();
      const archive = inspector.getByRole("article", { name: "ภาพ Sentinel-2 สองวันที่แม่เหียะ" });
      await expect(archive).toBeVisible();
      await expect(archive.locator("time")).toHaveText(["2 ก.พ. 2568", "12 ก.พ. 2568"]);
      await expect(archive).toContainText("ต่างกันน้อยกว่า 0.001");
    } else {
      await expect(disclosure).toHaveCount(0);
    }
  }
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
  await expect(summary).toContainText("1 แปลงควรตรวจ");
  await expect(summary).toContainText("ผลเปรียบเทียบที่บันทึกไว้");

  const list = page.getByLabel("แปลงที่บันทึกไว้");
  await expect(list.locator("li").first()).toContainText("A02");
  await expect(list.locator("li").first()).toContainText("ควรตรวจ · 0.75 ไร่");
  await expect(page.getByRole("button", { name: /A02/ })).toHaveAttribute("data-inspection-priority", "true");
  await expect(page.getByRole("button", { name: /A01/ })).toContainText("มีผลเปรียบเทียบ");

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
  const comparison = page.getByRole("link", { name: "เปิดการเปรียบเทียบ" });
  await expect(comparison).toBeVisible();
  await expect(comparison).toHaveAttribute(
    "href",
    `/fields/${fields[1].id}/compare?before=10000000-0000-0000-0000-000000000001&after=10000000-0000-0000-0000-000000000002`
  );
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
  await expect(inspector.getByText("หลักฐานสาธิตที่บันทึกไว้")).toBeVisible();
  await expect(inspector.getByText("ข้อมูลจำลอง · ไม่ใช่ภาพจริง")).toBeVisible();
  await expect(inspector.getByText("ข้อมูลสาธิต (ค่าจำลอง)")).toBeVisible();
  await expect(inspector.getByText("รหัสข้อมูลสาธิต")).toBeVisible();
  await expect(inspector.getByRole("button", { name: "ตรวจสอบภาพดาวเทียมล่าสุด" })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ดูภาพสีจริงของแปลง" })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ดูสรุป NDVI" })).toHaveCount(0);
  await expect(inspector).toContainText("ระบบจะไม่ขอภาพสีจริงหรือเรียกผู้ให้บริการดาวเทียมจากข้อมูลชุดนี้");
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
  await expect(page.getByText("ข้อมูลยังไม่เพียงพอ")).toBeVisible();
  await expect(page.getByLabel("Field map")).toHaveAttribute("data-selected-field-id", fields[1].id);
  await captureVisual(page, "workspace-unavailable");
});

test("empty farm keeps the map and one manager action", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { fieldsResponse: [] });
  await page.goto(`/farms/${farm.id}`);
  await expect(page.getByLabel("Field map")).toBeVisible();
  await expect(page.getByText("ยังไม่มีแปลงในฟาร์มนี้")).toBeVisible();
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
    const map = document.querySelector<HTMLElement>("[aria-label='แผนที่ฟาร์มและแปลง']");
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
  await map.getByRole("button", { name: "ย่อแผนที่" }).click({ trial: true });
  await map.locator(".maplibregl-ctrl-attrib-button").click({ trial: true });
});

test("typing in mobile field search keeps the input in view and clears a filtered-out selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page);
  await page.goto(`/farms/${farm.id}`);
  await page.getByRole("button", { name: /A02/ }).click();
  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  await expect(inspector).toContainText("A02");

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
  const zoomOut = page.getByRole("button", { name: "ย่อแผนที่" });
  await expect(zoomOut).toBeVisible();
  await zoomOut.click({ trial: true });

  const mapBox = await map.boundingBox();
  const inspectorBox = await inspector.boundingBox();
  if (!mapBox || !inspectorBox) throw new Error("Map and inspector geometry must be measurable");
  expect(inspectorBox.y).toBeGreaterThanOrEqual(0);
  expect(inspectorBox.y).toBeLessThan(mapBox.y + mapBox.height);
  expect(inspectorBox.y + inspectorBox.height).toBeLessThanOrEqual(376);

  const visiblePixels = await scanMapPixels(page, await page.screenshot(), mapBox, inspectorBox.y);
  expect(visiblePixels.gold).toBeGreaterThan(300);
  expect(visiblePixels.dark).toBeGreaterThan(300);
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
    const rail = page.getByLabel("แปลงในฟาร์ม", { exact: true });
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
    await map.locator(".maplibregl-ctrl-attrib-button").click({ trial: true });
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
  for (const panel of [page.getByLabel("แปลงในฟาร์ม", { exact: true }), page.getByLabel("รายละเอียดแปลงที่เลือก")]) {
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
  const railBox = await page.getByLabel("แปลงในฟาร์ม", { exact: true }).boundingBox();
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
  await expect(page.getByRole("status", { name: "บัญชีที่กำลังใช้งาน บัญชีของฉัน" })).toBeVisible();
  await expect(page.getByRole("status", { name: `บัญชีที่กำลังใช้งาน ${user.display_name}` })).toHaveCount(0);
  await expect(page.getByLabel("Field map")).toHaveCount(0);
  await expect(page.getByLabel("รายละเอียดแปลงที่เลือก")).toHaveCount(0);
});

test("terminal auth from membership permission hides protected farm geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, { membershipTerminal: true });
  await page.goto(`/farms/${farm.id}`);

  await expect(page.getByRole("heading", { name: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
  await expect(page.getByRole("status", { name: "บัญชีที่กำลังใช้งาน บัญชีของฉัน" })).toBeVisible();
  await expect(page.getByRole("status", { name: `บัญชีที่กำลังใช้งาน ${user.display_name}` })).toHaveCount(0);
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
  await expect(inspector.getByText("หลักฐาน Sentinel-2 จริงที่เก็บไว้ล่วงหน้า")).toBeVisible();
  await expect(inspector.getByText("ข้อมูลจริง · เก็บไว้ล่วงหน้า")).toBeVisible();
  await expect(inspector.getByText("Sentinel-2 Level-2A · ข้อมูลจริงที่เก็บไว้ล่วงหน้า")).toBeVisible();
  await expect(inspector.getByText("รหัส Sentinel-2 ต้นทาง")).toBeVisible();
  await expect(inspector.getByRole("button", { name: "ตรวจสอบภาพดาวเทียมล่าสุด" })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ดูภาพสีจริงของแปลง" })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "ดูสรุป NDVI" })).toHaveCount(0);
  await expect(inspector).toContainText("ไม่ใช่ขอบเขตกรรมสิทธิ์หรือข้อมูลเจ้าของที่ดิน");
  expect(providerRequests).toEqual([]);
});
