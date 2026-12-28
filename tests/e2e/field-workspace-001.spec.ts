import { expect, test, type Page, type Route } from "@playwright/test";
import archive from "../../apps/web/public/product/mae-hia/manifest.json";
import type { NdviGuidance, FieldBoundary, FieldChange, Observation, ObservationNdviSummary, ObservationRaster, User } from "../../apps/web/lib/types";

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

// Dark fixture with a cyan square exactly at the image center. The corresponding
// change fixture is a ring around the geographic center, so the browser can measure
// real rendered landmark registration instead of trusting data attributes.
const previewPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAS0lEQVR4nGMU0RD5zzCAgGkgLR91wKgDRh0w6oBRBwwKB7CQo+nN9ddYxUU0RUk2a8BDYNQBow5gHG2SjTpg1AGjDhh1wKgDBtoBANapBd8qNoQFAAAAAElFTkSuQmCC",
  "base64"
);

const ndviBeforePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGMQafrwHx9mGBkKAMT2oUH/iZdxAAAAAElFTkSuQmCC",
  "base64"
);

const ndviAfterPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGN4FiD3Hx9mGBkKALVclMFhB9qwAAAAAElFTkSuQmCC",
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
  rasterImages?: Record<string, Buffer>;
  summaryStats?: Record<string, Partial<Pick<ObservationNdviSummary, "ndvi_mean" | "ndvi_min" | "ndvi_max" | "ndvi_stddev" | "guidance">>>;
  requestGates?: Map<string, Promise<void>>;
  summaryErrors?: Record<string, ErrorResponse>;
  previewErrors?: Record<string, ErrorResponse>;
  changeResponse?: FieldChange | ErrorResponse;
  changeGate?: Promise<void>;
  styleError?: () => boolean;
  userResponse?: () => User;
  fieldResponse?: () => FieldBoundary | ErrorResponse;
  onLogin?: () => void;
};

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
    login: 0
  };
  await page.route("https://tiles.openfreemap.org/**", async (route) => {
    if (options.styleError?.()) return json(route, { error: "style unavailable" }, 503);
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
    if (path === "/api/v1/farms") return json(route, []);
    if (path === "/api/v1/organizations") return json(route, []);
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
          headers: { "X-Preview-Bounds": PREVIEW_BOUNDS, "Access-Control-Expose-Headers": "X-Preview-Bounds" }
        });
      }
      if (operation === "ndvi-raster/image") return route.fulfill({ status: 200, contentType: "image/png", body: options.rasterImages?.[observationId] ?? previewPng });
      if (operation === "ndvi-summary") {
        const error = options.summaryErrors?.[observationId];
        if (error) return apiError(route, error);
        const observation = (options.observations ?? [poorQuality, after, before, legacy, unavailable]).find((item) => item.observation_id === observationId);
        return observation ? json(route, { ...ndviSummary(observation), ...options.summaryStats?.[observationId] }) : apiError(route, { status: 404, code: "not_found", message: "not found" });
      }
      const observation = (options.observations ?? [poorQuality, after, before, legacy, unavailable]).find((item) => item.observation_id === observationId);
      return observation ? json(route, raster(observation, options.rasterBounds)) : apiError(route, { status: 404, code: "not_found", message: "not found" });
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

function map(page: Page) {
  return page.locator(`[role="img"][data-field-id="${field.id}"]`);
}

async function captureVisual(page: Page, name: string) {
  const directory = process.env.MAP_VISUAL_ARTIFACT_DIR;
  if (!directory) return;
  await page.screenshot({ path: `${directory}/${test.info().project.name}-${name}.png`, fullPage: true });
}

async function renderedLandmarks(page: Page) {
  return map(page).locator("canvas[data-evidence-canvas='true']").evaluate((canvas) => {
    const context = canvas.getContext("2d");
    if (!context) return { cyan: null, clay: null, cyanCount: 0, clayCount: 0 };
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    let cyanX = 0; let cyanY = 0; let cyanCount = 0;
    let clayX = 0; let clayY = 0; let clayCount = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const r = data[offset]; const g = data[offset + 1]; const b = data[offset + 2]; const a = data[offset + 3];
        if (a > 0 && r < 90 && g > 165 && b > 165) { cyanX += x; cyanY += y; cyanCount += 1; }
        if (a > 0 && r > 135 && r > g * 1.25 && g < 145 && b < 115) { clayX += x; clayY += y; clayCount += 1; }
      }
    }
    return {
      cyan: cyanCount ? { x: cyanX / cyanCount, y: cyanY / cyanCount } : null,
      clay: clayCount ? { x: clayX / clayCount, y: clayY / clayCount } : null,
      cyanCount,
      clayCount
    };
  });
}

function distance(left: { x: number; y: number }, right: { x: number; y: number }) {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

async function renderedPixel(page: Page, horizontalRatio: number) {
  return map(page).locator("canvas[data-evidence-canvas='true']").evaluate((node, ratio) => {
    const canvas = node as HTMLCanvasElement;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("evidence canvas context unavailable");
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(canvas.width * ratio)));
    const y = Math.floor(canvas.height * 0.5);
    const pixel = context.getImageData(x, y, 1, 1).data;
    return [pixel[0], pixel[1], pixel[2], pixel[3]];
  }, horizontalRatio);
}

test("[mocked-api] acquired, eligible, measured, poor-quality, cold-cache, and last-good states stay distinct", async ({ page }) => {
  let releaseSummary: (() => void) | undefined;
  const summaryGate = new Promise<void>((resolve) => { releaseSummary = resolve; });
  const calls = await mockFieldWorkspace(page, {
    requestGates: new Map([[requestGateKey(after.observation_id, "ndvi-summary"), summaryGate]])
  });
  await page.goto(`/fields/${field.id}`);

  await expect(page.getByText("ภาพล่าสุดที่ได้มา").locator("..")).toContainText("27 ส.ค.");
  await expect(page.getByText("ล่าสุดที่พร้อมประเมิน").locator("..")).toContainText("22 ส.ค.");
  await expect(page.getByText("ล่าสุดที่วัด NDVI สำเร็จ").locator("..")).toContainText("17 ส.ค.");

  await page.locator(`[data-observation-id="${legacy.observation_id}"]`).click();
  await expect(page.getByText("ยังยืนยันขอบเขตและแหล่งที่มาของภาพวันที่นี้ไม่ได้ จึงยังประเมิน NDVI ไม่ได้")).toBeVisible();
  await expect(page.getByText("ล่าสุดที่พร้อมประเมิน").locator("..")).toContainText("22 ส.ค.");

  await page.locator(`[data-observation-id="${poorQuality.observation_id}"]`).click();
  await expect(page.getByText("ภาพวันที่เลือกมีเมฆปกคลุมสูง (84%) ยังไม่ใช้คำนวณ NDVI")).toBeVisible();
  await captureVisual(page, "field-poor-quality");
  expect(calls.preview[poorQuality.observation_id] ?? 0).toBe(0);
  expect(calls.summary[poorQuality.observation_id] ?? 0).toBe(0);

  const selectedAfter = page.locator(`[data-observation-id="${after.observation_id}"]`);
  await selectedAfter.click();
  await expect(selectedAfter).toHaveAttribute("data-current", "true");
  await expect(page.getByText("กำลังประเมิน")).toBeVisible();
  await expect.poll(() => calls.summary[after.observation_id]).toBe(1);
  await expect.poll(() => calls.raster[after.observation_id]).toBe(1);
  await expect.poll(() => calls.change).toBe(1);
  releaseSummary?.();
  await expect(page.getByText("0.62", { exact: true })).toBeVisible();
  await expect(page.getByText("ล่าสุดที่วัด NDVI สำเร็จ").locator("..")).toContainText("22 ส.ค.");
  await expect(page.getByText("วัดสำเร็จและบันทึกแล้ว")).toBeVisible();

  const summaryCalls = calls.summary[after.observation_id];
  const rasterCalls = calls.raster[after.observation_id];
  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  await expect.poll(() => calls.image[after.observation_id]).toBe(1);
  await expect(map(page)).toHaveAttribute("data-image-ready", "true");
  await page.getByRole("button", { name: "พื้นที่ NDVI ลดลง" }).click();
  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  expect(calls.summary[after.observation_id]).toBe(summaryCalls);
  expect(calls.raster[after.observation_id]).toBe(rasterCalls);
  expect(calls.image[after.observation_id]).toBe(1);
  await captureVisual(page, "field-ndvi-cold-cache");
});

