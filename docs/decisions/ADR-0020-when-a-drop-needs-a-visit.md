# ADR-0020: When a greenness drop asks for a visit

Status: Accepted by the owner on 2026-12-30 for the trial. The numbers are provisional.
Date: 2026-12-30

## Context

A field became "ควรไปดู" when any changed cell existed (ADR-0010: NDVI fell by 0.10 or more).
Nine real places were compared with the real satellite on 2026-12-30: six were flagged. One was
flagged for a single cell, and one of 347 rai for 0.4 rai. Another fell from 0.45 to 0.02 in five
days over nearly all of its compared cells, which one unclear image can also cause. A warning that
is up most of the time is not believed.

## Decision

1. **Extent.** A field needs a visit when the changed area covers at least **5% of the field, or
   2 rai**. A smaller drop is `MEASURED`: its `changed_area_rai` is still returned and shown, and
   the page says that it is small, never that nothing changed.
2. **One sudden image waits.** When at least 90% of the compared cells changed and the compared
   mean fell by 0.35 or more, the status is the new `AWAITING_CONFIRMATION`. It is not a visit
   request and never counts as normal. The page says that the image may be unclear or the field
   just harvested, and that a person who did not harvest can go now.
3. **The next image confirms.** If the image before the latest was such a drop, the latest is
   compared with the image **before the drop**. A lasting drop becomes `NEEDS_INSPECTION`; a
   recovered field becomes `MEASURED`. Comparing low with low would have hidden a real loss.
4. The rule lives in `packages/geospatial/agriscope_geospatial/inspection_rule.py`. What counts as
   a changed cell, the support gates and the change map (ADR-0010) stay the same.
5. **API.** The overview `status` gains one value, `AWAITING_CONFIRMATION`, with guidance code
   `UNCONFIRMED`. No table changes. The visit mark (ADR-0018) still needs `NEEDS_INSPECTION`.

## Searches

The free catalog answered 429 to more than about four searches at once. One process now runs at
most three at a time and tries a refused one again after 1, 2 and 4 seconds.

## Consequences

- A real loss over a whole field can be flagged one image (about five days) later.
- Small patches in large fields are shown but not flagged.
- The numbers come from nine places and no field visits. They must be reviewed with the trial's
  visit marks.
- A person who goes while the drop still waits cannot mark the visit until the next image confirms.
- The daily job is a process of its own, so it and the API together can pass four searches; the
  retries cover that.
