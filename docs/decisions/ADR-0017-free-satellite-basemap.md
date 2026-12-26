# ADR-0017 — Free satellite basemap and on-request field photo

Accepted on 26 December 2026. The owner chose this for the non-profit demo; the project has a standing rule that nothing may cost money.

The default map style was an OpenFreeMap street map. The owner wanted the satellite look of the Copernicus Browser without paying for imagery or spending CDSE quota on every pan.

The default basemap is now EOxCloudless 2025, served by EOX IT Services GmbH from `tiles.maps.eox.at`. It is a yearly, cloud-free Sentinel-2 mosaic at 10 m, with EOX's OpenStreetMap label overlay on top. The style lives in `apps/web/lib/map-style.ts`. `NEXT_PUBLIC_MAP_STYLE_URL` still overrides it: CI and Playwright set it to OpenFreeMap, so browser tests never depend on EOX.

Licence terms (cloudless.eox.at, read 26 December 2026):

- The 2018 to 2025 layers are CC BY-NC-SA 4.0.
- They are free for non-commercial use only, with legible attribution near the map, and need no key or registration.
- Commercial use needs a paid EOX licence. This choice is valid only while AgriScope stays non-commercial.
- The map credits name EOX IT Services GmbH, "Contains modified Copernicus Sentinel data 2025", the licence, and OpenStreetMap contributors with EOX rendering for the labels.

The mosaic is not today's image. The field page therefore adds a "ภาพจริง" (true colour) layer showing that field's own Sentinel-2 image for the selected date:

- It calls the existing observation preview endpoint (`view=context`) only after the person picks the layer. This matches the preview contract, which allows no automatic provider request.
- The image is kept for the page's lifetime.
- The Mae Hia demo window uses the real photos already shipped with the app, with no request.
- This uses the free CDSE quota, whose overage is set to zero, so it cannot be billed.

Exit path: before any commercial use, set `NEXT_PUBLIC_MAP_STYLE_URL` back to an unrestricted style such as OpenFreeMap, or buy an EOX licence. No data or API changes depend on the basemap.
