import { expect, test } from "@playwright/test";

test("farmer creates farm, draws field, saves, and sees it after reload", async ({ page }) => {
  let submittedGeometry: unknown;
  let ndviRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/v1\/farms\/[^/]+\/fields$/.test(new URL(request.url()).pathname)) {
      submittedGeometry = request.postDataJSON()?.geometry;
    }
    if (request.method() === "GET" && /\/api\/v1\/fields\/[^/]+\/satellite\/ndvi-summary$/.test(new URL(request.url()).pathname)) {
      ndviRequests += 1;
    }
  });
  const email = `field-${Date.now()}@example.com`;
  await page.goto("/login");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน").fill("StrongPass12345");
  await page.getByLabel("ชื่อของคุณ").fill("Field Farmer");
  await page.getByLabel("ชื่อองค์กร").fill("Field Org");
  await page.locator("form").getByRole("button", { name: "สมัครสมาชิก", exact: true }).click();
  await expect(page).toHaveURL(/\/farms$/);

  await page.getByRole("link", { name: "วาดแปลงแรก", exact: true }).click();
  await expect(page).toHaveURL(/\/farms\/new$/);
  await page.getByLabel("ชื่อแปลง").fill("แปลง 1");
  await page.getByLabel("ชื่อพื้นที่").fill("North Farm");
  await page.getByLabel("จังหวัด").fill("Chiang Mai");
  // Nothing is created until the person saves, so the server's own limits are checked on a separate area.
  const farmId = await page.evaluate(async () => {
    const csrfToken = document.cookie.split("; ").find((entry) => entry.startsWith("agriscope_csrf="))?.split("=")[1];
    const organizations = await (await fetch("http://localhost:8000/api/v1/organizations", { credentials: "include" })).json();
    const farms = await (await fetch("http://localhost:8000/api/v1/farms", { credentials: "include" })).json();
    if (farms.length) throw new Error("the add page created an area before saving");
    const created = await fetch("http://localhost:8000/api/v1/farms", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(csrfToken ?? "") },
      body: JSON.stringify({ organization_id: organizations[0].id, name: "Bounds check", province: null })
    });
    return (await created.json()).id as string;
  });
  const bypassResult = await page.evaluate(async (currentFarmId) => {
    const csrfToken = document.cookie
      .split("; ")
      .find((entry) => entry.startsWith("agriscope_csrf="))
      ?.split("=")[1];
    const outsideResponse = await fetch(`http://localhost:8000/api/v1/farms/${currentFarmId}/fields`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": decodeURIComponent(csrfToken ?? "")
      },
      body: JSON.stringify({
        name: "Outside service bounds",
        geometry: {
          type: "Polygon",
          coordinates: [[[97.33, 13], [97.35, 13], [97.35, 13.01], [97.33, 13.01], [97.33, 13]]]
        }
      })
    });
    const outsideBody = await outsideResponse.json();
    const fieldsResponse = await fetch(`http://localhost:8000/api/v1/farms/${currentFarmId}/fields`, {
      credentials: "include"
    });
    const fields = await fieldsResponse.json();
    return {
      status: outsideResponse.status,
      errorCode: outsideBody.error?.code,
      fieldCount: Array.isArray(fields) ? fields.length : null
    };
  }, farmId);
  expect(bypassResult).toEqual({ status: 422, errorCode: "invalid_geometry", fieldCount: 0 });

  await expect(page.getByRole("heading", { level: 1, name: "เพิ่มแปลง", exact: true })).toBeVisible();
  const map = page.locator(".maplibregl-canvas");
  const mapContainer = page.getByLabel("Field map");
  const mapSurface = page.locator("[data-entry-mode]");
  await expect(mapContainer).toHaveAttribute("data-map-style-url", /tiles\.openfreemap\.org|style/);
  await expect(mapContainer).toHaveAttribute("data-map-bounds", "97.34,5.61,105.64,20.47");
  await expect(page.getByText("กำลังโหลดแผนที่…", { exact: true })).toBeHidden();
  const box = await map.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  await map.click({ position: { x: box.width * 0.35, y: box.height * 0.35 } });
  await map.click({ position: { x: box.width * 0.65, y: box.height * 0.35 } });
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "2");
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.52, { steps: 4 });
  await page.mouse.up();
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "2");
  await page.getByRole("button", { name: /กรอกพิกัด/ }).click();
  const coordinatePanel = page.getByLabel("เพิ่มจุดด้วยพิกัด");
  await expect(coordinatePanel).toBeVisible();
  await page.getByRole("button", { name: "ล้างขอบเขต" }).click();
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "0");

  const latitude = page.getByLabel("ละติจูด");
  const longitude = page.getByLabel("ลองจิจูด");
  await expect(page.getByText("เช่น 18.7901", { exact: true })).toBeVisible();
  await expect(page.getByText("เช่น 98.9801", { exact: true })).toBeVisible();
  const outsideCoordinates = [
    ["13", "97.3399"],
    ["13", "105.6401"],
    ["5.6099", "100"],
    ["20.4701", "100"]
  ];
  for (const [lat, lng] of outsideCoordinates) {
    await latitude.fill(lat);
    await longitude.fill(lng);
    await page.getByRole("button", { name: /เพิ่มจุดที่ \d+/ }).click();
    await expect(
      page.getByText("พิกัดต้องอยู่ในกรอบพื้นที่ให้บริการประเทศไทยโดยประมาณ", { exact: true })
    ).toBeVisible();
    await expect(mapContainer).toHaveAttribute("data-vertex-count", "0");
  }

  for (const [lat, lng] of [
    ["18.7901", "98.9801"],
    ["18.7911", "98.9811"],
    ["18.7911", "98.9801"],
    ["18.7901", "98.9811"]
  ]) {
    await latitude.fill(lat);
    await longitude.fill(lng);
    await page.getByRole("button", { name: /เพิ่มจุดที่ \d+/ }).click();
  }
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "4");
  await expect(mapContainer).toHaveAttribute("data-polygon-preview", "invalid");
  await expect(page.locator('[data-validation="self-intersection"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toBeDisabled();
  const crossedMarkers = mapContainer.locator(".as-field-vertex-marker");
  await expect(crossedMarkers).toHaveCount(4);
  await mapContainer.scrollIntoViewIfNeeded();
  const crossing = await crossedMarkers.evaluateAll(([first, second]) => {
    const a = first.getBoundingClientRect(), b = second.getBoundingClientRect();
    return { x: Math.round((a.left + a.width / 2 + b.left + b.width / 2) / 2),
      y: Math.round((a.top + a.height / 2 + b.top + b.height / 2) / 2) };
  });
  // At the center of the bow tie the two red edges must actually be painted.
  await expect.poll(async () => {
    const png = await page.screenshot({ clip: { x: crossing.x - 4, y: crossing.y - 4, width: 9, height: 9 } });
    return page.evaluate(async (base64) => {
      const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
      const image = await createImageBitmap(blob);
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      image.close();
      const pixels = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
      return pixels.some((red, i) => i % 4 === 0 && red > 120 && red > 2 * pixels[i + 1] && red > 2 * pixels[i + 2]);
    }, png.toString("base64"));
  }).toBe(true);
  await page.getByRole("button", { name: "ย้อนกลับ 1 จุด" }).click();
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "3");
  await expect(mapContainer).toHaveAttribute("data-polygon-preview", "ready");
  await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toBeEnabled();
  await page.getByRole("button", { name: "ล้างขอบเขต" }).click();

  await latitude.fill("18.7901");
  await longitude.fill("98.9801");
  await longitude.press("Enter");
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "1");
  await expect(page.getByText("จุด 1 · 18.790100, 98.980100")).toBeVisible();

  await latitude.fill("18.7901");
  await longitude.fill("98.9801");
  await page.getByRole("button", { name: /เพิ่มจุดที่ \d+/ }).click();
  await expect(page.getByText("พิกัดนี้ถูกเพิ่มแล้ว", { exact: true })).toBeVisible();
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "1");

  for (const [lat, lng] of [
    ["18.7901", "98.9811"],
    ["18.7911", "98.9811"],
    ["18.7911", "98.9801"]
  ]) {
    await latitude.fill(lat);
    await longitude.fill(lng);
    await page.getByRole("button", { name: /เพิ่มจุดที่ \d+/ }).click();
  }
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "4");
  await expect(mapContainer).toHaveAttribute("data-map-ready", "true");
  await expect(mapContainer).toHaveAttribute("data-polygon-preview", "ready");
  const numberedMarkers = page.locator(".maplibregl-marker.as-field-vertex-marker");
  await expect(numberedMarkers).toHaveCount(4);
  await page.getByRole("button", { name: /วาดบนแผนที่/ }).click();
  await expect(mapSurface).toHaveAttribute("data-entry-mode", "map");
  await expect(numberedMarkers).toHaveCount(4);
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.54, box.y + box.height * 0.54, { steps: 4 });
  await page.mouse.up();
  await expect(numberedMarkers).toHaveCount(4);
  const saved = page.waitForResponse((response) =>
    response.request().method() === "POST" &&
    /^\/api\/v1\/farms\/[^/]+\/fields$/.test(new URL(response.url()).pathname)
  );
  await page.getByRole("button", { name: "บันทึกแปลง" }).click();
  const response = await saved;
  expect(response.status()).toBe(201);
  const { area_rai, area_sqm } = await response.json();
  expect(Number(area_sqm)).toBeGreaterThan(0);
  expect(Number(area_rai)).toBeGreaterThan(0);

  await expect.poll(() => submittedGeometry).toEqual({
    type: "Polygon",
    coordinates: [[
      [98.9801, 18.7901],
      [98.9811, 18.7901],
      [98.9811, 18.7911],
      [98.9801, 18.7911],
      [98.9801, 18.7901]
    ]]
  });

  const fieldRow = page.getByRole("list", { name: "แปลงที่บันทึกไว้" }).getByRole("button", { name: /^แปลง 1/ });
  const inspector = page.getByLabel("รายละเอียดแปลงที่เลือก");
  await expect(page).toHaveURL(/\/farms\/[^/]+\?field=/);
  await expect(page.getByRole("heading", { level: 1, name: "North Farm" })).toBeVisible();
  await expect(fieldRow).toHaveAttribute("aria-pressed", "true");
  await inspector.getByText("ดูภาพย้อนหลังและตัวเลข", { exact: true }).click();
  await page.getByRole("button", { name: "หาภาพล่าสุด" }).click();
  await expect(page.getByText("พบภาพล่าสุด")).toBeVisible();
  await expect(page.getByText("ดาวเทียม Sentinel-2", { exact: true })).toBeVisible();
  await expect(page.getByText("12.4%")).toBeVisible();
  await expect(page.getByRole("button", { name: "ดูภาพสีจริงของแปลง" })).toHaveCount(0);
  expect(ndviRequests).toBe(0);
  // The found image joins the list of dates, and is measured only when the person asks.
  const found = inspector.getByRole("group", { name: "เลือกวันที่ของภาพ" }).getByRole("button");
  await expect(found).toHaveText(/30 ก\.ค\..*ยังไม่ได้วัด/);
  await page.reload();
  await expect(fieldRow).toHaveAttribute("aria-pressed", "true");
  await inspector.getByText("ดูภาพย้อนหลังและตัวเลข", { exact: true }).click();
  await expect(page.getByText("พบภาพล่าสุด")).toBeVisible();
  await expect(page.getByText("ดาวเทียม Sentinel-2", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "ดูภาพสีจริงของแปลง" })).toHaveCount(0);
  await expect(found).toHaveText(/ยังไม่ได้วัด/);
  expect(ndviRequests).toBe(0);
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
});

