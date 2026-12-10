# Asset sources and permissions

- **Spacecraft:** original AgriScope sci-fi orbital survey craft authored in Blender 4.5.3 LTS. Ceramic armour, titanium hardware, segmented energy wings and an articulated iris share stable material/pivot batches. No downloaded spacecraft geometry or AI-generated artwork. It is not a Sentinel replica or an AgriScope-owned satellite.
- **Terrain:** original Blender-authored synthetic landscape with a continuous sample plot, raised planting rows, tracks, irrigation canal/banks and a true-geometry instanced tree prototype. This is an illustration, not surveyed land. Runtime dates, values and quality masks reuse the project's existing offline demonstration fixtures; they are not satellite observations or area measurements.
- **Scene 4 regional derivative:** original AgriScope geometry derived from the
  SHA-bound Scene 4 establishing master. The lab-only 774,811-byte mesh carries
  the authored valley, waterways, access, distant ridges, woodland groups and
  riparian land-cover masses in six material batches (42,234 triangles). Source
  master SHA-256: `5ef375387e51165c45e41f08db19c737b40709207e80a901443c3e35bd9f35c5`;
  runtime SHA-256: `2abfb8fca677075c087359a8148ca4fcc704860a874bdf5e33e6774fd137f470`.
  The Hero Field remains a separate runtime derivative so its sample boundary
  and NDVI registration stay independently testable.
- **Scene 4 Hero Field derivative:** original AgriScope `08_EXPORT` geometry from
  the same SHA-bound Scene 4 authoring source, preserving its authored origin,
  orientation, sample boundary and NDVI registration. The lab-only mesh
  is 2,517,582 bytes with 98,743 triangles in 12 semantic material batches;
  runtime SHA-256:
  `2b6bd63d50336983b866b4bf66a9339a8933cde2b70e28f781467056510539e9`.
  Editable derivative SHA-256:
  `76344b57671cb43e798434a5757446cc0069bb9d68207bfccab24b43c7ffed18`.
  The separately accepted Hero Field milestone remains archived and
  integrity-verified at
  `20f30c80278b04a91428b33f4633f18531662a3c2411bea5dfe255737cc967c7`;
  it was not an input to this exporter, and no byte or geometry equivalence is
  claimed between the two Blender files.
- **Scene 4 browser clouds:** original shader volumes authored for this prototype
  from six deterministic lobe arrangements. The owner concept and Blender cloud
  layout informed framing and depth only; no concept pixels or VDB data ship in
  the browser.
- **Earth day map:** NASA Earth Observatory, Blue Marble Next Generation (October 2004). Historical visual composite, not current imagery or Sentinel data. NASA does not endorse AgriScope. Catalog: https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/.
- **Earth clouds:** Solar System Scope, https://www.solarsystemscope.com/textures/, licensed CC BY 4.0. Attribution and modification details below.
- **Earth night:** retained Three.js example `https://threejs.org/examples/textures/planets/earth_lights_2048.png`, downloaded 9 October 2026; NASA Blue Marble credit (Reto Stöckli and Robert Simmon); Three.js distribution MIT.

### earth-day.jpg provenance

- Source: https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-base/october/world.200410.3x5400x2700.jpg
- Content: NASA Earth Observatory Blue Marble Next Generation, October 2004, 5400×2700
- Retrieved: 2026-10-14T11:18:29.939273+00:00
- Usage: NASA media-use guidelines: https://www.nasa.gov/nasa-brand-center/images-and-media/
- Processing: Original JPEG bytes; no geographic alteration
- Source SHA-256: `ccfd9b7a5e5ee601e1466556716bba50ea418f3a8e068ab0194ae0425815b1b0`
- Runtime SHA-256: `ccfd9b7a5e5ee601e1466556716bba50ea418f3a8e068ab0194ae0425815b1b0`

### earth-clouds.jpg provenance

- Source: https://www.solarsystemscope.com/textures/download/8k_earth_clouds.jpg
- Content: Solar System Scope global cloud density texture, source 8192×4096
- Retrieved: 2026-10-14T11:22:26.056102+00:00
- Usage: CC BY 4.0: https://creativecommons.org/licenses/by/4.0/
- Processing chain: original 8192×4096 source → prior runtime 4096×2048 JPEG quality 93, 4:4:4 → current runtime 2048×1024 JPEG quality 93, mozjpeg, 4:4:4. No geographic relocation; linear cloud density/bump data is preserved.
- Source SHA-256: `c792eca228989d36ebb45d3ea6ff1198be5e21a25d70d2fbcb2124ffd14ba7f5`
- Prior runtime SHA-256: `c15373b492a66f057e4fb1427c60d4cd42d34491b5154a6bab686ab0ad646a2b` (3,570,291 bytes; 4096×2048)
- Current runtime SHA-256: `dc64a6fdad2ec0a23f10cfd57002f8d898a1f2cd891f3e7d3408d8d8fd341bbe` (714,957 bytes; 2048×1024)

