import { expect, test, type Page, type Route } from "@playwright/test";
import archive from "../../apps/web/public/product/mae-hia/manifest.json";
import type { Farm, FarmInspectionOverviewItem, NdviGuidance, FieldBoundary, FieldChange, Observation, ObservationNdviSummary, ObservationRaster, User } from "../../apps/web/lib/types";

const analysisVersion = "agriscope-ndvi-summary-v1+agriscope-ndvi-raster-v1";
const field: FieldBoundary = {
  id: "00000000-0000-0000-0000-000000000031",
  farm_id: "00000000-0000-0000-0000-000000000020",
  organization_id: "00000000-0000-0000-0000-000000000010",
  name: "A02",
  geometry: {
    type: "Polygon",
    coordinates: [[[98.98, 18.79], [98.99, 18.79], [98.99, 18.8], [98.98, 18.8], [98.98, 18.79]]]
  },
  area_sqm: "5440",
  area_rai: "3.40",
  status: "active",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z"
};

const farm: Farm = {
  id: field.farm_id,
  organization_id: field.organization_id,
  name: "สวนเหนือ",
  province: "เชียงใหม่",
  status: "active",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z"
};

const user: User = {
  id: "00000000-0000-0000-0000-000000000001",
  email: "owner@example.test",
  display_name: "สมชาย"
};

const userB: User = {
  id: "00000000-0000-0000-0000-000000000002",
  email: "owner-b@example.test",
  display_name: "สุดา"
};

const geometryHash = "a".repeat(64);
const before: Observation = {
  observation_id: "00000000-0000-0000-0000-000000000041",
  field_id: field.id,
  acquired_at: "2026-08-17T03:00:00Z",
  cloud_percent: 2,
  source: "Sentinel-2",
  status: "USABLE",
  imagery_available: true,
  geometry_hash: geometryHash,
  analysis_eligible: true,
  analysis_ready: true,
  comparison_eligible: true
};

const after: Observation = {
  observation_id: "00000000-0000-0000-0000-000000000042",
  field_id: field.id,
  acquired_at: "2026-08-22T03:00:00Z",
  cloud_percent: 6,
  source: "Sentinel-2",
  status: "USABLE",
  imagery_available: true,
  geometry_hash: geometryHash,
  analysis_eligible: true,
  analysis_ready: false,
  comparison_eligible: true
};

const poorQuality: Observation = {
  observation_id: "00000000-0000-0000-0000-000000000043",
  field_id: field.id,
  acquired_at: "2026-08-25T03:00:00Z",
  cloud_percent: 84,
  source: "Sentinel-2",
  status: "POOR_QUALITY",
  imagery_available: true,
  geometry_hash: geometryHash,
  analysis_eligible: false,
  analysis_ready: false,
  comparison_eligible: false
};

const legacy: Observation = {
  observation_id: "00000000-0000-0000-0000-000000000044",
  field_id: field.id,
  acquired_at: "2026-08-26T03:00:00Z",
  cloud_percent: 5,
  source: "Sentinel-2",
  status: "USABLE",
  imagery_available: true,
  geometry_hash: null,
  analysis_eligible: false,
  analysis_ready: false,
  comparison_eligible: false
};

const unavailable: Observation = {
  observation_id: "00000000-0000-0000-0000-000000000045",
  field_id: field.id,
  acquired_at: "2026-08-27T03:00:00Z",
  cloud_percent: null,
  source: "Sentinel-2",
  status: "UNAVAILABLE",
  imagery_available: false,
  geometry_hash: null,
  analysis_eligible: false,
  analysis_ready: false,
  comparison_eligible: false
};

const previewPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAS0lEQVR4nGMU0RD5zzCAgGkgLR91wKgDRh0w6oBRBwwKB7CQo+nN9ddYxUU0RUk2a8BDYNQBow5gHG2SjTpg1AGjDhh1wKgDBtoBANapBd8qNoQFAAAAAElFTkSuQmCC",
  "base64"
);

const ndviSummary = (observation: Observation): ObservationNdviSummary => ({
  observation_id: observation.observation_id,
  field_id: field.id,
  acquired_at: observation.acquired_at,
  algorithm_version: analysisVersion,
  geometry_hash: geometryHash,
  analysis_eligible: true,
  analysis_ready: true,
  assessable: true,
  ndvi_mean: observation.observation_id === before.observation_id ? 0.75 : 0.62,
  ndvi_min: 0.45,
  ndvi_max: 0.75,
  ndvi_stddev: 0.08,
  sample_count: 100,
  valid_sample_count: 90,
  valid_pixel_ratio: 0.9,
  guidance: null
});

const raster = (observation: Observation, bounds: ObservationRaster["bounds"] = [98.98, 18.79, 98.99, 18.8]): ObservationRaster => ({
  observation_id: observation.observation_id,
  field_id: field.id,
  acquired_at: observation.acquired_at,
  algorithm_version: analysisVersion,
  geometry_hash: geometryHash,
  crs: "EPSG:4326",
  bounds,
  width: 32,
  height: 32,
  nodata: -9999,
  value_min: 0.45,
  value_max: 0.75,
  valid_pixel_ratio: 0.9,
  image_url: `/api/v1/fields/${field.id}/observations/${observation.observation_id}/ndvi-raster/image`
});

