import type { StyleSpecification } from "maplibre-gl";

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
      // EOX has no labels past 14; stretched ones turn into huge blurred letters.
      maxzoom: 14,
      attribution:
        'Labels © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · Rendering © <a href="https://maps.eox.at" target="_blank" rel="noopener">EOX</a>'
    }
  },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#1f2a22" } },
    { id: "eox-cloudless", type: "raster", source: "eox-cloudless" },
    { id: "eox-labels", type: "raster", source: "eox-labels", maxzoom: 14, paint: { "raster-opacity": 0.85 } }
  ]
};

export type MapView = { center: [number, number]; zoom: number };

/** Rice land in the central plain: what a person with no fields sees, before and while drawing the first one. */
export const FIRST_FIELD_VIEW: MapView = { center: [100.13, 14.52], zoom: 13 };

export function mapStyle(): string | StyleSpecification {
  return process.env.NEXT_PUBLIC_MAP_STYLE_URL || SATELLITE_BASEMAP_STYLE;
}

/** The short credit that must be readable without a tap wherever the full credits are folded away. */
export const SHORT_MAP_CREDIT = process.env.NEXT_PUBLIC_MAP_STYLE_URL
  ? "© OpenStreetMap contributors"
  : "© EOX · © OpenStreetMap contributors";
