import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Visual audit: every main page, at a wide, a narrow-desktop and a phone width, with long Thai
 * names, must have no overlapping floating overlays, no overlay over the map attribution, no
 * horizontal page overflow, no clipped text, and no "←" affordance that is not a real, uncovered
 * link or button. This guards the class of misses the owner found by eye (see the Visual
 * acceptance checklist in .agents/skills/nextjs-product-ui/SKILL.md).
 */

const user = { id: "00000000-0000-0000-0000-000000000001", email: "owner@example.test", display_name: "สมชายผู้ดูแลแปลง" };
const organization = { id: "00000000-0000-0000-0000-000000000010", name: "สหกรณ์การเกษตรผู้ปลูกลำไยและข้าวหอมมะลิแม่ริม", slug: "mae-rim", status: "active" };
const farm = {
  id: "00000000-0000-0000-0000-000000000020",
  organization_id: organization.id,
  name: "สวนลำไยและแปลงข้าวหอมมะลิของครอบครัวแม่เหียะตอนเหนือ",
  province: "เชียงใหม่",
  status: "active",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-20T05:00:00Z"
};
const farmTwo = { ...farm, id: "00000000-0000-0000-0000-000000000021", name: "ไร่ข้าวโพดเลี้ยงสัตว์และมันสำปะหลังริมลำน้ำแม่ขานฝั่งตะวันตก", province: "ลำพูน" };
const geometryHash = "a".repeat(64);
const fieldGeometry = { type: "Polygon", coordinates: [[[98.98, 18.79], [98.99, 18.79], [98.99, 18.8], [98.98, 18.8], [98.98, 18.79]]] };
const fields = [
  {
    id: "00000000-0000-0000-0000-000000000031",
    farm_id: farm.id,
    organization_id: organization.id,
    name: "แปลงข้าวหอมมะลิริมคลองส่งน้ำด้านทิศเหนือของหมู่บ้าน",
    geometry: fieldGeometry,
    area_sqm: "5440",
    area_rai: "3.40",
    status: "active",
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-01T00:00:00Z"
  },
  {
    id: "00000000-0000-0000-0000-000000000032",
    farm_id: farm.id,
    organization_id: organization.id,
    name: "แปลงลำไยพันธุ์อีดอต้นใหญ่ติดถนนเข้าสวนฝั่งตะวันออก",
    geometry: { type: "Polygon", coordinates: [[[98.992, 18.79], [99.0, 18.79], [99.0, 18.797], [98.992, 18.799], [98.992, 18.79]]] },
    area_sqm: "1900",
    area_rai: "1.19",
    status: "active",
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-01T00:00:00Z"
  }
];
const field = fields[0];
const observation = (id: string, acquiredAt: string) => ({
  observation_id: id,
  field_id: field.id,
  acquired_at: acquiredAt,
  cloud_percent: 4,
  source: "Sentinel-2",
  status: "USABLE",
  imagery_available: true,
  geometry_hash: geometryHash,
  analysis_eligible: true,
  analysis_ready: true,
  comparison_eligible: true
});
const before = observation("00000000-0000-0000-0000-000000000041", "2026-08-17T03:00:00Z");
const after = observation("00000000-0000-0000-0000-000000000042", "2026-08-22T03:00:00Z");
const analysisVersion = "agriscope-ndvi-summary-v1+agriscope-ndvi-raster-v1";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGN4FiD3Hx9mGBkKALVclMFhB9qwAAAAAElFTkSuQmCC", "base64");
const change = {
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
  geometry: { type: "MultiPolygon", coordinates: [[[[98.9842, 18.7942], [98.9858, 18.7942], [98.9858, 18.7958], [98.9842, 18.7958], [98.9842, 18.7942]]]] },
  guidance: null
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

const notFound = (route: Route) => json(route, { error: { code: "not_found", message: "not found" } }, 404);

async function mockApi(page: Page, signedIn: boolean) {
  // A basemap style with one attributed source, so MapLibre renders its attribution control.
  await page.route("https://tiles.openfreemap.org/**", (route) => json(route, {
    version: 8,
    sources: { basemap: { type: "geojson", attribution: "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", data: { type: "FeatureCollection", features: [] } } },
    layers: [{ id: "basemap", type: "fill", source: "basemap" }]
  }));
  await page.route("http://localhost:8000/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return signedIn ? json(route, user) : json(route, { error: { code: "not_authenticated", message: "no session" } }, 401);
    if (path === "/api/v1/auth/csrf") return json(route, { csrf_token: "visual-audit-csrf" });
    if (path === "/api/v1/auth/refresh") return json(route, { error: { code: "invalid_refresh_token", message: "no session" } }, 401);
    if (path === "/api/v1/organizations") return json(route, [organization]);
    if (path === `/api/v1/organizations/${organization.id}/members`) {
      return json(route, [{ id: "member-1", user_id: user.id, role: "organization_owner", status: "active" }]);
    }
    if (path === "/api/v1/farms") return json(route, [farm, farmTwo]);
    const farmMatch = path.match(/^\/api\/v1\/farms\/([^/]+)(\/.*)?$/);
    if (farmMatch) {
      const current = [farm, farmTwo].find((item) => item.id === farmMatch[1]);
      if (!current) return notFound(route);
      const rest = farmMatch[2] ?? "";
      if (rest === "") return json(route, current);
      if (rest === "/fields") return json(route, current.id === farm.id ? fields : []);
      if (rest === "/inspection-overview") {
        return json(route, (current.id === farm.id ? fields : []).map((item, index) => ({
          field_id: item.id,
          status: index === 0 ? "NEEDS_INSPECTION" : "MEASURED",
          needs_inspection: index === 0,
          latest_observation_id: after.observation_id,
          latest_acquired_at: after.acquired_at,
          latest_ndvi_mean: 0.62,
          previous_observation_id: before.observation_id,
          previous_acquired_at: before.acquired_at,
          previous_ndvi_mean: 0.75,
          ndvi_delta: index === 0 ? -0.13 : 0.01,
          direction: index === 0 ? "decreased" : "unchanged",
          changed_area_rai: index === 0 ? 0.51 : 0,
          common_support_ratio: 0.9,
          level_guidance: null,
          change_guidance: null
        })));
      }
      return notFound(route);
    }
    if (path === `/api/v1/fields/${field.id}`) return json(route, field);
    if (path === `/api/v1/fields/${field.id}/observations`) return json(route, [after, before]);
    if (path === `/api/v1/fields/${field.id}/change`) return json(route, change);
    if (path.endsWith("/satellite/latest")) {
      return json(route, {
        field_id: path.split("/")[4],
        status: "available",
        acquisition: { provider: "cdse_stac", collection: "sentinel-2-l2a", item_id: "S2_TEST", acquired_at: after.acquired_at, cloud_cover_percent: 4 },
        searched_at: after.acquired_at,
        message_th: "พบข้อมูลประกอบภาพล่าสุด"
      });
    }
    const observationMatch = path.match(/\/observations\/([^/]+)\/(preview|ndvi-summary|ndvi-raster(?:\/image)?)$/);
    if (observationMatch) {
      const current = [before, after].find((item) => item.observation_id === observationMatch[1]);
      if (!current) return notFound(route);
      const operation = observationMatch[2];
      if (operation === "preview" || operation === "ndvi-raster/image") return route.fulfill({ status: 200, contentType: "image/png", body: png });
      if (operation === "ndvi-summary") {
        return json(route, {
          observation_id: current.observation_id,
          field_id: field.id,
          acquired_at: current.acquired_at,
          algorithm_version: analysisVersion,
          geometry_hash: geometryHash,
          analysis_eligible: true,
          analysis_ready: true,
          assessable: true,
          ndvi_mean: current === before ? 0.75 : 0.62,
          ndvi_min: 0.45,
          ndvi_max: 0.75,
          ndvi_stddev: 0.08,
          sample_count: 100,
          valid_sample_count: 90,
          valid_pixel_ratio: 0.9,
          guidance: null
        });
      }
      return json(route, {
        observation_id: current.observation_id,
        field_id: field.id,
        acquired_at: current.acquired_at,
        algorithm_version: analysisVersion,
        geometry_hash: geometryHash,
        crs: "EPSG:4326",
        bounds: [98.98, 18.79, 98.99, 18.8],
        width: 32,
        height: 32,
        nodata: -9999,
        value_min: 0.45,
        value_max: 0.75,
        valid_pixel_ratio: 0.9,
        image_url: `/api/v1/fields/${field.id}/observations/${current.observation_id}/ndvi-raster/image`
      });
    }
    return notFound(route);
  });
}