const change: FieldChange = {
  field_id: field.id,
  before_observation_id: before.observation_id,
  after_observation_id: after.observation_id,
  algorithm_version: analysisVersion,
  geometry_hash: geometryHash,
  before_observation_ndvi_mean: 0.75,
  after_observation_ndvi_mean: 0.62,
  before_ndvi: 0.75,
  after_ndvi: 0.62,
  ndvi_delta: -0.13,
  changed_area_sqm: 820,
  changed_area_rai: 0.5125,
  threshold: -0.1,
  highlight_semantics: "NDVI_DECREASE_AT_OR_BELOW_THRESHOLD",
  status: "USABLE",
  support: {
    common_valid_pixel_count: 90,
    field_grid_pixel_count: 100,
    common_support_ratio: 0.9,
    minimum_required_ratio: 0.4,
    policy_version: "common-field-grid-v1-provisional",
    denominator: "FIELD_GRID_PIXEL_CENTERS",
    reason: "SUFFICIENT_COMMON_SUPPORT"
  },
  geometry: {
    type: "MultiPolygon",
    coordinates: [[
      [[98.9842, 18.7942], [98.9858, 18.7942], [98.9858, 18.7958], [98.9842, 18.7958], [98.9842, 18.7942]],
      [[98.9847, 18.7947], [98.9847, 18.7953], [98.9853, 18.7953], [98.9853, 18.7947], [98.9847, 18.7947]]
    ]]
  }
,
  guidance: null
};

const notAssessable: FieldChange = {
  ...change,
  before_ndvi: null,
  after_ndvi: null,
  ndvi_delta: null,
  changed_area_sqm: null,
  changed_area_rai: null,
  status: "NOT_ASSESSABLE",
  support: {
    ...change.support,
    common_valid_pixel_count: 20,
    common_support_ratio: 0.2,
    reason: "BELOW_MINIMUM_COMMON_SUPPORT"
  },
  geometry: null
};

const increasedNoDecreaseArea: FieldChange = {
  ...change,
  before_observation_ndvi_mean: 0.61,
  after_observation_ndvi_mean: 0.65,
  before_ndvi: 0.61,
  after_ndvi: 0.65,
  ndvi_delta: 0.04,
  changed_area_sqm: 0,
  changed_area_rai: 0,
  geometry: { type: "MultiPolygon", coordinates: [] }
};

const smallMeasuredDecrease: FieldChange = {
  ...change,
  changed_area_sqm: 1,
  changed_area_rai: 0,
  geometry: change.geometry
};

const malformedUsableChange: FieldChange = {
  ...change,
  ndvi_delta: null,
  changed_area_sqm: null,
  changed_area_rai: null,
  geometry: null
};

type ErrorResponse = { status: number; code: string; message: string };
type Operation = "preview" | "ndvi-summary" | "ndvi-raster" | "ndvi-raster/image";

type MockOptions = {
  observations?: Observation[];
  rasterBounds?: ObservationRaster["bounds"];
  summaryStats?: Record<string, Partial<Pick<ObservationNdviSummary, "ndvi_mean" | "ndvi_min" | "ndvi_max" | "ndvi_stddev" | "guidance">>>;
  requestGates?: Map<string, Promise<void>>;
  summaryErrors?: Record<string, ErrorResponse>;
  previewBounds?: string | null;
  previewErrors?: Record<string, ErrorResponse>;
  changeResponse?: FieldChange | ErrorResponse;
  changeGate?: Promise<void>;
  overview?: () => Partial<FarmInspectionOverviewItem>;
  userResponse?: () => User;
  fieldResponse?: () => FieldBoundary | ErrorResponse;
  /** What the summary and raster answers claim to be about, for identity checks. */
  tamper?: Partial<ObservationNdviSummary & ObservationRaster>;
  imageError?: () => boolean;
  onLogin?: () => void;
};

const measuredOverview: FarmInspectionOverviewItem = {
  field_id: field.id, status: "MEASURED", needs_inspection: false,
  latest_observation_id: after.observation_id, latest_acquired_at: after.acquired_at, latest_ndvi_mean: 0.62,
  previous_observation_id: before.observation_id, previous_acquired_at: before.acquired_at, previous_ndvi_mean: 0.75,
  ndvi_delta: -0.13, direction: "decreased", changed_area_rai: 0.5125, common_support_ratio: 0.9,
  visited_at: null, level_guidance: null, change_guidance: null
};
const flagged = () => ({ status: "NEEDS_INSPECTION", needs_inspection: true } as const);

// A 600 m frame around the field, in the server's six-decimal header format.
const PREVIEW_BOUNDS = "98.982158,18.792286,98.987842,18.797714";

