import math
import unittest

from packages.geospatial.agriscope_geospatial.ndvi_guidance import (
    BAND_EDGES,
    STABLE_TOLERANCE,
    all_guidance,
    ndvi_change_code,
    ndvi_change_guidance,
    ndvi_level_code,
    ndvi_level_guidance,
)
from packages.geospatial.agriscope_geospatial.safe_language import is_prohibited_phrase

# Words that would turn greenness guidance into a diagnosis or a prescription.
DIAGNOSIS_WORDS = ("โรค", "แมลง", "ศัตรูพืช", "เชื้อรา", "ปุ๋ย", "สารเคมี", "ยาฆ่า", "ขาดน้ำ", "น้ำท่วม", "ขาดธาตุ")


class NdviLevelTests(unittest.TestCase):
    def test_band_edges_match_legend(self):
        self.assertEqual(BAND_EDGES, (0.2, 0.4, 0.6))

    def test_values_inside_each_band(self):
        cases = {
            -1.0: "VERY_LOW",
            -0.05: "VERY_LOW",
            0.0: "VERY_LOW",
            0.1999: "VERY_LOW",
            0.2: "LOW",
            0.3: "LOW",
            0.3999: "LOW",
            0.4: "MODERATE",
            0.55: "MODERATE",
            0.5999: "MODERATE",
            0.6: "HIGH",
            0.85: "HIGH",
            1.0: "HIGH",
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                self.assertEqual(ndvi_level_code(value), expected)
                self.assertEqual(ndvi_level_guidance(value).code, expected)

    def test_floating_point_neighbours_of_edges(self):
        for edge, below, above in ((0.2, "VERY_LOW", "LOW"), (0.4, "LOW", "MODERATE"), (0.6, "MODERATE", "HIGH")):
            with self.subTest(edge=edge):
                self.assertEqual(ndvi_level_code(math.nextafter(edge, 0.0)), below)
                self.assertEqual(ndvi_level_code(edge), above)

    def test_invalid_values_are_rejected(self):
        for value in (math.nan, math.inf, -math.inf, 1.0001, -1.0001):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    ndvi_level_code(value)

    def test_tones(self):
        self.assertEqual(ndvi_level_guidance(0.1).tone, "watch")
        self.assertEqual(ndvi_level_guidance(0.3).tone, "neutral")
        self.assertEqual(ndvi_level_guidance(0.5).tone, "neutral")
        self.assertEqual(ndvi_level_guidance(0.7).tone, "positive")


class NdviChangeTests(unittest.TestCase):
    def code(self, *, assessable=True, area=0.0, delta=0.0):
        return ndvi_change_code(assessable=assessable, changed_area_sqm=area, ndvi_delta=delta)

    def test_any_area_at_threshold_means_inspect(self):
        self.assertEqual(self.code(area=0.01, delta=0.2), "INSPECT")
        self.assertEqual(self.code(area=1500.0, delta=-0.25), "INSPECT")

    def test_mean_delta_bands_without_area(self):
        cases = {
            -0.09: "DECREASED",
            -STABLE_TOLERANCE: "DECREASED",
            math.nextafter(-STABLE_TOLERANCE, 0.0): "STABLE",
            -0.004: "STABLE",
            0.0: "STABLE",
            0.029: "STABLE",
            STABLE_TOLERANCE: "INCREASED",
            0.25: "INCREASED",
        }
        for delta, expected in cases.items():
            with self.subTest(delta=delta):
                self.assertEqual(self.code(delta=delta), expected)

    def test_insufficient_never_maps_to_normal(self):
        self.assertEqual(self.code(assessable=False, area=0.0, delta=0.0), "NOT_ASSESSABLE")
        self.assertEqual(ndvi_change_code(assessable=True, changed_area_sqm=None, ndvi_delta=0.0), "NOT_ASSESSABLE")
        self.assertEqual(ndvi_change_code(assessable=True, changed_area_sqm=0.0, ndvi_delta=None), "NOT_ASSESSABLE")
        self.assertEqual(self.code(area=math.nan, delta=0.0), "NOT_ASSESSABLE")
        self.assertEqual(self.code(area=-1.0, delta=0.0), "NOT_ASSESSABLE")
        self.assertEqual(self.code(area=0.0, delta=math.inf), "NOT_ASSESSABLE")
        guidance = ndvi_change_guidance(assessable=False, changed_area_sqm=None, ndvi_delta=None)
        self.assertEqual(guidance.tone, "insufficient")
        self.assertNotIn(guidance.tone, {"positive", "neutral"})

    def test_tones(self):
        self.assertEqual(ndvi_change_guidance(assessable=True, changed_area_sqm=10.0, ndvi_delta=-0.2).tone, "watch")
        self.assertEqual(ndvi_change_guidance(assessable=True, changed_area_sqm=0.0, ndvi_delta=-0.05).tone, "watch")
        self.assertEqual(ndvi_change_guidance(assessable=True, changed_area_sqm=0.0, ndvi_delta=0.0).tone, "neutral")
        self.assertEqual(ndvi_change_guidance(assessable=True, changed_area_sqm=0.0, ndvi_delta=0.05).tone, "positive")


class OverviewGuidanceTests(unittest.TestCase):
    def test_overview_status_mapping(self):
        from packages.geospatial.agriscope_geospatial.ndvi_guidance import overview_change_guidance

        self.assertEqual(overview_change_guidance(status="NEEDS_INSPECTION", ndvi_delta=0.2).code, "INSPECT")
        unconfirmed = overview_change_guidance(status="AWAITING_CONFIRMATION", ndvi_delta=-0.43)
        self.assertEqual((unconfirmed.code, unconfirmed.tone), ("UNCONFIRMED", "insufficient"))
        self.assertEqual(overview_change_guidance(status="MEASURED", ndvi_delta=0.10).code, "INCREASED")
        self.assertEqual(overview_change_guidance(status="MEASURED", ndvi_delta=0.017).code, "STABLE")
        self.assertEqual(overview_change_guidance(status="MEASURED", ndvi_delta=-0.05).code, "DECREASED")
        self.assertEqual(overview_change_guidance(status="MEASURED", ndvi_delta=None).code, "NOT_ASSESSABLE")
        self.assertEqual(overview_change_guidance(status="NOT_ASSESSABLE", ndvi_delta=None).code, "NOT_ASSESSABLE")
        self.assertIsNone(overview_change_guidance(status="FIRST_OBSERVATION", ndvi_delta=None))
        self.assertIsNone(overview_change_guidance(status="NO_ANALYSIS", ndvi_delta=None))


class GuidanceLanguageTests(unittest.TestCase):
    def test_every_message_is_complete_and_versioned(self):
        codes = set()
        for guidance in all_guidance():
            with self.subTest(code=guidance.code):
                self.assertTrue(guidance.title.strip())
                self.assertTrue(guidance.meaning.strip())
                self.assertGreaterEqual(len(guidance.actions), 1)
                self.assertTrue(guidance.caution.strip())
                self.assertEqual(guidance.policy_version, "agriscope-ndvi-guidance-v1")
                codes.add(guidance.code)
        self.assertEqual(codes, {"VERY_LOW", "LOW", "MODERATE", "HIGH", "INSPECT", "UNCONFIRMED", "DECREASED", "STABLE", "INCREASED", "NOT_ASSESSABLE"})

    def test_no_diagnosis_or_prescription(self):
        for guidance in all_guidance():
            for text in (guidance.title, guidance.meaning, guidance.caution, *guidance.actions):
                with self.subTest(code=guidance.code, text=text):
                    self.assertFalse(is_prohibited_phrase(text))
                    for word in DIAGNOSIS_WORDS:
                        self.assertNotIn(word, text)


class GuidanceResponseContractTests(unittest.TestCase):
    def test_every_message_fits_the_api_model(self):
        from apps.api.agriscope_api.api.v1.satellite import NdviGuidanceResponse, _guidance_response

        for guidance in all_guidance():
            with self.subTest(code=guidance.code):
                body = _guidance_response(guidance).model_dump()
                self.assertEqual(body["code"], guidance.code)
                self.assertEqual(body["actions"], list(guidance.actions))
                NdviGuidanceResponse.model_validate(body)

    def test_api_model_rejects_empty_text_and_extra_fields(self):
        from pydantic import ValidationError

        from apps.api.agriscope_api.api.v1.satellite import NdviGuidanceResponse, _guidance_response

        valid = _guidance_response(ndvi_level_guidance(0.7)).model_dump()
        for broken in ({**valid, "title": ""}, {**valid, "actions": []}, {**valid, "actions": [""]}, {**valid, "extra": 1}):
            with self.subTest(broken=broken):
                with self.assertRaises(ValidationError):
                    NdviGuidanceResponse.model_validate(broken)


if __name__ == "__main__":
    unittest.main()