type Issue = { kind: string; detail: string };

/** Runs in the page. Ported from the in-browser audit scan, with narrow, commented exclusions. */
function scanPage(): Issue[] {
  const issues: Issue[] = [];
  const visible = (el: Element) => {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05 && box.width > 4 && box.height > 4;
  };
  // Hidden by design: closed <details> content, aria-hidden decoration, screen-reader-only text.
  const excluded = (el: Element) =>
    Boolean(el.closest("details:not([open]) > :not(summary)") || el.closest("[aria-hidden='true']") || el.closest(".sr-only"));
  const label = (el: Element) => {
    const text = (el.getAttribute("aria-label") || (el as HTMLElement).innerText || String(el.className) || el.tagName).replace(/\s+/g, " ").trim();
    const box = el.getBoundingClientRect();
    return `${el.tagName.toLowerCase()} "${text.slice(0, 48)}" @${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}x${Math.round(box.height)}`;
  };
  const intersect = (a: DOMRect, b: DOMRect) => ({
    w: Math.min(a.right, b.right) - Math.max(a.left, b.left),
    h: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  });
  // A modal box makes everything behind it unreachable, so only the box itself is judged.
  const modal = document.querySelector("dialog:modal");
  const all = [...(modal ?? document.body).querySelectorAll("*")].filter((el) => visible(el) && !excluded(el));

  // (a) Floating overlays that intersect each other.
  const floats = all.filter((el) => {
    const position = getComputedStyle(el).position;
    if (position !== "absolute" && position !== "fixed") return false;
    // The map renders inside these; its own canvas, markers and controls are not page overlays.
    if (el.closest(".maplibregl-canvas-container, .maplibregl-control-container, canvas, svg")) return false;
    if (el.tagName === "CANVAS" || el.tagName === "IMG") return false;
    // Map hosts and true full-screen backdrops cover everything by design; panels and sheets do not.
    if (el.querySelector(".maplibregl-canvas")) return false;
    const box = el.getBoundingClientRect();
    if (box.width >= innerWidth - 2 && box.height >= innerHeight * 0.9) return false;
    if (el.getAttribute("role") === "img") return false;
    // A fixed element wholly outside the viewport (the skip link before it gets focus) never scrolls
    // into view, so nothing can be drawn under it.
    if (position === "fixed" && (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth)) return false;
    return ((el as HTMLElement).innerText || "").trim().length > 0 || Boolean(el.querySelector("button, a"));
  });
  for (let i = 0; i < floats.length; i++) for (let j = i + 1; j < floats.length; j++) {
    const a = floats[i], b = floats[j];
    if (a.contains(b) || b.contains(a)) continue;
    const { w, h } = intersect(a.getBoundingClientRect(), b.getBoundingClientRect());
    if (w > 3 && h > 3) issues.push({ kind: "overlay-overlap", detail: `${label(a)} × ${label(b)}` });
  }

  // (b) The required map credit (the watermark, and the full text when its disclosure is open) must be
  // the top element along its own centre line: whatever is drawn over it hides the credit.
  const watermarks = [...document.querySelectorAll<HTMLElement>("[data-map-watermark]")];
  if (document.querySelector(".maplibregl-map") && !watermarks.some(visible)) issues.push({ kind: "watermark-missing", detail: "a map shows no credit" });
  // The watermark lets taps through; elementFromPoint must still see it.
  for (const mark of watermarks) mark.style.pointerEvents = "auto";
  for (const credit of modal ? [] : [...watermarks, ...document.querySelectorAll(".maplibregl-ctrl-attrib")].filter((el) => visible(el) && !excluded(el))) {
    // A credit below the fold would otherwise be skipped by elementFromPoint; centre it, where a reader would look.
    credit.scrollIntoView({ block: "center", inline: "nearest" });
    const box = credit.getBoundingClientRect();
    const y = box.top + box.height / 2;
    for (const x of [box.left + 6, box.left + box.width / 2, box.right - 6]) {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      const top = document.elementFromPoint(x, y);
      if (top && !credit.contains(top)) {
        issues.push({ kind: "attribution-covered", detail: `${label(top)} covers map credit at ${Math.round(x)},${Math.round(y)}` });
        break;
      }
    }
  }

  // (c) The page must not scroll sideways.
  const scroller = document.scrollingElement ?? document.documentElement;
  if (scroller.scrollWidth > innerWidth + 1) issues.push({ kind: "h-overflow", detail: `scrollWidth ${scroller.scrollWidth} > ${innerWidth}` });

  // (d) Text cut off by a box that hides overflow, without an ellipsis to say so. Only leaf-ish text
  // elements, so scroll containers and layout wrappers do not report.
  for (const el of all) {
    if (!el.matches("h1, h2, h3, h4, p, span, strong, small, a, button, li, dt, dd, label")) continue;
    if (el.children.length > 2) continue;
    const style = getComputedStyle(el);
    if (style.overflowX !== "hidden" && style.overflowX !== "clip") continue;
    if (style.textOverflow === "ellipsis") continue;
    if (!((el as HTMLElement).innerText || "").trim()) continue;
    if (el.scrollWidth > el.clientWidth + 2) issues.push({ kind: "clipped-text", detail: `${label(el)} ${el.scrollWidth}>${el.clientWidth}` });
  }

  // (e) "←" back affordances must be a real link or button whose centre is not covered.
  for (const el of all) {
    // Only the element that owns the arrow text itself, not every ancestor whose text starts with it.
    const ownText = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? "").join("");
    if (!/^\s*←/.test(ownText)) continue;
    const control = el.closest("a, button");
    if (!control) {
      issues.push({ kind: "fake-back-link", detail: label(el) });
      continue;
    }
    const box = control.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const top = document.elementFromPoint(x, y);
    if (top && !control.contains(top) && !top.contains(control)) issues.push({ kind: "back-link-covered", detail: `${label(control)} under ${label(top)}` });
  }

  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = `${issue.kind}|${issue.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function settle(page: Page, ready: (page: Page) => Promise<void>) {
  await ready(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const maps = page.locator("[data-map-ready]");
  for (let index = 0; index < await maps.count(); index++) {
    await expect(maps.nth(index)).toHaveAttribute("data-map-ready", "true", { timeout: 20_000 });
  }
  // Let running transitions (sliding panels, fades) finish before measuring.
  // A cancelled animation rejects and a paused one never settles, so swallow both and cap the wait;
  // the polling scan that follows re-checks anything still moving.
  await page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations()
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity && animation.playState === "running")
      .map((animation) => animation.finished.catch(() => undefined))),
    new Promise((resolve) => setTimeout(resolve, 3000))
  ]).then(() => undefined));
}

async function expectClean(page: Page) {
  await expect.poll(async () => (await page.evaluate(scanPage)).map((issue) => `${issue.kind}: ${issue.detail}`), {
    timeout: 8_000,
    message: "visual audit found layout problems"
  }).toEqual([]);
}

type AuditPage = {
  name: string;
  path: string;
  signedIn: boolean;
  ready: (page: Page) => Promise<void>;
  /** Extra interaction before a second scan, for a different state of the same page. */
  then?: { name: string; act: (page: Page) => Promise<void> };
};

const pages: AuditPage[] = [
  {
    name: "overview",
    path: "/overview",
    signedIn: false,
    ready: async (page) => { await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); }
  },
  {
    name: "login",
    path: "/login",
    signedIn: false,
    ready: async (page) => { await expect(page.locator("form").first()).toBeVisible(); }
  },
  {
    name: "main page",
    // The entry page opens the area with a field to visit, with that field's answer showing.
    path: "/farms",
    signedIn: true,
    ready: async (page) => {
      await expect(page).toHaveURL(new RegExp(`/farms/${farm.id}$`));
      await expect(page.getByLabel("Field map")).toHaveAttribute("data-map-layers-ready", "true", { timeout: 20_000 });
      await expect(page.getByRole("region", { name: "ภาพเทียบสองวัน" }).locator("image")).toHaveCount(2);
    },
    then: {
      name: "history open",
      act: async (page) => {
        await page.getByText("ดูภาพย้อนหลังและตัวเลข", { exact: true }).click();
        await expect(page.getByRole("group", { name: "เลือกวันที่ของภาพ" })).toBeVisible();
      }
    }
  },
  {
    name: "main page list and area menu",
    path: `/farms/${farm.id}`,
    signedIn: true,
    ready: async (page) => {
      const toggle = page.locator('button[aria-controls="field-list"]');
      await expect(page.getByLabel("สรุปแปลงนี้").getByRole("heading")).toBeVisible();
      if (await toggle.isVisible()) await toggle.click();
      await page.getByText("เปลี่ยนหรือแก้ไขพื้นที่").click();
      await expect(page.getByRole("list", { name: "พื้นที่อื่น" })).toBeVisible();
    },
    then: {
      name: "calm field",
      act: async (page) => {
        await page.getByLabel("แปลงที่บันทึกไว้").getByRole("button", { name: new RegExp(fields[1].name) }).click();
        await expect(page.getByRole("heading", { name: "ยังไม่ต้องไป" })).toBeVisible();
      }
    }
  },
  {
    name: "area without fields",
    path: `/farms/${farmTwo.id}`,
    signedIn: true,
    ready: async (page) => { await expect(page.getByText("ยังไม่มีแปลงในพื้นที่นี้")).toBeVisible(); }
  },
  {
    name: "add field",
    path: `/farms/new?farm=${farm.id}`,
    signedIn: true,
    ready: async (page) => { await expect(page.getByRole("textbox", { name: "ชื่อแปลง" })).toBeVisible(); },
    then: {
      name: "new area",
      act: async (page) => {
        await page.getByLabel("อยู่ในพื้นที่ไหน").selectOption({ label: "+ พื้นที่ใหม่" });
        await expect(page.getByRole("textbox", { name: "ชื่อพื้นที่" })).toBeVisible();
      }
    }
  },
  {
    name: "edit area box",
    path: `/farms/${farm.id}?edit=area`,
    signedIn: true,
    ready: async (page) => { await expect(page.getByRole("textbox", { name: "ชื่อพื้นที่" })).toHaveValue(farm.name); },
    then: {
      name: "delete confirmation",
      act: async (page) => { await page.getByRole("button", { name: "ลบพื้นที่นี้" }).click(); }
    }
  },
  {
    name: "edit field box",
    path: `/farms/${farm.id}?field=${field.id}&edit=field`,
    signedIn: true,
    ready: async (page) => { await expect(page.getByRole("textbox", { name: "ชื่อแปลง" })).toHaveValue(field.name); }
  }
];

const widths = [
  { width: 1280, height: 800 },
  { width: 1000, height: 768 },
  { width: 375, height: 812 }
];

for (const target of pages) {
  for (const viewport of widths) {
    test(`[visual-audit] ${target.name} at ${viewport.width}px has no overlap, clipping, overflow or fake back link`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await mockApi(page, target.signedIn);
      await page.goto(target.path);
      await settle(page, target.ready);
      await expectClean(page);
      if (target.then) {
        await test.step(target.then.name, async () => {
          await target.then!.act(page);
          await settle(page, async () => undefined);
          await expectClean(page);
        });
      }
    });
  }
}

test("[visual-audit] the scan itself reports every planted defect kind", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 768 });
  await mockApi(page, true);
  await page.goto(`/farms/${farm.id}`);
  await settle(page, pages.find((item) => item.name === "main page")!.ready);
  await page.evaluate(() => {
    const plant = (css: string, text: string) => {
      const el = document.createElement("div");
      el.style.cssText = `position:absolute;z-index:2147483647;background:#fff;${css}`;
      el.textContent = text;
      document.body.append(el);
      return el;
    };
    // Plant in-flow elements first: they shift layout, and the covers below must use final positions.
    const main = document.querySelector("main")!;
    const fake = document.createElement("p");
    fake.textContent = "← กลับแบบกดไม่ได้";
    // A real back link on its own top layer (the map would otherwise cover it), with a cover laid
    // over it inside the same wrapper, so only the planted cover can hide it.
    const backWrap = document.createElement("div");
    backWrap.style.cssText = "position:fixed;left:20px;top:300px;z-index:2147483647;background:#fff";
    const back = document.createElement("a");
    back.href = "#";
    back.textContent = "← กลับแบบโดนบัง";
    back.style.cssText = "display:inline-block;padding:8px";
    const backCover = document.createElement("span");
    backCover.textContent = "บังลิงก์";
    backCover.style.cssText = "position:absolute;inset:0;z-index:1;background:#fff";
    backWrap.append(back, backCover);
    const clipped = document.createElement("span");
    clipped.textContent = "ชื่อแปลงที่ยาวมากจนถูกตัดโดยไม่มีจุดไข่ปลาบอก";
    clipped.style.cssText = "display:block;width:80px;overflow:hidden;white-space:nowrap";
    main.prepend(fake, clipped);
    document.body.append(backWrap);
    plant("left:20px;top:200px;width:200px;height:40px", "ป้ายแรก");
    plant("left:60px;top:210px;width:200px;height:40px", "ป้ายที่ทับ");
    plant("left:0;top:400px;width:1600px;height:10px", "กว้างเกินจอ");
    const credit = document.querySelector("[data-map-watermark]")!;
    credit.scrollIntoView({ block: "center", inline: "nearest" });
    const box = credit.getBoundingClientRect();
    plant(`position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`, "บังเครดิต");
  });
  const kinds = (await page.evaluate(scanPage)).map((issue) => issue.kind);
  expect(kinds).toEqual(expect.arrayContaining([
    "overlay-overlap",
    "attribution-covered",
    "fake-back-link",
    "h-overflow",
    "clipped-text",
    "back-link-covered"
  ]));
});