test("field draft stays recoverable when the base map is unavailable", async ({ page }) => {
  let blockStyle = true;
  await page.route("**/styles/liberty*", (route) => (blockStyle ? route.abort() : route.continue()));

  const email = `field-map-fallback-${Date.now()}@example.com`;
  await page.goto("/login");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน").fill("StrongPass12345");
  await page.getByLabel("ชื่อของคุณ").fill("Fallback Farmer");
  await page.getByLabel("ชื่อองค์กร").fill("Fallback Org");
  await page.locator("form").getByRole("button", { name: "สมัครสมาชิก", exact: true }).click();
  await expect(page).toHaveURL(/\/farms$/);

  await page.getByRole("link", { name: "วาดแปลงแรก", exact: true }).click();
  await page.getByLabel("ชื่อแปลง").fill("แปลงสำรอง");
  await page.getByLabel("ชื่อพื้นที่").fill("Fallback Farm");

  const mapContainer = page.getByLabel("Field map");
  await expect(mapContainer).toHaveAttribute("data-map-status", "error");
  await expect(page.getByRole("button", { name: "ลองโหลดอีกครั้ง" })).toBeVisible();
  await page.getByRole("button", { name: /กรอกพิกัด/ }).click();

  const latitude = page.getByLabel("ละติจูด");
  const longitude = page.getByLabel("ลองจิจูด");
  const corners = [
    ["18.7901", "98.9801"],
    ["18.7911", "98.9811"],
    ["18.7911", "98.9801"],
    ["18.7901", "98.9811"]
  ];
  for (const [index, [lat, lng]] of corners.entries()) {
    await latitude.fill(lat);
    await longitude.fill(lng);
    await page.getByRole("button", { name: `เพิ่มจุดที่ ${index + 1}`, exact: true }).click();
    await expect(mapContainer).toHaveAttribute("data-vertex-count", String(index + 1));
    await expect(latitude).toBeFocused();
  }

  const fallback = page.getByLabel("ตัวอย่างขอบเขตจากพิกัด");
  await expect(fallback).toBeVisible();
  await expect(fallback.locator("text")).toHaveCount(4);
  await expect(mapContainer).toHaveAttribute("data-polygon-preview", "invalid");
  await expect(page.getByText(/ขอบเขตพร้อมบันทึก|พร้อมบันทึกแปลง/)).toHaveCount(0);
  await expect(page.locator('[data-validation="self-intersection"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toBeDisabled();

  await page.getByRole("button", { name: "ย้อนกลับ 1 จุด" }).click();
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "3");
  await expect(mapContainer).toHaveAttribute("data-polygon-preview", "ready");
  await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toBeEnabled();

  blockStyle = false;
  await fallback.getByRole("button", { name: "ลองโหลดอีกครั้ง" }).click();
  await expect(mapContainer).toHaveAttribute("data-map-status", "ready");
  await expect(fallback).toHaveCount(0);
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "3");
  await expect(page.locator(".maplibregl-marker.as-field-vertex-marker")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toBeEnabled();
});


test("farmer can create a field using the map-only path on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `field-map-${Date.now()}@example.com`;

  await page.goto("/login");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน").fill("StrongPass12345");
  await page.getByLabel("ชื่อของคุณ").fill("Map Farmer");
  await page.getByLabel("ชื่อองค์กร").fill("Map Org");
  await page.locator("form").getByRole("button", { name: "สมัครสมาชิก", exact: true }).click();
  await expect(page).toHaveURL(/\/farms$/);

  await page.getByRole("link", { name: "วาดแปลงแรก", exact: true }).click();
  await page.getByLabel("ชื่อพื้นที่").fill("Mobile Farm");
  await page.getByLabel("ชื่อแปลง").fill("แปลงแผนที่");
  await expect(page.getByRole("button", { name: /วาดบนแผนที่/ })).toHaveAttribute("aria-pressed", "true");

  const mapContainer = page.getByLabel("Field map");
  const map = page.locator(".maplibregl-canvas");
  await expect(page.getByText("กำลังโหลดแผนที่…", { exact: true })).toBeHidden();
  const box = await map.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  const corners = [
    { x: box.width * 0.35, y: box.height * 0.35 },
    { x: box.width * 0.65, y: box.height * 0.35 },
    { x: box.width * 0.65, y: box.height * 0.65 },
    { x: box.width * 0.35, y: box.height * 0.65 }
  ];
  const draw = async () => {
    for (const position of corners) await map.click({ position });
  };

  // Zoomed out to the whole country, the same four taps outline half of it.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let turn = 0; turn < 14; turn++) {
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(500);
  await draw();
  await expect(page.getByText("แปลงใหญ่เกินไป ซูมเข้าใกล้แปลงแล้ววาดใหม่", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toBeDisabled();
  await page.getByRole("button", { name: /ล้าง/ }).click();
  await expect(mapContainer).toHaveAttribute("data-vertex-count", "0");
  await expect(async () => {
    const clear = page.getByRole("button", { name: /ล้าง/ });
    if (await clear.isVisible()) await clear.click();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let turn = 0; turn < 6; turn++) {
      await page.mouse.wheel(0, -500);
      await page.waitForTimeout(100);
    }
    await page.waitForTimeout(500);
    await draw();
    await expect(page.getByText("พร้อมบันทึก", { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });

  await expect(mapContainer).toHaveAttribute("data-vertex-count", "4");
  await expect(page.getByText("พร้อมบันทึก", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "บันทึกแปลง" })).toBeEnabled();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);

  await page.getByRole("button", { name: "บันทึกแปลง" }).click();
  const opened = page.getByLabel("รายละเอียดแปลงที่เลือก").getByRole("heading", { level: 2, name: "แปลงแผนที่" });
  await expect(opened).toBeVisible();
  await page.reload();
  await expect(opened).toBeVisible();
});