### Home orbit maps for the 2048-pixel texture limit

The home scene uses these 2048×1024 WebP derivatives of the Earth maps credited above on narrow displays and devices with a 2048-pixel texture limit. All three retain the original equirectangular projection and orientation.

| File | Processing from the credited runtime map | SHA-256 |
| --- | --- | --- |
| `earth-day-2048.webp` | Chromium canvas resize to the home scene's existing 2048×1024 sampling size, WebP quality 90 | `b9faaa8b20172fd971e2ee263f93c3bb821472245e644e95860cd6bd271c8ad9` |
| `earth-clouds-2048.webp` | Solar System Scope cloud density at the original runtime resolution, WebP quality 82, CC BY 4.0 | `2650c5da617dcf9a846e7a3eac206914b6ee54afc7328c745dbfba6762a56999` |
| `earth-night-2048.webp` | Lossless WebP of the decoded night lights at the original resolution | `36ad7e3d179b8f2bd8682cd4d39bf2c0b960159cae5a72e4402aa3bb13cef178` |

### Retired authoring artifacts

The current five-shot entry graph does not load the following historical public
paths. They are marked as temporary authoring artifacts and remain available for
offline import, hash checks and exporter callers.

- Native descent payloads: `field.glb`, `field-world.hdr`, `orbit.glb`,
  `regional.glb` and `clouds.glb` under `models/native-descent/` (19,063,385
  bytes).
- Inactive farmland/tree/Scene 4 meshes: `farmland.mesh.json`,
  `tree.mesh.json`, `scene4-regional.mesh.json`, `scene4-hero.mesh.json` and
  `scene4-context.mesh.json` (9,078,212 bytes).
- Inactive regional atlas and crop/foil/leaf/soil/water surface maps:
  `textures/regional-landscape.png` and the matching `textures/surfaces/*`
  sets (2,576,036 bytes).
- Historical modules `batch.js`, `demo-evidence.js`,
  `descent-atmosphere.js`, `descent-surface.js`, `native-assets.js`,
  `native-journey-manifest.js`, `native-journey.js`, `native-timeline.js`,
  `scene4-context.js`, `scene4-hero.js`, `scene4-regional.js` and
  `survey-corridor.js` (78,335 bytes).

Manual legacy checks remain in `tests/cinematic/native-assets.mjs` and
`tests/cinematic/native-journey.mjs`. Blender authoring callers remain in
`tools/cinematic/blender/build_assets.py`, `runtime_art_transfer.py`,
`surface_maps.py` and `regional_map.py`.

- **Thai font:** Noto Sans Thai, Google Fonts; SIL Open Font License 1.1 is bundled in `fonts/OFL.txt`. Hosted locally so rendering does not depend on Google Fonts at runtime.
- **Three.js:** MIT; pinned 0.170.0 to preserve the supplied project dependency. Vite retains the supplied major version.
- **Edolus:** visual/cinematography reference only. No code, logo, model, audio or texture from Edolus was copied. A local Chrome inspection on 11 October 2026 verified orbital satellite/Earth-limb, pale atmospheric satellite, cloud-layered urban terrain, and dark compute-core scenes. These scenes inform composition, light and material response; no equivalence claim is made.
- **Interactive lab references:** Edolus was re-inspected in a real browser on 23 October 2026 as the primary motion reference. ThreeUI Meridian was selected as a secondary information-hierarchy cue. Aurora Link, MUGEN and Fathomless were inspected through their public preview videos. No ThreeUI Pro access, source, export, model, image or template asset was used. Details and URLs are recorded in `REFERENCE-NOTES.md`.
- **Surface maps:** original AgriScope artwork, MIT (repository LICENSE), generated by `tools/cinematic/blender/surface_maps.py` in Blender. The current five-shot runtime loads only the six 256×256 metal/solar color, normal and roughness maps (180,680 bytes); crop, foil, leaf, soil and water sets remain temporary authoring artifacts. Blender and the existing Three.js 0.170.0 runtime use the same UV-mapped images. No third-party surface texture is included.
- No paid AI services, generated images or subscriptions were used. The owner authorized integration into the AgriScope Next.js application on 10 October 2026.

- Integration source: supplied `/Users/bill/agriscope-cinematic`, version 1.0.0; the original folder is retained unchanged apart from newly recorded evidence. The generated local vendor includes Three.js 0.170.0 and its addons.

### Original regional landscape artwork

`textures/regional-landscape.png` is an original deterministic color bake from
AgriScope's authored synthetic parcel, access-track and irrigation layout.
`textures/surfaces/crop-*.png` contains original planting-aligned blade artwork.
No satellite/reference image pixels are included. These assets use the same
project licence as the other original Blender artwork; Thai aerial references
are guidance only. The regional atlas is illustrative, not observed farm data.