test("[mocked-api] failed current analysis preserves the last-good measured observation", async ({ page }) => {
  await mockFieldWorkspace(page, {
    observations: [after, before],
    summaryErrors: { [after.observation_id]: { status: 422, code: "satellite_insufficient_quality", message: "current attempt failed" } }
  });
  await page.goto(`/fields/${field.id}`);

  await expect(page.getByText("การประเมินครั้งล่าสุดไม่สำเร็จ")).toBeVisible();
  await expect(page.getByText("ล่าสุดที่วัด NDVI สำเร็จ").locator("..")).toContainText("17 ส.ค.");
  await expect(page.getByText("current attempt failed")).toHaveCount(0);
});

test("[mocked-api] legacy observation never claims analytical readiness and requests no preview", async ({ page }) => {
  const calls = await mockFieldWorkspace(page, { observations: [legacy] });
  await page.goto(`/fields/${field.id}`);

  await expect(page.getByText("ยังยืนยันขอบเขตและแหล่งที่มาของภาพวันที่นี้ไม่ได้ จึงยังประเมิน NDVI ไม่ได้")).toBeVisible();
  await expect(page.getByText("ล่าสุดที่พร้อมประเมิน").locator("..")).toContainText("ยังไม่มี");
  await expect(page.getByText("ล่าสุดที่วัด NDVI สำเร็จ").locator("..")).toContainText("ยังไม่มี");
  await expect(map(page)).toHaveAttribute("data-map-ready", "true");
  expect(calls.preview[legacy.observation_id] ?? 0).toBe(0);
  expect(calls.summary[legacy.observation_id] ?? 0).toBe(0);
  expect(calls.raster[legacy.observation_id] ?? 0).toBe(0);
});

test("[mocked-api] selection transition never exposes fully-loaded A assets or comparison under delayed B", async ({ page }) => {
  let releaseSummary: (() => void) | undefined;
  let releaseRaster: (() => void) | undefined;
  const summaryGate = new Promise<void>((resolve) => { releaseSummary = resolve; });
  const rasterGate = new Promise<void>((resolve) => { releaseRaster = resolve; });
  const calls = await mockFieldWorkspace(page, {
    observations: [after, before],
    requestGates: new Map([
      [requestGateKey(before.observation_id, "ndvi-summary"), summaryGate],
      [requestGateKey(before.observation_id, "ndvi-raster"), rasterGate]
    ])
  });
  await page.goto(`/fields/${field.id}`);
  await expect(page.getByText("0.62", { exact: true })).toBeVisible();
  await expect(page.getByText("↓ 0.13", { exact: true })).toBeVisible();

  await page.evaluate((beforeId) => {
    const scope = window as typeof window & { __agriscopeLeakSnapshots?: string[]; __agriscopeLeakObserver?: MutationObserver };
    scope.__agriscopeLeakSnapshots = [];
    scope.__agriscopeLeakObserver = new MutationObserver(() => {
      const selected = document.querySelector(`[data-observation-id="${beforeId}"][data-current="true"]`);
      if (!selected) return;
      const text = document.body.innerText;
      if (text.includes("0.62") || text.includes("↓ 0.13") || text.includes("0.51 ไร่")) scope.__agriscopeLeakSnapshots?.push(text);
    });
    scope.__agriscopeLeakObserver.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  }, before.observation_id);

  const selectedBefore = page.locator(`[data-observation-id="${before.observation_id}"]`);
  await selectedBefore.click();
  await expect(selectedBefore).toHaveAttribute("data-current", "true");
  await expect.poll(() => calls.summary[before.observation_id]).toBe(1);
  await expect.poll(() => calls.raster[before.observation_id]).toBe(1);
  await expect(page.getByText("0.62", { exact: true })).toHaveCount(0);
  await expect(page.getByText("↓ 0.13", { exact: true })).toHaveCount(0);
  await expect(page.getByText("0.51 ไร่", { exact: true })).toHaveCount(0);
  const transitionLeaks = await page.evaluate(() => (window as typeof window & { __agriscopeLeakSnapshots?: string[] }).__agriscopeLeakSnapshots ?? []);
  expect(transitionLeaks).toEqual([]);

  releaseSummary?.(); releaseRaster?.();
  await expect(page.getByText("0.75", { exact: true })).toBeVisible();
  await page.evaluate(() => (window as typeof window & { __agriscopeLeakObserver?: MutationObserver }).__agriscopeLeakObserver?.disconnect());
});

test("[mocked-api] late A summary, raster, and change responses cannot overwrite B", async ({ page }) => {
  let releaseSummary: (() => void) | undefined;
  let releaseRaster: (() => void) | undefined;
  let releaseChange: (() => void) | undefined;
  const summaryGate = new Promise<void>((resolve) => { releaseSummary = resolve; });
  const rasterGate = new Promise<void>((resolve) => { releaseRaster = resolve; });
  const changeGate = new Promise<void>((resolve) => { releaseChange = resolve; });
  const calls = await mockFieldWorkspace(page, {
    observations: [after, before],
    requestGates: new Map([
      [requestGateKey(after.observation_id, "ndvi-summary"), summaryGate],
      [requestGateKey(after.observation_id, "ndvi-raster"), rasterGate]
    ]),
    changeGate
  });
  await page.goto(`/fields/${field.id}`);
  await expect.poll(() => calls.summary[after.observation_id]).toBe(1);
  await expect.poll(() => calls.raster[after.observation_id]).toBe(1);
  await expect.poll(() => calls.change).toBe(1);

  const selectedBefore = page.locator(`[data-observation-id="${before.observation_id}"]`);
  await selectedBefore.click();
  await expect(selectedBefore).toHaveAttribute("data-current", "true");
  releaseSummary?.(); releaseRaster?.(); releaseChange?.();
  await page.waitForTimeout(250);
  await expect(selectedBefore).toHaveAttribute("data-current", "true");
  await expect(page.getByText("0.62", { exact: true })).toHaveCount(0);
  await expect(page.getByText("↓ 0.13", { exact: true })).toHaveCount(0);
  await expect(map(page)).toHaveAttribute("data-render-key", new RegExp(before.observation_id));
});

