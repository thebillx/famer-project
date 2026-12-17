# Mae Hia NDVI sample

Contains modified Copernicus Sentinel data (2025).

Two real Sentinel-2B Level-2A dates of one field, band 1 NDVI and band 2 validity, on the
29 x 28 CRS84 grid the live pipeline uses for this field. Cells outside the field are invalid.
Nearest-neighbour samples of the 10 m rasters behind `apps/web/public/product/mae-hia/`
(sources and method: its `CREDITS.md`). Only `scripts/demo_seed.py` reads these files.

The means differ slightly from the Home page (0.561 to 0.578 here, 0.562 to 0.579 there)
because Home counts 382 native UTM pixels and this grid has 397 cells in the field.
