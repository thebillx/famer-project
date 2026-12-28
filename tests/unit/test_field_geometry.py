import unittest

from packages.geospatial.agriscope_geospatial.field_geometry import sqm_to_rai, validate_field_polygon


VALID_POLYGON = {
    "type": "Polygon",
    "coordinates": [
        [
            [98.9801, 18.7901],
            [98.9811, 18.7901],
            [98.9811, 18.7911],
            [98.9801, 18.7911],
            [98.9801, 18.7901],
        ]
    ],
}


class FieldGeometryTests(unittest.TestCase):
    def test_valid_polygon_is_accepted(self):
        result = validate_field_polygon(VALID_POLYGON)
        self.assertEqual(result.geometry["type"], "Polygon")

    def test_field_larger_than_the_measurement_grid_is_rejected(self):
        def square(side):
            return {"type": "Polygon", "coordinates": [[
                [100.0, 14.0], [100.0 + side, 14.0], [100.0 + side, 14.0 + side], [100.0, 14.0 + side], [100.0, 14.0],
            ]]}

        # The grid is 512 x 512 cells of 0.00009 degrees, 0.04608 degrees a side.
        validate_field_polygon(square(0.046))
        with self.assertRaisesRegex(ValueError, "too large"):
            validate_field_polygon(square(0.0462))

    def test_field_size_counts_part_cells_as_the_measurement_does(self):
        def box(width_cells, height_cells):
            east, north = 100.0 + width_cells * 0.00009, 14.0 + height_cells * 0.00009
            return {"type": "Polygon", "coordinates": [[
                [100.0, 14.0], [east, 14.0], [east, north], [100.0, north], [100.0, 14.0],
            ]]}

        # 600.5 x 436.2 = 261,938 fits in 262,144, but the grid is 601 x 437 = 262,637.
        with self.assertRaisesRegex(ValueError, "too large"):
            validate_field_polygon(box(600.5, 436.2))
        validate_field_polygon(box(598.5, 436.2))

    def test_outline_with_too_many_positions_is_rejected(self):
        def zigzag(count):
            step = 0.04 / count
            top = [[100.0 + step * index, 14.01 + 0.0001 * (index % 2)] for index in range(count)]
            return {"type": "Polygon", "coordinates": [[*top, [100.04, 14.0], [100.0, 14.0], top[0]]]}

        validate_field_polygon(zigzag(1997))
        with self.assertRaisesRegex(ValueError, "too many"):
            validate_field_polygon(zigzag(1998))

    def test_open_ring_is_rejected(self):
        geometry = {
            "type": "Polygon",
            "coordinates": [[[98.0, 18.0], [99.0, 18.0], [99.0, 19.0], [98.0, 19.0]]],
        }
        with self.assertRaisesRegex(ValueError, "closed"):
            validate_field_polygon(geometry)

    def test_self_intersection_is_rejected(self):
        geometry = {
            "type": "Polygon",
            "coordinates": [
                [[98.0, 18.0], [99.0, 19.0], [98.0, 19.0], [99.0, 18.0], [98.0, 18.0]]
            ],
        }
        with self.assertRaisesRegex(ValueError, "self-intersect"):
            validate_field_polygon(geometry)

    def test_approximate_thailand_service_bounds_are_inclusive(self):
        for west, south in ((97.34, 5.61), (105.63, 20.46)):
            east, north = round(west + 0.01, 2), round(south + 0.01, 2)
            geometry = {
                "type": "Polygon",
                "coordinates": [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
            }
            self.assertEqual(validate_field_polygon(geometry).geometry, geometry)

    def test_positions_outside_approximate_thailand_service_bounds_are_rejected(self):
        outside_positions = {
            "west": [97.3399, 13.0],
            "east": [105.6401, 13.0],
            "south": [100.0, 5.6099],
            "north": [100.0, 20.4701],
        }
        for side, outside in outside_positions.items():
            geometry = {
                "type": "Polygon",
                "coordinates": [
                    [outside, [100.01, 13.0], [100.01, 13.01], [100.0, 13.01], outside]
                ],
            }
            with self.subTest(side=side), self.assertRaisesRegex(ValueError, "Thailand"):
                validate_field_polygon(geometry)

    def test_rai_conversion(self):
        self.assertEqual(sqm_to_rai(1600), 1.0)
        self.assertEqual(sqm_to_rai(4000), 2.5)


if __name__ == "__main__":
    unittest.main()