test("[mocked-api] trend-first workspace opens measurable decrease evidence first", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before] });
  await page.goto(`/fields/${field.id}`);

  await expect(page.getByRole("button", { name: "พื้นที่ NDVI ลดลง" })).toHaveAttribute("aria-pressed", "true");
  const trend = page.locator('[data-trend-state="INSPECT"]');
  await expect(trend).toContainText("แนวโน้มล่าสุด");
  await expect(trend).toContainText("พบพื้นที่ควรตรวจ");
  await expect(trend).toContainText("0.51 ไร่");
  await expect(page.getByRole("link", { name: "เปรียบเทียบภาพ" })).toBeVisible();
});

test("[mocked-api] trend-first workspace reports measured increase without inventing priority", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: increasedNoDecreaseArea });
  await page.goto(`/fields/${field.id}`);

  const trend = page.locator('[data-trend-state="INCREASED"]');
  await expect(trend).toContainText("NDVI เพิ่มขึ้นจากครั้งก่อน");
  await expect(trend).toContainText("0.04");
  await expect(trend).not.toContainText("พบพื้นที่ควรตรวจ");
});

test("[mocked-api] failed trend request stays distinct from absent evidence and can retry", async ({ page }) => {
  const options: MockOptions = {
    observations: [after, before],
    changeResponse: { status: 503, code: "satellite_temporarily_unavailable", message: "unavailable" }
  };
  const calls = await mockFieldWorkspace(page, options);
  await page.goto(`/fields/${field.id}`);
  await expect(page.locator('[data-trend-state="ERROR"]')).toContainText("โหลดแนวโน้มไม่สำเร็จ");
  await expect(page.locator('[data-trend-state="NO_COMPARISON"]')).toHaveCount(0);
  await captureVisual(page, "field-trend-error");
  options.changeResponse = change;
  await page.getByRole("button", { name: "ลองโหลดแนวโน้มอีกครั้ง" }).click();
  await expect(page.locator('[data-trend-state="INSPECT"]')).toContainText("พบพื้นที่ควรตรวจ");
  expect(calls.change).toBe(2);
});

test("[mocked-api] malformed usable comparison fails closed instead of treating missing values as zero", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: malformedUsableChange });
  await page.goto(`/fields/${field.id}`);

  const trend = page.locator('[data-trend-state="NO_COMPARISON"]');
  await expect(trend).toContainText("ยังสรุปแนวโน้มไม่ได้");
  await expect(trend).toContainText("ข้อมูลไม่ครบ");
  await expect(page.getByText(/^0(?:\.0+)? ไร่$/)).toHaveCount(0);
  await expect(page.getByText("→ 0.00", { exact: true })).toHaveCount(0);
});

test("[mocked-api] not-assessable comparison never renders unchanged or zero changed area", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: notAssessable });
  await page.goto(`/fields/${field.id}`);

  await expect(page.getByRole("button", { name: "พื้นที่ NDVI ลดลง" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-trend-state="NOT_ASSESSABLE"]')).toContainText("ข้อมูลยังไม่พอสำหรับสรุปแนวโน้ม");
  await expect(page.getByText(/พื้นที่ร่วมที่ใช้วัดได้ 20\.0%/)).toBeVisible();
  await expect(page.getByText(/^0(?:\.0+)? ไร่$/)).toHaveCount(0);
  await expect(page.getByText("→ 0.00", { exact: true })).toHaveCount(0);
});

test("[mocked-api] insufficient field change layer is explicit in the first viewport", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: notAssessable });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/fields/${field.id}`);
    const notice = page.locator('[data-change-state="insufficient"]');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("ข้อมูลไม่พอที่จะวัดพื้นที่ลดลง");
    await expect(notice).toContainText("20.0%");
    await expect(page.getByRole("button", { name: "พื้นที่ NDVI ลดลง" })).toHaveAttribute("aria-pressed", "true");
    const canvas = page.getByRole("region", { name: "ภาพวิเคราะห์แปลง" });
    const canvasBox = await canvas.boundingBox();
    const noticeBox = await notice.boundingBox();
    if (!canvasBox || !noticeBox) throw new Error("insufficient change state is not laid over the field map");
    expect(noticeBox.y).toBeGreaterThanOrEqual(canvasBox.y);
    expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(canvasBox.y + canvasBox.height);
    await expect(page.getByText(/^0(?:\.0+)? ไร่$/)).toHaveCount(0);
    await captureVisual(page, `field-change-insufficient-${width}`);
  }
});

test("[mocked-api] measured zero field change is status, not an alert", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: increasedNoDecreaseArea });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/fields/${field.id}`);

  const notice = page.locator('[data-change-state="zero"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("ไม่พบพื้นที่ที่ NDVI ลดลงถึงเกณฑ์");
  // The headline says it all; no technical coverage line under it.
  await expect(notice).not.toContainText("90.0%");
  await expect(notice).toHaveAttribute("role", "status");
});

test("[mocked-api] nonzero small measured area stays a measurable change", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: smallMeasuredDecrease });
  await page.goto(`/fields/${field.id}`);

  await expect(page.locator('[data-trend-state="INSPECT"]')).toContainText("พบพื้นที่ควรตรวจ");
  await expect(page.locator('[data-trend-state="INSPECT"]')).toContainText("<0.01 ไร่");
  await expect(page.locator('[data-change-state="zero"]')).toHaveCount(0);
});

test("[mocked-api] trend-first workspace opens NDVI, not satellite, when no comparable observation exists", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [before] });
  await page.goto(`/fields/${field.id}`);

  await expect(page.getByRole("button", { name: "NDVI", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "ภาพดาวเทียม" })).toHaveCount(0);
  const trend = page.locator('[data-trend-state="NO_COMPARISON"]');
  await expect(trend).toContainText("ยังสรุปแนวโน้มไม่ได้");
  await expect(trend).toContainText("อย่างน้อยสองครั้ง");
});