function requestGateKey(observationId: string, operation: Operation) {
  return `${observationId}:${operation}`;
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function apiError(route: Route, response: ErrorResponse) {
  return json(route, { error: { code: response.code, message: response.message } }, response.status);
}

function isErrorResponse(value: unknown): value is ErrorResponse {
  return typeof value === "object" && value !== null && "status" in value && "code" in value;
}

async function mockFieldWorkspace(page: Page, options: MockOptions = {}) {
  const calls = {
    preview: {} as Record<string, number>,
    summary: {} as Record<string, number>,
    raster: {} as Record<string, number>,
    image: {} as Record<string, number>,
    change: 0,
    overview: 0,
    login: 0
  };
  await page.route("https://tiles.openfreemap.org/**", async (route) => {
    return json(route, { version: 8, sources: {}, layers: [] });
  });
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/v1/auth/me") return json(route, options.userResponse?.() ?? user);
    if (path === "/api/v1/auth/login") {
      calls.login += 1;
      options.onLogin?.();
      return route.fulfill({ status: 204, body: "" });
    }
    if (path === "/api/v1/auth/csrf") return json(route, { csrf_token: "e2e-csrf" });
    const owner = (options.userResponse?.() ?? user).id === user.id;
    if (path === "/api/v1/farms") return json(route, owner ? [farm] : []);
    if (path === "/api/v1/organizations") return json(route, [{ id: farm.organization_id, name: "สหกรณ์", slug: "coop", status: "active" }]);
    if (path === `/api/v1/organizations/${farm.organization_id}/members`) {
      return json(route, [{ id: "member-1", user_id: (options.userResponse?.() ?? user).id, role: "organization_owner", status: "active" }]);
    }
    if (owner && path === `/api/v1/farms/${farm.id}`) return json(route, farm);
    if (owner && path === `/api/v1/farms/${farm.id}/fields`) return json(route, [options.fieldResponse?.() ?? field]);
    if (owner && path === `/api/v1/farms/${farm.id}/inspection-overview`) {
      calls.overview += 1;
      return json(route, [{ ...measuredOverview, ...options.overview?.() }]);
    }
    if (path === `/api/v1/fields/${field.id}/satellite/latest`) {
      return json(route, { field_id: field.id, status: "not_searched", acquisition: null, searched_at: null, message_th: "ยังไม่มีผลการค้นหาดาวเทียมที่บันทึกไว้" });
    }
    if (path === `/api/v1/fields/${field.id}`) {
      const response = options.fieldResponse?.() ?? field;
      return isErrorResponse(response) ? apiError(route, response) : json(route, response);
    }
    if (path === `/api/v1/fields/${field.id}/observations`) {
      return json(route, options.observations ?? [poorQuality, after, before, legacy, unavailable]);
    }
    const observationMatch = path.match(new RegExp(`/observations/([^/]+)/(preview|ndvi-summary|ndvi-raster(?:/image)?)$`));
    if (observationMatch) {
      const observationId = observationMatch[1];
      const operation = observationMatch[2] as Operation;
      const gate = options.requestGates?.get(requestGateKey(observationId, operation));
      if (operation === "preview") calls.preview[observationId] = (calls.preview[observationId] ?? 0) + 1;
      if (operation === "ndvi-summary") calls.summary[observationId] = (calls.summary[observationId] ?? 0) + 1;
      if (operation === "ndvi-raster") calls.raster[observationId] = (calls.raster[observationId] ?? 0) + 1;
      if (operation === "ndvi-raster/image") calls.image[observationId] = (calls.image[observationId] ?? 0) + 1;
      if (gate) await gate;
      if (operation === "preview") {
        const error = options.previewErrors?.[observationId];
        if (error) return apiError(route, error);
        return route.fulfill({
          status: 200,
          contentType: "image/png",
          body: previewPng,
          headers: options.previewBounds === null
            ? {}
            : { "X-Preview-Bounds": options.previewBounds ?? PREVIEW_BOUNDS, "Access-Control-Expose-Headers": "X-Preview-Bounds" }
        });
      }
      if (operation === "ndvi-raster/image" && options.imageError?.()) return apiError(route, { status: 503, code: "unavailable", message: "raw image detail" });
      if (operation === "ndvi-raster/image") return route.fulfill({ status: 200, contentType: "image/png", body: previewPng });
      if (operation === "ndvi-summary") {
        const error = options.summaryErrors?.[observationId];
        if (error) return apiError(route, error);
        const observation = (options.observations ?? [poorQuality, after, before, legacy, unavailable]).find((item) => item.observation_id === observationId);
        return observation ? json(route, { ...ndviSummary(observation), ...options.summaryStats?.[observationId], ...options.tamper }) : apiError(route, { status: 404, code: "not_found", message: "not found" });
      }
      const observation = (options.observations ?? [poorQuality, after, before, legacy, unavailable]).find((item) => item.observation_id === observationId);
      return observation ? json(route, { ...raster(observation, options.rasterBounds), ...options.tamper }) : apiError(route, { status: 404, code: "not_found", message: "not found" });
    }
    if (path === `/api/v1/fields/${field.id}/change`) {
      calls.change += 1;
      if (options.changeGate) await options.changeGate;
      const response = options.changeResponse ?? change;
      return isErrorResponse(response) ? apiError(route, response) : json(route, response);
    }
    return apiError(route, { status: 404, code: "not_found", message: "not found" });
  });
  return calls;
}

const measuredAfter: Observation = { ...after, analysis_ready: true };
const panel = (page: Page) => page.getByLabel("รายละเอียดแปลงที่เลือก");
const details = (page: Page) => panel(page).locator("details[data-more-details]");
const dates = (page: Page) => details(page).getByRole("group", { name: "เลือกวันที่ของภาพ" });
const dateButton = (page: Page, item: Observation) => dates(page).locator(`[data-observation-id="${item.observation_id}"]`);
const number = (page: Page, label: string) => details(page).locator("dl > div").filter({ hasText: label }).locator("dd");
const drop = (page: Page) => page.getByTestId("ndvi-decrease-area");

/** Old field links lead to the main page with that field open; every test comes in that way. */
async function openField(page: Page) {
  await page.goto(`/fields/${field.id}`);
  await expect(page).toHaveURL(new RegExp(`/farms/${farm.id}\\?field=${field.id}$`));
  await expect(panel(page).getByRole("heading", { level: 2, name: field.name })).toBeVisible();
}

