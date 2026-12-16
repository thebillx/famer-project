from __future__ import annotations

import asyncio
from datetime import UTC, datetime
import math
import unittest
import warnings

import numpy as np
from rasterio.errors import NotGeoreferencedWarning
from rasterio.io import MemoryFile

from apps.api.agriscope_api.providers.cdse_process import (
    CdseProcessClient,
    CdseProcessMalformedResponse,
    CdseProcessNoData,
    context_frame,
)


LATITUDE = 18.79
LONGITUDE = 98.98
M_PER_DEG_LAT = 110_540
M_PER_DEG_LON = 111_320 * math.cos(math.radians(LATITUDE))
ACQUIRED_AT = datetime(2026, 12, 11, 3, 45, 41, tzinfo=UTC)


def square_field(side_m: float, *, width_m: float | None = None) -> dict:
    """A rectangle centred on (LONGITUDE, LATITUDE) sized in metres."""
    half_lon = (width_m or side_m) / 2 / M_PER_DEG_LON
    half_lat = side_m / 2 / M_PER_DEG_LAT
    west, east = LONGITUDE - half_lon, LONGITUDE + half_lon
    south, north = LATITUDE - half_lat, LATITUDE + half_lat
    return {
        "type": "Polygon",
        "coordinates": [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
    }


def frame_metres(frame) -> tuple[float, float]:
    west, south, east, north = frame.bounds
    centre = math.radians((south + north) / 2)
    return (east - west) * 111_320 * math.cos(centre), (north - south) * M_PER_DEG_LAT


def png_with_alpha(alpha: np.ndarray) -> bytes:
    height, width = alpha.shape
    data = np.zeros((4, height, width), dtype="uint8")
    data[0:3] = 120
    data[3] = alpha
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", NotGeoreferencedWarning)
        with MemoryFile() as memory_file:
            with memory_file.open(driver="PNG", width=width, height=height, count=4, dtype="uint8") as dataset:
                dataset.write(data)
            return memory_file.read()


def client(body: bytes) -> CdseProcessClient:
    async def send_token(_url, _form, _timeout):
        return 200, {"access_token": "token", "expires_in": 3600}

    async def send_process(_url, _payload, _token, _timeout):
        return 200, "image/png", body

    return CdseProcessClient(
        client_id="client-id",
        client_secret="client-secret",
        token_url="https://identity.example.test/token",
        process_url="https://process.example.test/process/v1",
        timeout_seconds=15,
        max_cloud_cover_percent=80.0,
        send_token=send_token,
        send_process=send_process,
    )


class ContextFrameTests(unittest.TestCase):
    def assert_square_frame(self, frame, side_m: float, pixels: int) -> None:
        self.assertAlmostEqual(frame.side_metres, side_m, places=6)
        width_m, height_m = frame_metres(frame)
        self.assertAlmostEqual(width_m, side_m, delta=0.01)
        self.assertAlmostEqual(height_m, side_m, delta=0.01)
        self.assertEqual(frame.pixels, pixels)
        west, south, east, north = frame.bounds
        self.assertAlmostEqual((west + east) / 2, LONGITUDE, places=9)
        self.assertAlmostEqual((south + north) / 2, LATITUDE, places=9)

    def test_small_field_gets_the_600_m_minimum_at_10_m_pixels(self):
        self.assert_square_frame(context_frame(square_field(150)), 600, 60)

    def test_pixels_are_never_coarser_than_10_m_below_the_cap(self):
        for extent in (201, 203.4, 333.3, 450.07, 666.6):
            frame = context_frame(square_field(extent))
            self.assertLess(frame.pixels, 512)
            self.assertLessEqual(frame.side_metres / frame.pixels, 10.0)
            # One extra pixel at most: 600 m is the smallest side, so never finer than 600 / 61 m.
            self.assertGreater(frame.side_metres / frame.pixels, 9.8)
        self.assertEqual(context_frame(square_field(201)).pixels, 61)

    def test_medium_field_gets_three_times_its_longest_side(self):
        self.assert_square_frame(context_frame(square_field(300, width_m=400)), 1_200, 120)

    def test_large_field_is_capped_at_2000_m(self):
        self.assert_square_frame(context_frame(square_field(1_000)), 2_000, 200)

    def test_field_beyond_the_cap_still_fits_with_a_10_percent_margin(self):
        self.assert_square_frame(context_frame(square_field(2_500)), 2_750, 275)

    def test_pixels_stop_at_512_for_very_large_fields(self):
        self.assert_square_frame(context_frame(square_field(6_000)), 6_600, 512)

    def test_field_lies_inside_the_frame(self):
        geometry = square_field(1_900)
        west, south, east, north = context_frame(geometry).bounds
        for lon, lat in geometry["coordinates"][0]:
            self.assertTrue(west < lon < east and south < lat < north)

    def test_degenerate_geometry_fails_closed(self):
        with self.assertRaises(CdseProcessMalformedResponse):
            context_frame({"type": "Polygon", "coordinates": []})


class ContextPayloadTests(unittest.TestCase):
    def test_payload_requests_the_frame_bbox_at_exact_acquisition_time(self):
        geometry = square_field(200)
        frame = context_frame(geometry)
        payload = client(b"").build_context_payload(geometry, acquired_at=ACQUIRED_AT)
        bounds = payload["input"]["bounds"]
        self.assertEqual(bounds["bbox"], list(frame.bounds))
        self.assertNotIn("geometry", bounds)
        self.assertEqual(bounds["properties"]["crs"], "http://www.opengis.net/def/crs/OGC/1.3/CRS84")
        self.assertEqual(
            payload["input"]["data"][0]["dataFilter"]["timeRange"],
            {"from": "2026-12-11T03:45:40Z", "to": "2026-12-11T03:45:42Z"},
        )
        self.assertEqual((payload["output"]["width"], payload["output"]["height"]), (60, 60))


class ContextQualityTests(unittest.TestCase):
    # A 200 m field in a 600 m frame owns pixels 20..39 on both axes.
    GEOMETRY = square_field(200)

    def render(self, alpha: np.ndarray):
        return asyncio.run(
            client(png_with_alpha(alpha)).render_true_color_context(self.GEOMETRY, acquired_at=ACQUIRED_AT)
        )

    def test_clouds_outside_the_field_do_not_lower_quality(self):
        alpha = np.zeros((60, 60), dtype="uint8")
        alpha[15:45, 15:45] = 255
        preview = self.render(alpha)
        self.assertEqual(preview.valid_pixel_ratio, 1.0)
        self.assertEqual(preview.frame, context_frame(self.GEOMETRY))

    def test_quality_counts_only_the_field_pixels(self):
        alpha = np.full((60, 60), 255, dtype="uint8")
        alpha[:30, :] = 0
        self.assertAlmostEqual(self.render(alpha).valid_pixel_ratio, 0.5, delta=0.06)

    def test_clear_surroundings_with_a_covered_field_are_no_data(self):
        alpha = np.full((60, 60), 255, dtype="uint8")
        alpha[15:45, 15:45] = 0
        with self.assertRaises(CdseProcessNoData):
            self.render(alpha)

    def test_unexpected_raster_size_fails_closed(self):
        with self.assertRaises(CdseProcessMalformedResponse):
            self.render(np.full((59, 60), 255, dtype="uint8"))

    def test_sub_pixel_field_still_owns_the_pixels_it_touches(self):
        geometry = square_field(4)
        preview = asyncio.run(
            client(png_with_alpha(np.full((60, 60), 255, dtype="uint8"))).render_true_color_context(
                geometry, acquired_at=ACQUIRED_AT
            )
        )
        self.assertEqual(preview.valid_pixel_ratio, 1.0)


if __name__ == "__main__":
    unittest.main()