test("[mocked-api] single observation change layer explains missing comparison without changing the selected mode", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [before] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "พื้นที่ NDVI ลดลง" }).click();

  const notice = page.locator('[data-change-state="insufficient"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("ข้อมูลไม่พอที่จะวัดพื้นที่ลดลง");
  await expect(notice).toContainText("อย่างน้อยสองช่วงเวลา");
  await expect(page.getByRole("button", { name: "พื้นที่ NDVI ลดลง" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("แสดงแผนที่ฐาน · ยังไม่มีภาพถ่ายดาวเทียมสำหรับวันที่เลือก")).toHaveCount(0);
});

test("[mocked-api] mobile trend workspace keeps context compact and controls touch-sized", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockFieldWorkspace(page, { observations: [after, before] });
  await page.goto(`/fields/${field.id}`);

  await expect(page.locator('[data-trend-state="INSPECT"]')).toContainText("พบพื้นที่ควรตรวจ");

  const fieldRail = page.getByRole("heading", { level: 1, name: `แปลง ${field.name}` }).locator("..");
  const canvas = page.getByRole("region", { name: "ภาพวิเคราะห์แปลง" });
  const mode = page.getByRole("button", { name: "พื้นที่ NDVI ลดลง" });
  const timeline = page.locator(`[data-observation-id="${after.observation_id}"]`);

  const railBox = await fieldRail.boundingBox();
  const canvasBox = await canvas.boundingBox();
  const modeBox = await mode.boundingBox();
  const timelineBox = await timeline.boundingBox();

  expect(railBox?.height ?? 999).toBeLessThan(100);
  expect(canvasBox?.height ?? 0).toBeGreaterThanOrEqual(400);
  expect(canvasBox?.y ?? 999).toBeLessThan(180);
  expect(modeBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(timelineBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(page.locator("body")).not.toHaveCSS("overflow-x", "scroll");
});

for (const width of [390, 920]) {
test(`[mocked-api] NDVI compare at ${width}px shows both dates without overlap`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await mockFieldWorkspace(page, { observations: [after, before] });
  await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
  await expect(page.getByRole("heading", { name: "เทียบสองวัน" })).toBeVisible();
  const earlier = page.getByLabel(/^ก่อน /);
  const latest = page.getByLabel(/^ล่าสุด /);
  await expect(earlier.locator("output")).toHaveText("0.75");
  await expect(latest.locator("output")).toHaveText("0.62");
  await expect(page.getByLabel("ผลต่าง NDVI").locator("strong")).toHaveText("\u22120.13");
  const earlierBox = await earlier.boundingBox();
  const latestBox = await latest.boundingBox();
  if (!earlierBox || !latestBox) throw new Error("NDVI panels missing");
  expect(earlierBox.x + earlierBox.width).toBeLessThanOrEqual(width);
  expect(latestBox.x + latestBox.width).toBeLessThanOrEqual(width);
  const overlap = earlierBox.x < latestBox.x + latestBox.width && latestBox.x < earlierBox.x + earlierBox.width
    && earlierBox.y < latestBox.y + latestBox.height && latestBox.y < earlierBox.y + earlierBox.height;
  expect(overlap).toBe(false);
  // Both dates share one row, on phones too, so they are seen together.
  expect(Math.abs(earlierBox.y - latestBox.y)).toBeLessThanOrEqual(1);
  await captureVisual(page, `field-compare-layout-${width}`);
});
}

test("[mocked-api] non-uniform NDVI rasters are drawn in both panels without true-colour previews", async ({ page }) => {
  const rasterBefore = { ...before, imagery_available: false, source: "ข้อมูลสาธิต" as const };
  const rasterAfter = { ...after, imagery_available: false, source: "ข้อมูลสาธิต" as const };
  const calls = await mockFieldWorkspace(page, {
    observations: [rasterAfter, rasterBefore],
    rasterImages: {
      [rasterBefore.observation_id]: ndviBeforePng,
      [rasterAfter.observation_id]: ndviAfterPng
    }
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/fields/${field.id}/compare?before=${rasterBefore.observation_id}&after=${rasterAfter.observation_id}`);
  await expect.poll(() => calls.image[rasterBefore.observation_id] ?? 0).toBe(1);
  await expect.poll(() => calls.image[rasterAfter.observation_id] ?? 0).toBe(1);
  await expect(page.locator("svg image")).toHaveCount(2);
  expect(calls.preview[rasterBefore.observation_id] ?? 0).toBe(0);
  expect(calls.preview[rasterAfter.observation_id] ?? 0).toBe(0);
});

test("[mocked-api] uniform demo rasters show measured values and delta without a satellite toggle", async ({ page }) => {
  const demoBefore = { ...before, imagery_available: false, source: "ข้อมูลสาธิต" as const };
  const demoAfter = { ...after, imagery_available: false, source: "ข้อมูลสาธิต" as const };
  const calls = await mockFieldWorkspace(page, {
    observations: [demoAfter, demoBefore],
    summaryStats: {
      [demoBefore.observation_id]: { ndvi_mean: 0.75, ndvi_min: 0.75, ndvi_max: 0.75, ndvi_stddev: 0 },
      [demoAfter.observation_id]: { ndvi_mean: 0.62, ndvi_min: 0.62, ndvi_max: 0.62, ndvi_stddev: 0 }
    },
    rasterImages: {
      [demoBefore.observation_id]: ndviBeforePng,
      [demoAfter.observation_id]: ndviAfterPng
    }
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/fields/${field.id}/compare?before=${demoBefore.observation_id}&after=${demoAfter.observation_id}`);
  await expect(page.getByLabel(/^ก่อน /).locator("output")).toHaveText("0.75");
  await expect(page.getByLabel(/^ล่าสุด /).locator("output")).toHaveText("0.62");
  await expect(page.getByLabel("ผลต่าง NDVI").locator("strong")).toHaveText("\u22120.13");
  await expect(page.getByRole("button", { name: "ภาพดาวเทียม" })).toHaveCount(0);
  await expect.poll(() => calls.image[demoBefore.observation_id] ?? 0).toBe(1);
  await expect.poll(() => calls.image[demoAfter.observation_id] ?? 0).toBe(1);
  expect(calls.preview[demoBefore.observation_id] ?? 0).toBe(0);
  expect(calls.preview[demoAfter.observation_id] ?? 0).toBe(0);
  await captureVisual(page, "field-compare-uniform-demo");
});

test("[mocked-api] NDVI comparison shows both dates side by side and asks for the comparison once", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before] });
  let changeRequests = 0;
  page.on("request", (request) => { if (request.url().includes("/change?")) changeRequests += 1; });
  await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
  await expect(page.getByRole("heading", { name: "เทียบสองวัน" })).toBeVisible();
  await expect(page.getByLabel(/^ก่อน /)).toBeVisible();
  await expect(page.getByLabel(/^ล่าสุด /)).toBeVisible();
  await expect(page.getByRole("button", { name: "ภาพดาวเทียม" })).toHaveCount(0);
  await expect.poll(() => changeRequests).toBe(1);
});

const highGuidance: NdviGuidance = {
  code: "HIGH",
  tone: "positive",
  title: "พืชเขียวดี",
  meaning: "พืชเขียวและคลุมดินได้ดี",
  actions: ["ดูแลตามปกติ"],
  caution: "ดาวเทียมบอกได้แค่ความเขียว ไม่บอกสาเหตุ ควรดูแปลงจริงก่อนตัดสินใจ",
  policy_version: "agriscope-ndvi-guidance-v1"
};

