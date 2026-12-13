# ADR-0015 — Render the public Home journey on demand

Accepted for the local Home preview on 29 November 2026.

Home previously mapped the height of a long section to the timestamp in an authored film. The owner chose a live three-dimensional camera and a stage the size of the current viewport. Wheel, touch and keyboard input move the camera while the stage is on screen. The following archive remains ordinary document content, reachable by a skip link and native scrolling.

Use the local Three.js browser module established in ADR-0012. React owns progressive enhancement, input and focus. The scene owns cameras, rendering and graphics resources. The visitor can retrace the same physical view in either direction. The spacecraft observes passively. Its attitude, the Earth limb and the river establish the view towards the field. The separate archive identifies the actual Sentinel-2B observations and their acquisition dates.

This exchanges predictable video decoding for GPU rendering and texture memory. The static Home and its evidence must remain usable when graphics fail, when motion is reduced and without JavaScript. The existing cinematic lab has its own route and timeline.
