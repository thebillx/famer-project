# AgriScope Local Demo

The local demo has one farm with one field, the **real Mae Hia sample**: two archived real Sentinel-2 dates (2 and 12 February 2025) with their real photos and NDVI. They ship with the repository, so no credentials or network access to CDSE are needed.
Newer real dates can still be added with the one-time prefetch below.

## Demo identity

Local demo only:

- Email: `demo@agriscope.local`
- Password: `DemoPass12345`
- Organization: `AgriScope Demo`

Demo seed and prefetch commands refuse `APP_ENV=production`.

## Privacy-safe real demo area

The real demo does not use a named private farmer, customer record, title deed, or cadastral parcel.

The target is one visible field, traced on the 10 m Sentinel-2 photo along the inner edge of the track around it, beside a publicly documented agricultural research location in the Mae Hia agricultural research/demonstration area in Chiang Mai.

User-facing names:

- Farm: **พื้นที่สาธิตแม่เหียะ · Sentinel-2 จริง**
- Field: **หน้าต่างวิเคราะห์แม่เหียะ A · ไม่ใช่ขอบเขตกรรมสิทธิ์**

The polygon is intentionally not presented as a legal parcel or ownership boundary. Do not add a natural-person owner name, phone number, house address, title-deed number, parcel identifier, customer ID, or another identifier that could link the geometry to an individual.

Public context used to choose the area:

- Chiang Mai University describes the Mae Hia agricultural research/demonstration centre as a research, teaching, training, and agricultural technology-transfer facility:
  https://www.cmu.ac.th/th/faculty/agriculture/service
- Published research has documented agricultural study locations inside the Mae Hia research centre. The built-in AOI is a visible field beside a published research-site coordinate, not a copied parcel boundary.

This convention reduces privacy risk for the demo; it is not a legal determination about a specific dataset.

## One-time real Sentinel-2 prefetch

Prerequisites:

- Docker with Compose support is running;
- Python 3.12 environment and repository dependencies are already installed;
- `CDSE_CLIENT_ID` and `CDSE_CLIENT_SECRET` are configured in the shell;
- internet access to Copernicus Data Space Ecosystem.

The prefetch command starts local PostGIS, waits for it to become ready, and applies
Alembic migrations before calling CDSE.

Run:

```bash
npm run demo:prefetch-real
```

Optional bounded parameters can be forwarded:

```bash
npm run demo:prefetch-real -- --days 180 --count 3
```

The command:

1. creates or refreshes the privacy-safe Mae Hia analysis window;
2. searches a bounded Sentinel-2 Level-2A history through CDSE STAC;
3. attempts real NDVI analysis for usable distinct observations;
4. caches up to the requested count of successful real analyses;
5. marks only successfully cached observations as demo-cached real evidence;
6. verifies at least two cached acquisition times inside the searched period and computes a comparison;
7. prints dates/status but never prints CDSE credentials.

The provider remains `cdse_stac`. Cached observations are shown as **Sentinel-2 · เก็บไว้ล่วงหน้า**.

The search period is the only one that counts: if it holds fewer than two usable dates, the command fails and says so, even though the two bundled 2025 dates are already there.

What has a photo and what does not:

- **The two bundled dates** (2 and 12 February 2025) have both NDVI and a true-colour photo. The photos ship in `apps/web/public/product/mae-hia/` and the app shows them without asking any provider.
- **Dates added by the prefetch** have NDVI only. Their true-colour image is not stored, and the app does not request it.

## Start the demo

After dependencies are installed:

```bash
npm run demo
```

The launcher:

- starts local PostGIS;
- applies migrations;
- seeds the real Mae Hia sample and takes the synthetic farm of earlier versions off the farm list (its rows stay in the database);
- keeps dates already prefetched for the same field outline. If the stored demo field has an older outline, it is taken off the list with its rows kept, and a new field is created; run the prefetch again to add newer dates to it;
- starts FastAPI on port 8000;
- starts Next.js on port 3000.

Open:

```text
http://localhost:3000/login
```

Press Ctrl-C in the launcher terminal to stop API and web processes.

## Recommended walkthrough

1. Sign in with the local demo account.
2. Open **พื้นที่สาธิตแม่เหียะ · Sentinel-2 จริง**.
3. Point out that the polygon is an analysis window and not an ownership boundary.
4. Open **หน้าต่างวิเคราะห์แม่เหียะ A · ไม่ใช่ขอบเขตกรรมสิทธิ์**.
5. Show the observation history labelled **Sentinel-2 · เก็บไว้ล่วงหน้า**.
6. Show cached NDVI for two or more real acquisition dates.
7. Switch to change comparison and explain the common-support/quality guardrails.
8. Return to the farm view and show the resulting inspection-priority state.
9. Optionally create a new field using map drawing or WGS84 coordinates.

Do not promise that the real data will always produce a “ควรตรวจ” result. The correct real outcome may instead be “มีผลเปรียบเทียบ” or “ข้อมูลยังไม่พอ”.

## Live provider use

Ordinary non-demo fields retain the existing live CDSE behavior when credentials are configured.

A live search during a presentation should be treated as an optional bonus, not the main demo path.

The local demo is not a production-readiness, legal-compliance, or security-certification claim.