const inspectGuidance: NdviGuidance = {
  code: "INSPECT",
  tone: "watch",
  title: "มีจุดที่เขียวลดลงชัด",
  meaning: "บางบริเวณเขียวน้อยลงมากเมื่อเทียบกับครั้งก่อน",
  actions: ["ไปดูจุดที่ไฮไลต์ก่อน", "ถ้าเพิ่งเก็บเกี่ยวหรือไถ ถือว่าปกติ"],
  caution: highGuidance.caution,
  policy_version: "agriscope-ndvi-guidance-v1"
};

const notAssessableGuidance: NdviGuidance = {
  code: "NOT_ASSESSABLE",
  tone: "insufficient",
  title: "ยังเทียบไม่ได้",
  meaning: "ภาพสองครั้งนี้ยังนำมาเทียบกันไม่ได้ จึงยังบอกไม่ได้ว่าแปลงเป็นอย่างไร",
  actions: ["รอภาพครั้งหน้า หรือไปดูแปลงเอง"],
  caution: highGuidance.caution,
  policy_version: "agriscope-ndvi-guidance-v1"
};

test("[mocked-api] field inspector explains the selected NDVI value and the comparison in plain words", async ({ page }) => {
  await mockFieldWorkspace(page, {
    observations: [after, before],
    summaryStats: { [after.observation_id]: { guidance: highGuidance } },
    changeResponse: { ...change, guidance: inspectGuidance }
  });
  await page.goto(`/fields/${field.id}`);
  // The trend headline already says what happened, so the comparison note shows only next steps.
  const comparison = page.getByLabel("ควรทำ: มีจุดที่เขียวลดลงชัด");
  await expect(comparison).toContainText("ไปดูจุดที่ไฮไลต์ก่อน");
  await expect(comparison).not.toContainText(inspectGuidance.meaning);
  await expect(comparison).toHaveAttribute("data-tone", "watch");
  const level = page.getByLabel(/^ค่า NDVI นี้: /);
  await expect(level).toContainText("พืชเขียวดี");
  await expect(level).toContainText("ไม่บอกสาเหตุ");
  // The caution is said once on the page.
  await expect(page.getByText("ไม่บอกสาเหตุ")).toHaveCount(1);
  await expect(level).toHaveAttribute("data-tone", "positive");
  await captureVisual(page, "field-guidance");
});

test("[mocked-api] a tiny rise the server calls stable never headlines as an increase", async ({ page }) => {
  const stableGuidance: NdviGuidance = {
    code: "STABLE",
    tone: "neutral",
    title: "เขียวเท่าเดิม",
    meaning: "เปลี่ยนน้อยมาก ไม่ถึง 0.03",
    actions: ["ดูแลตามปกติ"],
    caution: highGuidance.caution,
    policy_version: "agriscope-ndvi-guidance-v1"
  };
  await mockFieldWorkspace(page, {
    observations: [after, before],
    changeResponse: { ...increasedNoDecreaseArea, ndvi_delta: 0.017, guidance: stableGuidance }
  });
  await page.goto(`/fields/${field.id}`);
  const trend = page.getByRole("region", { name: "แนวโน้มล่าสุด" }).or(page.locator("[data-trend-state]")).first();
  await expect(page.locator("[data-trend-state]")).toHaveAttribute("data-trend-state", "UNCHANGED");
  await expect(trend).toContainText("NDVI ใกล้เคียงครั้งก่อน");
  await expect(trend).toContainText("เพิ่มขึ้นเพียง 0.02");
  await expect(trend).not.toContainText("NDVI เพิ่มขึ้นจากครั้งก่อน");
});

test("[mocked-api] compare page shows comparison guidance and what the latest value means", async ({ page }) => {
  await mockFieldWorkspace(page, {
    observations: [after, before],
    summaryStats: { [after.observation_id]: { guidance: highGuidance } },
    changeResponse: { ...change, guidance: inspectGuidance }
  });
  await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
  const comparison = page.getByLabel(/^เทียบสองครั้ง: /);
  await expect(comparison).toContainText("มีจุดที่เขียวลดลงชัด");
  await expect(comparison).toContainText("ไปดูจุดที่ไฮไลต์ก่อน");
  await expect(page.getByLabel(/^ค่า NDVI ล่าสุด: /)).toContainText("พืชเขียวดี");
  await expect(page.getByText("ไม่บอกสาเหตุ")).toHaveCount(1);
  await expect(page.getByLabel(/^ล่าสุด /).getByTestId("ndvi-decrease-area")).toHaveCount(1);
  await expect(page.getByLabel(/^ก่อน /).getByTestId("ndvi-decrease-area")).toHaveCount(0);
  await expect(page.getByText("กรอบสีส้ม = จุดที่ควรไปดู")).toBeVisible();
  await captureVisual(page, "compare-guidance");
});

test("[mocked-api] not-assessable comparison guidance never reads as normal", async ({ page }) => {
  await mockFieldWorkspace(page, {
    observations: [after, before],
    changeResponse: { ...notAssessable, guidance: notAssessableGuidance }
  });
  await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
  const comparison = page.getByLabel(/^เทียบสองครั้ง: /);
  await expect(comparison).toContainText("ยังเทียบไม่ได้");
  await expect(comparison).toHaveAttribute("data-tone", "insufficient");
  await expect(comparison).not.toContainText("ดูแลตามปกติ");
  // No level note here, so the caution comes from the comparison, still shown once.
  await expect(page.getByText("ไม่บอกสาเหตุ")).toHaveCount(1);
  // Both dates still have field means, but an unassessable comparison shows no delta or decrease area.
  await expect(page.getByLabel("ผลต่าง NDVI").locator("strong")).toHaveText("—");
  // The verdict says it once; the change figure does not repeat it.
  await expect(page.getByText(/เทียบไม่ได้/)).toHaveCount(1);
  await expect(page.getByTestId("ndvi-decrease-area")).toHaveCount(0);
});

test("[mocked-api] compare delta follows the common-area comparison, not the two field means", async ({ page }) => {
  // Field means rise (0.60 -> 0.64) while the common measured area falls; the server comparison wins.
  await mockFieldWorkspace(page, {
    observations: [after, before],
    summaryStats: { [before.observation_id]: { ndvi_mean: 0.6 }, [after.observation_id]: { ndvi_mean: 0.64 } },
    changeResponse: { ...increasedNoDecreaseArea, ndvi_delta: -0.05 }
  });
  await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
  await expect(page.getByLabel("ผลต่าง NDVI").locator("strong")).toHaveText("\u22120.05");
  await expect(page.getByLabel("ผลต่าง NDVI").locator("small")).toHaveCount(0);
});


test("[mocked-api] a change too small for two decimals is shown with three", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], summaryStats: {
    [before.observation_id]: { ndvi_mean: 0.476 },
    [after.observation_id]: { ndvi_mean: 0.474 }
  }, changeResponse: { ...increasedNoDecreaseArea, ndvi_delta: -0.002 } });
  await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
  await expect(page.getByLabel("ผลต่าง NDVI").locator("strong")).toHaveText("\u22120.002");
});

