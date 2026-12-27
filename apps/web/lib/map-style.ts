import type { Map, StyleSpecification } from "maplibre-gl";

// Free basemap for the non-commercial demo: EOxCloudless 2025 (a yearly cloud-free
// Sentinel-2 mosaic, CC BY-NC-SA 4.0, free for non-commercial use with attribution)
// plus EOX's OpenStreetMap label overlay. It is not today's image: the field's own
// latest Sentinel-2 photo is shown separately, on request. NEXT_PUBLIC_MAP_STYLE_URL
// still overrides this with any MapLibre style URL.
const EOX_WMTS = "https://tiles.maps.eox.at/wmts/1.0.0";

export const SATELLITE_BASEMAP_STYLE: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    "eox-cloudless": {
      type: "raster",
      tiles: [`${EOX_WMTS}/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg`],
      tileSize: 256,
      maxzoom: 15,
      attribution:
        '<a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless 2025</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025) · <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a>'
    },
    "eox-labels": {
      type: "raster",
      tiles: [`${EOX_WMTS}/overlay_bright_3857/default/g/{z}/{y}/{x}.png`],
      tileSize: 256,
      maxzoom: 16,
      attribution:
        'Labels © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · Rendering © <a href="https://maps.eox.at" target="_blank" rel="noopener">EOX</a>'
    }
  },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#1f2a22" } },
    { id: "eox-cloudless", type: "raster", source: "eox-cloudless" },
    { id: "eox-labels", type: "raster", source: "eox-labels", paint: { "raster-opacity": 0.85 } }
  ]
};

export function mapStyle(): string | StyleSpecification {
  return process.env.NEXT_PUBLIC_MAP_STYLE_URL || SATELLITE_BASEMAP_STYLE;
}

/** The short credit that must be readable without a tap wherever the full credits are folded away. */
export const SHORT_MAP_CREDIT = process.env.NEXT_PUBLIC_MAP_STYLE_URL
  ? "© OpenStreetMap contributors"
  : "© EOX · © OpenStreetMap contributors";

/**
 * The licences need the credits on the map, not open over it. MapLibre opens a compact
 * credit when its text arrives and closes it on the first drag. The OpenStreetMap
 * attribution guidelines also allow closing it automatically after five seconds, so the
 * box goes away by itself and the ⓘ button opens it again on a tap.
 */
const CREDITS_OPEN_MS = 5000;

export function startWithCreditsClosed(map: Map) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  const arm = () => {
    const credit = map.getContainer().querySelector(".maplibregl-ctrl-attrib.maplibregl-compact");
    if (!credit) return;
    map.off("styledata", arm);
    map.off("sourcedata", arm);
    // A person who opens or closes the credits themselves decides from then on.
    credit.querySelector(".maplibregl-ctrl-attrib-button")?.addEventListener("click", stop, { once: true });
    timer = setTimeout(() => { timer = undefined; credit.classList.remove("maplibregl-compact-show"); }, CREDITS_OPEN_MS);
  };
  map.on("styledata", arm);
  map.on("sourcedata", arm);
  map.once("remove", stop);
}
