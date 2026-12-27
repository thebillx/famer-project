# ADR-0018: "ไปดูแล้ว" field visit mark

Status: Accepted for a local feature branch. On 2026-12-27 the owner was asked for a
design draft of this button and answered to go ahead and complete it. The options below
were chosen by the implementer and stay open to the owner's change before merge.
Date: 2026-12-27

## Context

The farm overview flags a field "ควรไปดู" (`NEEDS_INSPECTION`) when NDVI fell past the
canonical threshold between its two latest measured images. The flag is computed on every
read, so it stays up until a newer image is measured. A person who already walked the field
cannot say so, and the field keeps the first place in the visit order. This is item 3 of the
owner-approved MVP list.

`alert_events` in `0001_core_schema.sql` is a design file that Alembic never runs, and it
needs alert rules that do not exist. It is not used here.

## Decision

1. **A mark, not a new measurement.** `status`, `needs_inspection` and every measured value
   stay as the satellite evidence says. A visited field is never reported as normal. The
   overview item gains one field, `visited_at`, set only on a `NEEDS_INSPECTION` item.
2. **Bound to the latest image and the current boundary.** The mark is stored for
   `(observation_id, geometry_hash)`. When a newer measured image shows a drop again, the
   field returns to "ควรไปดู" by itself. A changed boundary does the same, because it may
   include ground nobody walked. An older image that arrives late does not clear the mark:
   the visit still happened after the latest image.
3. **API.**
   - `POST /api/v1/fields/{field_id}/observations/{observation_id}/visit` returns the mark.
     Repeating it keeps the first time. It answers `409 visit_not_current` unless that image
     is the one the field is flagged for now, so an old page cannot clear a newer flag.
   - `DELETE` on the same path takes the mark back and returns 204, also when none exists.
4. **Who.** The same rule as other field edits: the farm owner or an organization owner,
   with at least the `field_manager` role. Others see the mark but not the button. A field
   the caller cannot see answers 404.
5. **Data.** Table `field_visits`, organization-scoped through composite foreign keys. It
   keeps the user id for accountability; the API returns only the time. No note, photo,
   location or cause is recorded.
6. **No provider work.** Neither call contacts CDSE or uses quota.

## Consequences

- The visit order, the Today card and the farm cards leave out visited fields. When every
  flagged field was visited they say "ไปดูแล้ว", not "ปกติ".
- The field page keeps showing the measured drop; it describes a chosen pair of images.
- Not included: visit history screens, notes, photos, reminders and shared assignment.
- Rollback: revert the web and API change, then downgrade `20261227_0010`. Only marks are lost.