for (const [delta, earlierMean] of [[0, 0.476], [-0.0003, 0.4763]] as const) {
  test(`[mocked-api] a change of ${delta} reads as an unsigned 0.000`, async ({ page }) => {
    await mockFieldWorkspace(page, { observations: [after, before], summaryStats: {
      [before.observation_id]: { ndvi_mean: earlierMean },
      [after.observation_id]: { ndvi_mean: 0.476 }
    }, changeResponse: { ...increasedNoDecreaseArea, ndvi_delta: delta } });
    await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
    await expect(page.getByLabel("ผลต่าง NDVI").locator("strong")).toHaveText("0.000");
  });
}

test.describe("archived sample on a device far from Thailand", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("[mocked-api] archived sample keeps its UTC date and 10 m credit on the field and compare pages", async ({ page }) => {
    const note = "1 จุด = 10 ม. · Contains modified Copernicus Sentinel data (2025)";
    const cached = { imagery_available: false, source: "Sentinel-2 · เก็บไว้ล่วงหน้า" };
    const first = { ...before, ...cached, acquired_at: "2025-02-02T03:48:59.024Z" };
    const second = { ...after, ...cached, acquired_at: "2025-02-12T03:47:59.024Z" };
    const sample = { ...field, geometry: archive.geometry } as FieldBoundary;
    const calls = await mockFieldWorkspace(page, {
      fieldResponse: () => sample, observations: [second, first], changeResponse: increasedNoDecreaseArea
    });

    await page.goto(`/fields/${field.id}`);
    for (const layer of ["NDVI", "พื้นที่ NDVI ลดลง"]) {
      await page.getByRole("button", { name: layer, exact: true }).click();
      await expect(page.getByText(note)).toBeVisible();
    }
    await expect(page.getByText("12 ก.พ. 2568 · เมฆ", { exact: false })).toBeVisible();
    await expect(page.getByText(/11 ก\.พ\./)).toHaveCount(0);

    await page.goto(`/fields/${field.id}/compare?before=${first.observation_id}&after=${second.observation_id}`);
    await expect(page.getByLabel(/^ก่อน 2 ก\.พ\. 2568/)).toBeVisible();
    await expect(page.getByLabel(/^ล่าสุด 12 ก\.พ\. 2568/)).toBeVisible();
    await expect(page.getByText(note)).toBeVisible();
    expect(calls.preview).toEqual({});
  });
});


test("[mocked-api] the field page offers no history search, with or without images", async ({ page }) => {
  const options: MockOptions = { observations: [after, before] };
  await mockFieldWorkspace(page, options);
  await page.goto(`/fields/${field.id}`);
  await expect(page.locator(`[data-observation-id="${after.observation_id}"]`)).toBeVisible();
  await expect(page.getByText("ค้นหาภาพย้อนหลัง")).toHaveCount(0);
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
  options.observations = [];
  await page.reload();
  await expect(page.getByText("ยังไม่มีประวัติภาพสำหรับแปลงนี้")).toBeVisible();
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
});

test("[mocked-api] true-colour layer loads only on request, keeps its image, and explains a failed date", async ({ page }) => {
  const calls = await mockFieldWorkspace(page, {
    observations: [after, before],
    previewErrors: { [before.observation_id]: { status: 422, code: "satellite_no_data", message: "no pixels" } }
  });
  await page.goto(`/fields/${field.id}`);
  await expect(map(page)).toHaveAttribute("data-map-ready", "true");
  expect(calls.preview).toEqual({});

  const photo = page.getByRole("button", { name: "ภาพจริง", exact: true });
  await photo.click();
  await expect(photo).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("ภาพจริง 22 ส.ค. 2569", { exact: true })).toBeVisible();
  expect(calls.preview[after.observation_id]).toBe(1);
  // The credit is a watermark on the map, with no box or button; the full text is in the panel.
  await expect(map(page).locator(".maplibregl-ctrl-attrib")).toHaveCount(0);
  await expect(page.locator('[aria-label="ภาพวิเคราะห์แปลง"] small', { hasText: "© OpenStreetMap contributors" })).toContainText("Contains modified Copernicus Sentinel data 2026");
  await page.getByText("ที่มาของภาพแผนที่").click();
  await expect(page.locator(".maplibregl-ctrl-attrib")).toContainText("Contains modified Copernicus Sentinel data 2026");

  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  await photo.click();
  await expect(page.getByText("ภาพจริง 22 ส.ค. 2569", { exact: true })).toBeVisible();
  expect(calls.preview[after.observation_id]).toBe(1);

  await page.locator(`[data-observation-id="${before.observation_id}"]`).click();
  await expect(page.getByRole("alert").filter({ hasText: "วันนั้นภาพไม่ชัดพอ เช่น มีเมฆบัง" })).toBeVisible();
  await expect(page.getByText(/^ภาพจริง \d/)).toHaveCount(0);
});

test("[mocked-api] true-colour layer uses the shipped demo photo without asking the provider", async ({ page }) => {
  const cached = { imagery_available: false, source: "Sentinel-2 · เก็บไว้ล่วงหน้า" };
  const sampleAfter = { ...after, ...cached, acquired_at: "2025-02-12T03:47:59.024Z" };
  const sample = { ...field, geometry: archive.geometry } as FieldBoundary;
  const calls = await mockFieldWorkspace(page, { fieldResponse: () => sample, observations: [sampleAfter] });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "ภาพจริง", exact: true }).click();
  await expect(page.getByText("ภาพจริง 12 ก.พ. 2568", { exact: true })).toBeVisible();
  expect(calls.preview).toEqual({});
});