async function openHistory(page: Page) {
  await openField(page);
  await details(page).locator("> summary").click();
}

test("[mocked-api] old links open the main page: field, compare, edit field, edit area and add field", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [measuredAfter, before] });
  await openField(page);
  await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
  await expect(page).toHaveURL(new RegExp(`/farms/${farm.id}\\?field=${field.id}$`));
  await page.goto(`/fields/${field.id}/settings`);
  await expect(page.getByRole("dialog", { name: "แก้ไขแปลง" }).getByLabel("ชื่อแปลง")).toHaveValue(field.name);
  await page.goto(`/farms/${farm.id}/settings`);
  await expect(page.getByRole("dialog", { name: "แก้ไขพื้นที่" }).getByLabel("ชื่อพื้นที่")).toHaveValue(farm.name);
  await page.goto(`/farms/${farm.id}/fields/new`);
  await expect(page).toHaveURL(new RegExp(`/farms/new\\?farm=${farm.id}$`));
  await expect(page.getByLabel("อยู่ในพื้นที่ไหน")).toHaveValue(farm.id);
});

test("[mocked-api] an old link to a field that is gone, or answers as another field, opens nothing", async ({ page }) => {
  let response: FieldBoundary | ErrorResponse = { status: 404, code: "not_found", message: "private field detail" };
  await mockFieldWorkspace(page, { fieldResponse: () => response });
  for (const next of [response, { ...field, id: "00000000-0000-0000-0000-000000000099" }]) {
    response = next;
    await page.goto(`/fields/${field.id}`);
    await expect(page.getByRole("alert").filter({ hasText: "เปิดแปลงนี้ไม่ได้" })).toBeVisible();
    await expect(page.getByRole("link", { name: "ไปแปลงของฉัน" })).toHaveAttribute("href", "/farms");
    await expect(page.getByText("private field detail")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/fields/${field.id}$`));
  }
});

test("[mocked-api] a field to visit shows both dates at once, with the drop only on the latest", async ({ page }) => {
  const calls = await mockFieldWorkspace(page, { observations: [measuredAfter, before], overview: flagged });
  await openField(page);
  await expect(panel(page).getByRole("heading", { name: "ไปดูกลางแปลง" })).toBeVisible();
  const pair = panel(page).getByRole("region", { name: "ภาพเทียบสองวัน" });
  const [first, last] = [pair.getByRole("figure", { name: /^ครั้งก่อน 17 ส\.ค\./ }), pair.getByRole("figure", { name: /^ล่าสุด 22 ส\.ค\./ })];
  for (const figure of [first, last]) {
    const image = figure.locator("image");
    await expect(image).toHaveCount(1);
    // The image covers the raster's own bounds, which here are exactly the field's box.
    const [art, frame] = await Promise.all([image.boundingBox(), figure.getByRole("img").boundingBox()]);
    expect(art!.width).toBeGreaterThan(40);
    expect(art!.x).toBeGreaterThanOrEqual(frame!.x - 1);
    expect(art!.x + art!.width).toBeLessThanOrEqual(frame!.x + frame!.width + 1);
  }
  await expect(first.getByTestId("ndvi-decrease-area")).toHaveCount(0);
  await expect(last.getByTestId("ndvi-decrease-area")).toHaveCount(1);
  // Safari draws nothing when the box is a fraction of a degree wide.
  const box = await last.locator("svg").evaluate((svg: SVGSVGElement) => Math.max(svg.viewBox.baseVal.width, svg.viewBox.baseVal.height));
  expect(box).toBeCloseTo(1000, 0);
  // The two pictures sit side by side and never overlap.
  const [a, b] = await Promise.all([first.boundingBox(), last.boundingBox()]);
  expect(a!.x + a!.width).toBeLessThanOrEqual(b!.x);
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
  await expect(panel(page).getByText("ดาวเทียมไม่รู้สาเหตุ ต้องไปดูด้วยตาเอง")).toBeVisible();
  // Reading saved results is all this page does on its own.
  expect(calls.preview).toEqual({});
  expect(calls.change).toBe(1);
});

test("[mocked-api] a comparison picture loads behind a skeleton, and a failed one says so and can be retried", async ({ page }) => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let broken = true;
  const calls = await mockFieldWorkspace(page, {
    observations: [measuredAfter, before], overview: flagged, imageError: () => broken,
    requestGates: new Map([[requestGateKey(after.observation_id, "ndvi-raster/image"), gate], [requestGateKey(before.observation_id, "ndvi-raster/image"), gate]])
  });
  await openField(page);
  const pair = panel(page).getByRole("region", { name: "ภาพเทียบสองวัน" });
  await expect(pair.getByRole("status")).toHaveCount(2);
  release?.();
  await expect(pair.getByRole("alert")).toHaveText(["โหลดภาพไม่สำเร็จ", "โหลดภาพไม่สำเร็จ"]);
  await expect(pair.locator("image")).toHaveCount(0);
  await expect(page.getByText("raw image detail")).toHaveCount(0);
  broken = false;
  await pair.getByRole("button", { name: "ลองโหลดภาพอีกครั้ง" }).click();
  await expect(pair.locator("image")).toHaveCount(2);
  expect(calls.image).toEqual({ [before.observation_id]: 2, [after.observation_id]: 2 });
});

test("[mocked-api] an unmeasured date waits for a press, then is measured once", async ({ page }) => {
  const calls = await mockFieldWorkspace(page);
  await openField(page);
  // Nothing is read until the person opens the history.
  await expect(details(page)).not.toHaveAttribute("open");
  await page.waitForTimeout(300);
  expect(calls.summary).toEqual({});
  await details(page).locator("> summary").click();

  await expect(dates(page).getByRole("button")).toHaveText([/27 ส\.ค\..*ใช้ไม่ได้/, /26 ส\.ค\..*ใช้ไม่ได้/, /25 ส\.ค\..*เมฆมาก/, /22 ส\.ค\..*ยังไม่ได้วัด/, /17 ส\.ค\..*วัดแล้ว/]);
  await expect(dateButton(page, after)).toHaveAttribute("aria-pressed", "true");
  await expect(details(page).getByText("ยังไม่ได้วัดภาพนี้")).toBeVisible();
  await page.waitForTimeout(300);
  expect(calls.summary[after.observation_id] ?? 0).toBe(0);
  expect(calls.change).toBe(0);

  await details(page).getByRole("button", { name: "วัดความเขียวของภาพนี้" }).click();
  await expect(number(page, "ค่าความเขียว")).toHaveText("0.62");
  await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("\u22120.13");
  await expect(number(page, "ส่วนที่เขียวน้อยลง")).toHaveText("0.51 ไร่");
  await expect(number(page, "ขนาดแปลง")).toHaveText("3.4 ไร่");
  await expect(dateButton(page, after)).toContainText("วัดแล้ว");
  // The first measurement can change the answer above, so that is read again.
  await expect.poll(() => calls.overview).toBeGreaterThan(1);
  await dateButton(page, before).click();
  await expect(number(page, "ค่าความเขียว")).toHaveText("0.75");
  await dateButton(page, after).click();
  await expect(number(page, "ค่าความเขียว")).toHaveText("0.62");
  expect([calls.summary[after.observation_id], calls.raster[after.observation_id], calls.image[after.observation_id], calls.change]).toEqual([1, 1, 1, 1]);
});

test("[mocked-api] dates that cannot be measured say why and ask for nothing", async ({ page }) => {
  const calls = await mockFieldWorkspace(page);
  await openHistory(page);
  for (const [item, reason] of [
    [poorQuality, "ภาพ 25 ส.ค. มีเมฆมาก (84%) จึงวัดความเขียวไม่ได้"],
    [legacy, "ภาพ 26 ส.ค. ใช้วัดความเขียวไม่ได้"],
    [unavailable, "ภาพ 27 ส.ค. ยังไม่พร้อมใช้"]
  ] as const) {
    await dateButton(page, item).click();
    await expect(details(page).getByText(reason)).toBeVisible();
    await expect(number(page, "ค่าความเขียว")).toHaveCount(0);
    await expect(details(page).locator("image")).toHaveCount(0);
    expect(calls.summary[item.observation_id] ?? 0).toBe(0);
    expect(calls.raster[item.observation_id] ?? 0).toBe(0);
    expect(calls.preview[item.observation_id] ?? 0).toBe(0);
  }
});

for (const [name, code, message] of [
  ["a failed measurement", "satellite_insufficient_quality", "ภาพวันนี้เห็นแปลงไม่ชัด"],
  ["a used-up daily quota", "provider_quota_exhausted", "ใช้โควต้าประมวลผลภาพดาวเทียมของวันนี้ครบแล้ว"]
] as const) {
  test(`[mocked-api] ${name} says so, shows no numbers and leaves other dates usable`, async ({ page }) => {
    const calls = await mockFieldWorkspace(page, {
      observations: [after, before],
      summaryErrors: { [after.observation_id]: { status: 422, code, message: "current attempt failed" } }
    });
    await openHistory(page);
    await details(page).getByRole("button", { name: "วัดความเขียวของภาพนี้" }).click();
    await expect(details(page).getByText(message)).toBeVisible();
    // Trying an unclear image again gives the same answer, so nothing offers to.
    await expect(details(page).getByRole("alert")).toHaveCount(code === "satellite_insufficient_quality" ? 0 : 1);
    await expect(number(page, "ค่าความเขียว")).toHaveText("—");
    await expect(page.getByText("current attempt failed")).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(calls.summary[after.observation_id]).toBe(1);
    await dateButton(page, before).click();
    await expect(number(page, "ค่าความเขียว")).toHaveText("0.75");
  });
}

test("[mocked-api] picking date B never shows date A's numbers or comparison while B is loading", async ({ page }) => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  // An older date that nothing has read yet, so its answers can be held back.
  const oldest: Observation = { ...before, observation_id: "00000000-0000-0000-0000-000000000040", acquired_at: "2026-08-12T03:00:00Z" };
  const calls = await mockFieldWorkspace(page, {
    observations: [measuredAfter, before, oldest],
    summaryStats: { [oldest.observation_id]: { ndvi_mean: 0.31 } },
    requestGates: new Map([[requestGateKey(oldest.observation_id, "ndvi-summary"), gate]])
  });
  await openHistory(page);
  await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("\u22120.13");
  await page.evaluate((id) => {
    const scope = window as typeof window & { __leaks?: string[] };
    scope.__leaks = [];
    new MutationObserver(() => {
      if (!document.querySelector(`[data-observation-id="${id}"][aria-pressed="true"]`)) return;
      const text = document.querySelector("details[data-more-details] dl")?.textContent ?? "";
      if (/0\.62|0\.13|0\.51/.test(text)) scope.__leaks?.push(text);
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  }, oldest.observation_id);
  await dateButton(page, oldest).click();
  await expect.poll(() => calls.summary[oldest.observation_id]).toBe(1);
  await expect(number(page, "ค่าความเขียว")).toHaveText("—");
  await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("—");
  await expect(drop(page)).toHaveCount(0);
  release?.();
  await expect(number(page, "ค่าความเขียว")).toHaveText("0.31");
  await expect(details(page).getByText("ไม่มีภาพก่อนหน้านี้ให้เทียบ")).toBeVisible();
  expect(await page.evaluate(() => (window as typeof window & { __leaks?: string[] }).__leaks)).toEqual([]);
});

test("[mocked-api] late answers for date A cannot overwrite date B", async ({ page }) => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls = await mockFieldWorkspace(page, {
    observations: [measuredAfter, before],
    requestGates: new Map([[requestGateKey(after.observation_id, "ndvi-summary"), gate]])
  });
  await openHistory(page);
  await expect.poll(() => calls.summary[after.observation_id]).toBe(1);
  await dateButton(page, before).click();
  await expect(number(page, "ค่าความเขียว")).toHaveText("0.75");
  release?.();
  await page.waitForTimeout(400);
  await expect(dateButton(page, before)).toHaveAttribute("aria-pressed", "true");
  await expect(number(page, "ค่าความเขียว")).toHaveText("0.75");
  await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("—");
});

test("[mocked-api] a failed comparison is an error, not a zero, and can be retried", async ({ page }) => {
  const options: MockOptions = {
    observations: [measuredAfter, before],
    changeResponse: { status: 503, code: "satellite_temporarily_unavailable", message: "raw change detail" }
  };
  const calls = await mockFieldWorkspace(page, options);
  await openHistory(page);
  await expect(details(page).getByRole("alert").filter({ hasText: "โหลดผลเทียบไม่สำเร็จ" })).toBeVisible();
  await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("—");
  await expect(page.getByText("raw change detail")).toHaveCount(0);
  options.changeResponse = change;
  await details(page).getByRole("button", { name: "ลองโหลดอีกครั้ง" }).click();
  await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("\u22120.13");
  expect(calls.change).toBe(2);
});

for (const [name, response] of [
  ["not-assessable", notAssessable],
  ["malformed", malformedUsableChange],
  ["for another pair of dates", { ...change, before_observation_id: legacy.observation_id }],
  ["for another field", { ...change, field_id: "00000000-0000-0000-0000-000000000099" }]
] as const) {
  test(`[mocked-api] a comparison that is ${name} never reads as unchanged or as zero area`, async ({ page }) => {
    await mockFieldWorkspace(page, { observations: [measuredAfter, before], changeResponse: response });
    await openHistory(page);
    await expect(details(page).getByText("ภาพสองวันนี้ยังเทียบกันไม่ได้")).toBeVisible();
    await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("—");
    await expect(number(page, "ส่วนที่เขียวน้อยลง")).toHaveText("—");
    await expect(drop(page)).toHaveCount(0);
    await expect(details(page)).not.toContainText(/ปกติ|ไม่มีส่วนไหน/);
  });
}

for (const [name, response, delta, area] of [
  ["a rise with no drop", increasedNoDecreaseArea, "+0.04", "ไม่มี"],
  ["a very small drop", smallMeasuredDecrease, "\u22120.13", "ไม่ถึง 0.01 ไร่"],
  // The server compares only what both dates measured; it wins over the two field means (0.75 to 0.62).
  ["the common-area result", { ...increasedNoDecreaseArea, ndvi_delta: 0.05 }, "+0.05", "ไม่มี"],
  ["a change too small for two decimals", { ...increasedNoDecreaseArea, ndvi_delta: -0.002 }, "\u22120.002", "ไม่มี"],
  ["no change", { ...increasedNoDecreaseArea, ndvi_delta: 0 }, "0.000", "ไม่มี"],
  ["a change that rounds to nothing", { ...increasedNoDecreaseArea, ndvi_delta: -0.0003 }, "0.000", "ไม่มี"]
] as const) {
  test(`[mocked-api] ${name} is written as ${delta} and ${area}`, async ({ page }) => {
    await mockFieldWorkspace(page, { observations: [measuredAfter, before], changeResponse: response });
    await openHistory(page);
    await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText(delta);
    await expect(number(page, "ส่วนที่เขียวน้อยลง")).toHaveText(area);
  });
}

test("[mocked-api] a single image says there is nothing to compare with", async ({ page }) => {
  const calls = await mockFieldWorkspace(page, {
    observations: [measuredAfter],
    overview: () => ({ status: "FIRST_OBSERVATION", previous_observation_id: null, previous_acquired_at: null, previous_ndvi_mean: null, ndvi_delta: null, direction: null, changed_area_rai: null })
  });
  await openHistory(page);
  await expect(panel(page).getByRole("region", { name: "สรุปแปลงนี้" })).toContainText(/วัดจากภาพ 22 ส\.ค\.\s*รออีกภาพมาเทียบ/);
  await expect(details(page).getByText("ไม่มีภาพก่อนหน้านี้ให้เทียบ")).toBeVisible();
  await expect(number(page, "ค่าความเขียว")).toHaveText("0.62");
  await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("—");
  expect(calls.change).toBe(0);
});

test("[mocked-api] the numbers explain the value but never give advice against the answer above", async ({ page }) => {
  const guidance: NdviGuidance = {
    code: "HIGH", tone: "positive", title: "พืชเขียวดี", meaning: "พืชเขียวและคลุมดินได้ดี",
    actions: ["ดูแลตามปกติ"], caution: "ดาวเทียมบอกได้แค่ความเขียว ไม่บอกสาเหตุ", policy_version: "agriscope-ndvi-guidance-v1"
  };
  await mockFieldWorkspace(page, {
    observations: [measuredAfter, before], overview: flagged,
    summaryStats: { [after.observation_id]: { guidance } }
  });
  await openHistory(page);
  await expect(details(page).getByText(/^ค่านี้แปลว่าพืชเขียวดี/)).toBeVisible();
  await expect(panel(page)).not.toContainText("ดูแลตามปกติ");
  // The pair is already shown above, so opening the history does not repeat it.
  await expect(panel(page).locator("image")).toHaveCount(2);
});

test.describe("archived sample on a device far from Thailand", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("[mocked-api] archived photos keep their UTC date, year and credit, and ask no provider", async ({ page }) => {
    const cached = { imagery_available: true, source: "Sentinel-2 · เก็บไว้ล่วงหน้า", analysis_ready: true };
    const first = { ...before, ...cached, acquired_at: "2025-02-02T03:48:59.024Z" };
    const second = { ...after, ...cached, acquired_at: "2025-02-12T03:47:59.024Z" };
    const calls = await mockFieldWorkspace(page, {
      fieldResponse: () => ({ ...field, geometry: archive.geometry } as FieldBoundary),
      observations: [second, first], changeResponse: increasedNoDecreaseArea,
      overview: () => ({ latest_acquired_at: second.acquired_at, previous_acquired_at: first.acquired_at })
    });
    await openHistory(page);
    await expect(dates(page).locator("strong")).toHaveText(["12 ก.พ. 2568", "2 ก.พ. 2568"]);
    await expect(details(page).locator("[data-shot-state] figcaption")).toHaveText(["ก่อนหน้า · 2 ก.พ. 2568", "วันที่เลือก · 12 ก.พ. 2568"]);
    await expect(details(page)).toContainText("1 จุด = 10 ม. · Contains modified Copernicus Sentinel data (2025)");
    for (const image of await details(page).locator("[data-shot-state] img").all()) {
      await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(112);
    }
    await expect(page.getByText(/11 ก\.พ\.|(?<!\d)1 ก\.พ\./)).toHaveCount(0);
    expect(calls.preview).toEqual({});
  });
});

test("[mocked-api] real photos load only when asked, sit under the field's own outline and explain a failed date", async ({ page }) => {
  const options: MockOptions = {
    observations: [measuredAfter, before],
    previewBounds: "98.980000,18.780000,99.010000,18.809000",
    previewErrors: { [after.observation_id]: { status: 429, code: "rate_limited", message: "slow down" } }
  };
  const calls = await mockFieldWorkspace(page, options);
  await openHistory(page);
  await expect(number(page, "ต่างจากครั้งก่อน")).toHaveText("\u22120.13");
  await page.waitForTimeout(300);
  expect(calls.preview).toEqual({});

  await details(page).getByRole("button", { name: "ดูภาพถ่ายจริงของสองวันนี้" }).click();
  await expect(details(page).getByRole("img", { name: /ภาพดาวเทียมสีจริง.*ก่อนหน้า · 17 ส\.ค\./ })).toBeVisible();
  await expect(details(page).getByRole("alert")).toHaveText("ขอภาพบ่อยเกินไป ลองใหม่อีกสักครู่");
  expect(calls.preview).toEqual({ [before.observation_id]: 1, [after.observation_id]: 1 });
  // The field's polygon placed by the returned frame: 98.99 is a third of the way across, 18.79 is 65.517% down.
  await expect(details(page).locator("[data-field-outline] path").first()).toHaveAttribute("d", "M0.000 65.517L33.333 65.517L33.333 31.034L0.000 31.034L0.000 65.517Z");
  options.previewErrors = {};
  await details(page).getByRole("button", { name: "ลองโหลดภาพอีกครั้ง" }).click();
  await expect(details(page).getByRole("img", { name: /วันที่เลือก · 22 ส\.ค\./ })).toBeVisible();
  await expect(details(page)).toContainText("Contains modified Copernicus Sentinel data");
  const asked = { ...calls.preview };

  // A background refresh, and coming back to this pair, never ask the provider by themselves.
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(500);
  expect(calls.preview).toEqual(asked);
});

test("[mocked-api] a real photo without a valid frame is not shown at all", async ({ page }) => {
  for (const previewBounds of [null, "99.010000,18.780000,98.980000,18.809000"]) {
    await page.unrouteAll({ behavior: "wait" });
    await mockFieldWorkspace(page, { observations: [measuredAfter, before], previewBounds });
    await openHistory(page);
    await details(page).getByRole("button", { name: "ดูภาพถ่ายจริงของสองวันนี้" }).click();
    await expect(details(page).getByRole("alert")).toHaveText(["โหลดภาพไม่สำเร็จ", "โหลดภาพไม่สำเร็จ"]);
    await expect(details(page).locator("[data-field-outline]")).toHaveCount(0);
  }
});

test("[mocked-api] demo data without real photos says so and offers no retry", async ({ page }) => {
  const none = { status: 422, code: "demo_preview_unavailable", message: "synthetic" };
  await mockFieldWorkspace(page, { observations: [measuredAfter, before], previewErrors: { [before.observation_id]: none, [after.observation_id]: none } });
  await openHistory(page);
  await details(page).getByRole("button", { name: "ดูภาพถ่ายจริงของสองวันนี้" }).click();
  await expect(details(page).getByText("ข้อมูลตัวอย่างนี้ไม่มีภาพสีจริง")).toBeVisible();
  await expect(details(page).getByRole("button", { name: "ลองโหลดภาพอีกครั้ง" })).toHaveCount(0);
  await expect(details(page)).not.toContainText("Copernicus");
});

test("[mocked-api] an empty history says so and offers no date search", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [] });
  await openHistory(page);
  await expect(details(page).getByText("ยังไม่มีภาพของแปลงนี้", { exact: true })).toBeVisible();
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
  await expect(details(page).locator("image")).toHaveCount(0);
});

for (const [name, options, act] of [
  ["a measurement", { summaryErrors: { [after.observation_id]: { status: 401, code: "invalid_refresh_token", message: "private auth detail" } } }, null],
  ["a real photo", { previewErrors: { [after.observation_id]: { status: 401, code: "invalid_refresh_token", message: "private auth detail" } } }, "ดูภาพถ่ายจริงของสองวันนี้"]
] as const) {
  test(`[mocked-api] a session that ends on ${name} hides the field`, async ({ page }) => {
    await mockFieldWorkspace(page, { observations: [measuredAfter, before], ...options });
    await openHistory(page);
    if (act) await details(page).getByRole("button", { name: act }).click();
    await expect(page.getByRole("heading", { name: "กรุณาเข้าสู่ระบบ" })).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByLabel("Field map")).toHaveCount(0);
    await expect(page.getByText(field.name, { exact: true })).toHaveCount(0);
    await expect(page.getByText("private auth detail")).toHaveCount(0);
  });
}

test("[mocked-api] switching accounts in one document drops the first account's pending work", async ({ page, isMobile }) => {
  let principal: "a" | "b" = "a";
  let release: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const calls = await mockFieldWorkspace(page, {
    observations: [measuredAfter],
    requestGates: new Map([[requestGateKey(after.observation_id, "ndvi-summary"), pending]]),
    userResponse: () => principal === "a" ? user : userB,
    fieldResponse: () => principal === "a" ? field : { status: 404, code: "not_found", message: "private principal detail" },
    onLogin: () => { principal = "b"; }
  });
  await page.route("http://localhost:8000/api/v1/auth/logout", (route) => route.fulfill({ status: 204 }));
  await openHistory(page);
  await expect.poll(() => calls.summary[after.observation_id]).toBe(1);
  if (isMobile) await page.locator('button[aria-controls="field-list"]').click();
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL(/\/login\?mode=login$/);
  // Text typed before the page is interactive is dropped, so fill again until the sign-in is sent.
  await expect(async () => {
    await page.getByLabel("อีเมล").fill(userB.email, { timeout: 1000 });
    await page.getByLabel("รหัสผ่าน").fill("correct-horse-battery-staple", { timeout: 1000 });
    await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).last().click({ timeout: 1000 });
    await expect.poll(() => calls.login, { timeout: 2000 }).toBe(1);
  }).toPass({ timeout: 10_000 });
  await expect(page).toHaveURL(/\/farms$/);
  release?.();
  await expect(page.getByRole("heading", { name: "วาดแปลงแรก แล้วจะรู้ว่าต้องไปดูไหม" })).toBeVisible();
  await page.waitForTimeout(250);
  await expect(page.getByText(field.name, { exact: true })).toHaveCount(0);
  await expect(page.getByText("0.62", { exact: true })).toHaveCount(0);
  await expect(page.getByText("private principal detail")).toHaveCount(0);
});

test("[mocked-api] answers about another field, date or boundary are refused", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [{ ...measuredAfter, field_id: "00000000-0000-0000-0000-000000000099" }] });
  await openHistory(page);
  await expect(details(page).getByRole("alert").filter({ hasText: "โหลดภาพย้อนหลังไม่สำเร็จ" })).toBeVisible();
  await expect(dates(page)).toHaveCount(0);
  for (const tamper of [
    { field_id: "00000000-0000-0000-0000-000000000099" },
    { observation_id: legacy.observation_id },
    { acquired_at: "2026-08-01T03:00:00Z" },
    { geometry_hash: "b".repeat(64) },
    { algorithm_version: "other" }
  ]) {
    await page.unrouteAll({ behavior: "wait" });
    await mockFieldWorkspace(page, { observations: [measuredAfter, before], tamper });
    await openHistory(page);
    await expect(details(page).getByRole("alert").first()).toHaveText("โหลดภาพไม่สำเร็จ");
    await expect(number(page, "ค่าความเขียว")).toHaveText("—");
    await expect(details(page).locator("image")).toHaveCount(0);
  }
});

test("[mocked-api] the panel folds to its headline to give the map room, and comes back", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [measuredAfter, before], overview: flagged });
  await openField(page);
  const open = await panel(page).boundingBox();
  await page.getByRole("button", { name: "ย่อเพื่อดูแผนที่" }).click();
  await expect(panel(page).getByRole("region", { name: "ภาพเทียบสองวัน" })).toBeHidden();
  await expect(panel(page).getByRole("heading", { level: 2, name: field.name })).toBeVisible();
  await expect.poll(async () => (await panel(page).boundingBox())!.height).toBeLessThan(open!.height / 2);
  const expand = page.getByRole("button", { name: "ขยายรายละเอียด" });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expand.click();
  await expect(panel(page).getByRole("region", { name: "ภาพเทียบสองวัน" })).toBeVisible();
});