test("[mocked-api] an expired session on the true-colour request hides the field", async ({ page }) => {
  await mockFieldWorkspace(page, {
    observations: [after],
    previewErrors: { [after.observation_id]: { status: 401, code: "invalid_refresh_token", message: "private auth detail" } }
  });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "ภาพจริง", exact: true }).click();
  await expect(page.getByRole("heading", { name: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
  await expect(map(page)).toHaveCount(0);
  await expect(page.getByText("private auth detail")).toHaveCount(0);
});

test("[mocked-api] map initialization errors remain visible until a real retry succeeds", async ({ page }) => {
  let styleFailed = true;
  await mockFieldWorkspace(page, { styleError: () => styleFailed });
  await page.goto(`/fields/${field.id}`);
  await expect(page.getByText("แผนที่โหลดไม่สำเร็จ")).toBeVisible();
  await expect(page.getByText("กำลังโหลดข้อมูลวันที่เลือก…")).toHaveCount(0);
  await captureVisual(page, "field-map-error");
  styleFailed = false;
  await page.getByRole("button", { name: "ลองแผนที่อีกครั้ง" }).click();
  await expect(map(page)).toHaveAttribute("data-map-ready", "true");
  await expect(page.getByText("แผนที่โหลดไม่สำเร็จ")).toHaveCount(0);
});



test("[mocked-api] empty history and terminal auth keep protected field content out of the UI", async ({ browser }) => {
  const emptyContext = await browser.newContext();
  const emptyPage = await emptyContext.newPage();
  await mockFieldWorkspace(emptyPage, { observations: [] });
  await emptyPage.goto(`/fields/${field.id}`);
  await expect(emptyPage.getByText("ยังไม่มีประวัติภาพสำหรับแปลงนี้")).toBeVisible();
  await expect(map(emptyPage)).toHaveCount(0);
  await emptyContext.close();

  const authContext = await browser.newContext();
  const authPage = await authContext.newPage();
  await mockFieldWorkspace(authPage, {
    observations: [after],
    summaryErrors: { [after.observation_id]: { status: 401, code: "invalid_refresh_token", message: "private auth detail" } }
  });
  await authPage.goto(`/fields/${field.id}`);
  await expect(authPage.getByRole("heading", { name: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" })).toBeVisible();
  await expect(map(authPage)).toHaveCount(0);
  await expect(authPage.getByText("private auth detail")).toHaveCount(0);
  await authContext.close();
});

test("[mocked-api] principal switch uses one document lifecycle and rejects pending principal-A work", async ({ page }) => {
  let principal: "a" | "b" = "a";
  let releaseSummary: (() => void) | undefined;
  const pendingSummary = new Promise<void>((resolve) => { releaseSummary = resolve; });
  const calls = await mockFieldWorkspace(page, {
    observations: [after],
    requestGates: new Map([[requestGateKey(after.observation_id, "ndvi-summary"), pendingSummary]]),
    userResponse: () => principal === "a" ? user : userB,
    fieldResponse: () => principal === "a" ? field : { status: 404, code: "not_found", message: "private principal detail" },
    onLogin: () => { principal = "b"; }
  });
  await page.goto(`/fields/${field.id}`);
  await expect(page.getByRole("heading", { level: 1, name: `แปลง ${field.name}` })).toBeVisible();
  await expect.poll(() => calls.summary[after.observation_id]).toBe(1);
  const lifecycle = await page.evaluate(() => {
    const scope = window as typeof window & { __agriscopeDocumentSentinel?: string };
    scope.__agriscopeDocumentSentinel = "principal-switch-same-document";
    return { sentinel: scope.__agriscopeDocumentSentinel, navigationEntries: performance.getEntriesByType("navigation").length };
  });

  await page.getByRole("link", { name: "เปลี่ยนบัญชี" }).click();
  await expect(page).toHaveURL(/\/login\?mode=login$/);
  await expect(page.getByRole("heading", { name: "เข้าสู่ระบบ" })).toBeVisible();
  await page.getByLabel("อีเมล").fill(userB.email);
  await page.getByLabel("รหัสผ่าน").fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).last().click();
  await expect.poll(() => calls.login).toBe(1);
  await expect(page).toHaveURL(/\/farms$/);
  const afterSwitch = await page.evaluate(() => {
    const scope = window as typeof window & { __agriscopeDocumentSentinel?: string };
    return { sentinel: scope.__agriscopeDocumentSentinel, navigationEntries: performance.getEntriesByType("navigation").length };
  });
  expect(afterSwitch).toEqual(lifecycle);

  releaseSummary?.();
  await page.waitForTimeout(250);
  await expect(page.getByText(field.name, { exact: true })).toHaveCount(0);
  await expect(page.getByText("0.62", { exact: true })).toHaveCount(0);
  await expect(page.getByText("private principal detail")).toHaveCount(0);
  await expect(map(page)).toHaveCount(0);
});

test("[mocked-api] field and observation response identity mismatches fail closed", async ({ page }) => {
  const wrongField = { ...field, id: "00000000-0000-0000-0000-000000000099" };
  await mockFieldWorkspace(page, { observations: [{ ...after, field_id: wrongField.id }] });
  await page.goto(`/fields/${field.id}`);
  await expect(page.getByText("ข้อมูลตอบกลับไม่ตรงกับแปลงที่เลือก")).toBeVisible();
  await expect(map(page)).toHaveCount(0);
});

/** Floating overlays on the field map must never sit on top of each other, at any width. */
async function overlappingOverlays(page: import("@playwright/test").Page) {
  return page.locator('[aria-label="ภาพวิเคราะห์แปลง"]').evaluate((canvas) => {
    // The map itself is the base layer; everything else, the credit watermark included, floats over it.
    const candidates = [...canvas.children].filter((el) => !el.classList.contains("maplibregl-map"));
    const overlays = candidates.filter((el) => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return style.position === "absolute" && style.display !== "none" && box.width > 4 && box.height > 4
        && (el as HTMLElement).innerText.trim().length > 0;
    });
    const hits: string[] = [];
    for (let i = 0; i < overlays.length; i++) for (let j = i + 1; j < overlays.length; j++) {
      const a = overlays[i].getBoundingClientRect(), b = overlays[j].getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && h > 2) hits.push(`${(overlays[i] as HTMLElement).innerText.slice(0, 30)} × ${(overlays[j] as HTMLElement).innerText.slice(0, 30)}`);
    }
    return hits;
  });
}

for (const width of [1280, 1000, 390]) {
  test(`[mocked-api] field map overlays never overlap and the date timeline stays on screen at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await mockFieldWorkspace(page, { observations: [after, before], changeResponse: increasedNoDecreaseArea });
    await page.goto(`/fields/${field.id}`);
    await expect(page.locator("[data-trend-state]")).not.toHaveAttribute("data-trend-state", "PENDING");
    for (const mode of ["พื้นที่ NDVI ลดลง", "NDVI"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      await expect(page.locator(`section[data-mode="${mode === "NDVI" ? "ndvi" : "change"}"]`)).toBeVisible();
      await expect.poll(() => overlappingOverlays(page)).toEqual([]);
    }
    await expect(map(page)).toHaveAttribute("data-image-ready", "true");
    await expect(page.locator('[aria-label="ภาพวิเคราะห์แปลง"]').getByText("0.2　0.4　0.6　0.8+")).toBeVisible();
    expect(await overlappingOverlays(page)).toEqual([]);
    if (width >= 1000) {
      const timeline = await page.getByLabel("ช่วงเวลาที่ใช้วิเคราะห์").getByRole("button").first().boundingBox();
      expect(timeline!.y + timeline!.height).toBeLessThanOrEqual(768);
    }
  });
}

test("[mocked-api] NDVI legend never shares the mobile map bottom with a quality note", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockFieldWorkspace(page, { observations: [poorQuality, legacy, after, before], changeResponse: change });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  for (const observation of [legacy, poorQuality]) {
    await page.locator(`[data-observation-id="${observation.observation_id}"]`).click();
    await expect(page.locator('[aria-label="ภาพวิเคราะห์แปลง"]').getByText(/ภาพวันที่เลือก|ยังยืนยันขอบเขต/)).toBeVisible();
    expect(await overlappingOverlays(page)).toEqual([]);
    // The note sits directly under the layer switch, inside the map, never pushed off it.
    const mapBox = (await map(page).boundingBox())!;
    const switchBox = (await page.getByRole("group", { name: "ชั้นข้อมูล" }).boundingBox())!;
    const noteBox = (await page.locator('[aria-label="ภาพวิเคราะห์แปลง"]').getByText(/ภาพวันที่เลือก|ยังยืนยันขอบเขต/).boundingBox())!;
    expect(noteBox.y).toBeGreaterThanOrEqual(switchBox.y + switchBox.height);
    expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(mapBox.y + mapBox.height / 2);
  }
});

test("[mocked-api] NDVI legend stays hidden when the NDVI image cannot be drawn", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === "2d" && this.dataset.evidenceCanvas === "true") return null;
      return (original as (...args: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof original;
  });
  const calls = await mockFieldWorkspace(page, { observations: [after, before], changeResponse: change });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  await expect.poll(() => calls.image[after.observation_id] ?? 0).toBeGreaterThan(0);
  const canvas = page.locator('[aria-label="ภาพวิเคราะห์แปลง"]');
  await expect(canvas.getByRole("alert")).toContainText("แสดงภาพบนแผนที่ไม่สำเร็จ");
  await expect(map(page)).toHaveAttribute("data-image-ready", "false");
  await expect(canvas.getByText("0.2　0.4　0.6　0.8+")).toHaveCount(0);
  await expect(canvas.getByText("กำลังโหลดภาพ NDVI")).toHaveCount(0);
});

test("[mocked-api] a failed NDVI image request shows an error, not a stuck skeleton", async ({ page }) => {
  await mockFieldWorkspace(page, {
    observations: [after, before],
    changeResponse: change,
    summaryErrors: { [after.observation_id]: { status: 503, code: "upstream_unavailable", message: "unavailable" } }
  });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  const canvas = page.locator('[aria-label="ภาพวิเคราะห์แปลง"]');
  await expect(canvas.getByRole("alert")).toContainText("ยังแสดงภาพ NDVI ของวันที่นี้ไม่ได้");
  await expect(canvas.getByRole("status")).toHaveText("");
  await expect(canvas.getByText("0.2　0.4　0.6　0.8+")).toHaveCount(0);
});

test("[mocked-api] a late NDVI summary failure hides an already drawn image and its legend", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let releaseSummary: (() => void) | undefined;
  const summaryGate = new Promise<void>((resolve) => { releaseSummary = resolve; });
  await mockFieldWorkspace(page, {
    observations: [after, before],
    changeResponse: change,
    summaryErrors: { [after.observation_id]: { status: 503, code: "upstream_unavailable", message: "unavailable" } },
    requestGates: new Map([[requestGateKey(after.observation_id, "ndvi-summary"), summaryGate]])
  });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  const canvas = page.locator('[aria-label="ภาพวิเคราะห์แปลง"]');
  await expect(map(page)).toHaveAttribute("data-image-ready", "true");
  releaseSummary?.();
  await expect(canvas.getByRole("alert")).toContainText("ยังแสดงภาพ NDVI ของวันที่นี้ไม่ได้");
  await expect(canvas.getByText("0.2　0.4　0.6　0.8+")).toHaveCount(0);
  await expect(map(page)).toHaveAttribute("data-image-ready", "false");
  await expect.poll(() => overlappingOverlays(page)).toEqual([]);
});

test("[mocked-api] NDVI skeleton gives way to the map error when the basemap never loads", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: change, styleError: () => true });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  const canvas = page.locator('[aria-label="ภาพวิเคราะห์แปลง"]');
  await expect(canvas.getByRole("alert")).toContainText("แผนที่โหลดไม่สำเร็จ");
  await expect(canvas.getByRole("status")).toHaveText("");
  await expect(canvas.getByText("0.2　0.4　0.6　0.8+")).toHaveCount(0);
});

test("[mocked-api] NDVI map shows a skeleton until the image is drawn, then the legend", async ({ page }) => {
  let releaseImage: (() => void) | undefined;
  const imageGate = new Promise<void>((resolve) => { releaseImage = resolve; });
  await mockFieldWorkspace(page, {
    observations: [after, before],
    changeResponse: change,
    requestGates: new Map([[requestGateKey(after.observation_id, "ndvi-raster/image"), imageGate]])
  });
  await page.goto(`/fields/${field.id}`);
  await page.getByRole("button", { name: "NDVI", exact: true }).click();
  const canvas = page.locator('[aria-label="ภาพวิเคราะห์แปลง"]');
  await expect(canvas.getByRole("status")).toHaveText("กำลังโหลดภาพ NDVI");
  await expect(canvas.getByText("0.2　0.4　0.6　0.8+")).toHaveCount(0);
  expect(await overlappingOverlays(page)).toEqual([]);
  releaseImage?.();
  await expect(map(page)).toHaveAttribute("data-image-ready", "true");
  await expect(canvas.getByText("0.2　0.4　0.6　0.8+")).toBeVisible();
  await expect(canvas.getByText("กำลังโหลดภาพ NDVI")).toHaveCount(0);
});

test("[mocked-api] compare back link is a visible link below the site header", async ({ page }) => {
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: change });
  await page.goto(`/fields/${field.id}/compare?before=${before.observation_id}&after=${after.observation_id}`);
  const back = page.getByRole("link", { name: "← กลับไปแปลง" });
  await expect(back).toBeVisible();
  const box = await back.boundingBox();
  const header = await page.locator("header").first().boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
  await expect(back).toHaveAttribute("href", `/fields/${field.id}`);
});

test("[mocked-api] the result panel folds away to give the map the full width, and comes back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: change });
  await page.goto(`/fields/${field.id}`);
  const panel = page.getByRole("complementary", { name: "ผลของภาพที่เลือก" });
  await expect(panel).toBeVisible();
  const narrow = (await map(page).boundingBox())!.width;

  await page.getByRole("button", { name: "ขยายแผนที่ ›" }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: `แปลง ${field.name}` })).toBeHidden();
  await expect.poll(async () => (await map(page).boundingBox())!.width).toBeGreaterThan(narrow + 300);
  const reopen = page.getByRole("button", { name: "‹ แสดงผลวิเคราะห์" });
  await expect(reopen).toHaveAttribute("aria-expanded", "false");

  await reopen.click();
  await expect(panel).toBeVisible();
  await expect(page.getByRole("button", { name: "ขยายแผนที่ ›" })).toHaveAttribute("aria-expanded", "true");
});

test("[mocked-api] phones keep the result panel open and show no fold button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockFieldWorkspace(page, { observations: [after, before], changeResponse: change });
  await page.goto(`/fields/${field.id}`);
  await expect(page.getByRole("complementary", { name: "ผลของภาพที่เลือก" })).toBeVisible();
  await expect(page.getByRole("button", { name: "ขยายแผนที่ ›" })).toBeHidden();
  // The top bar stays one row and its last link ends inside the screen.
  for (const width of [390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const header = await page.locator("header").first().evaluate((element) => element.getBoundingClientRect().height);
    expect(header, `top bar at ${width}px`).toBeLessThanOrEqual(64);
    const right = await page.getByRole("link", { name: "เปลี่ยนบัญชี" }).evaluate((element) => element.getBoundingClientRect().right);
    expect(right, `account switch at ${width}px`).toBeLessThanOrEqual(width);
  }
});
