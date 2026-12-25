# Flip My Kitchen — Phase 2 test build

Phase 2 adds automatic detection to the Phase 1 private-test foundation. It
reads the private wall photos into structured cabinets, doors, drawer fronts,
end panels, appliances, sink, windows and door openings. The customer corrects
the result on the check screen.

Phase 2 is still a test build. It does not add catalog cabinets, Instant Design,
rendering, pricing, checkout or the Reface path.

## What works now

- **AI wall reading.** One private photo and its tape-confirmed wall length are
  sent to the AI provider. The provider returns photo-space boxes, wall corners,
  ceiling estimate, confidence, notes and nested door/drawer fronts.
- **Perspective correction.** The server solves a homography from the four wall
  corners to the tape-measured wall width and ceiling height. Camera angle and
  distance are removed before the item's left, width, height and floor offset
  are stored.
- **Kitchen-logic calibration.** After the raw inch mapping, the server locks
  standard range, dishwasher and refrigerator stacks, scales base and upper
  runs on their own depth planes, snaps cabinet boxes toward 3-inch widths,
  merges paired single-door uppers, and may use a standard single-gang switch
  or outlet plate as a bounded secondary scale check. Original AI inches stay
  on each item. Customer edits and tape-confirmed values are left unchanged.
- **Per-item confidence.** Every top-level item and every door/drawer front has
  a 0–1 confidence, its original AI dimensions, a `needsInput` flag and an
  explicit tape-confirmation flag. The original AI numbers are kept when the
  customer corrects a value so measurement accuracy can be reviewed.
- **No invented items.** The AI is instructed not to infer hidden objects. An
  occluded or unreadable object is stored as `unknown` with `needsInput` true and
  a reason. The check screen asks the customer to resolve it.
- **Customer corrections.** The Step 3 layout screen lists the lowest-confidence
  and needs-input items first. Every number is editable as whole inches,
  decimals or fractions. Items and fronts can be added, changed or deleted.

## Check-screen rules

- The photo shows each detected box with its current width and height; the
  position and length are shown on the same screen.
- The layout preview is drawn to the tape-measured wall size. Windows and doors
  are drawn as openings.
- Photo estimates stay labelled `ESTIMATE` per item and on the photo until the
  item is tape-confirmed. The tape-confirmed checkbox is per item and per front.
- The base-level run check adds base cabinets, tall cabinets, base fillers and
  base-height appliances, subtracts real door openings, and flags a short or
  overlapping run.
- Geometry warnings flag items past the wall end or above the ceiling. A coarse
  appliance-width check flags values that are far outside normal range, which
  can reveal a wrong typed wall length. It never resizes anything.
- The room preview uses the Phase 1 rectangle (back width and side depth). L/U
  room-shape assembly and catalog cabinet placement are Phase 3 work.

## Database

Run `docs/sql/0322_flip_my_kitchen_phase2.tidb.sql` once in TiDB after the
Phase 1 migration. It creates:

- `flip_wall_detections`: one active row per wall, with status, photo, tape
  length used, ceiling used/source, wall corners, wall confidence, model,
  prompt version and any last error;
- `flip_detected_items`: editable top-level items, with live dimensions,
  original AI dimensions, confidence, source, needs-input state, tape state and
  nested fronts JSON.

The Phase 1 tables are not changed. A failed re-detect preserves the previous
completed items and stores the error. A successful re-detect replaces the wall's
items. Replacing or deleting the wall photo deletes that wall's detection.

## Owner setup

1. Run `docs/sql/0322_flip_my_kitchen_phase2.tidb.sql` once.
2. Set `GEMINI_API_KEY` on the backend. The existing OCR feature uses the same
   key. Optionally set `FLIP_DETECTION_MODEL`; the default is
   `gemini-3-flash-preview`.
3. Deploy the backend before the frontend.
4. Keep **Flip My Kitchen** in **Test** and **Reface** Off. The owner and
   testers use the same owner-only switch panel as Phase 1.
5. On a project, finish one photo and one tape-confirmed length for every wall,
   then open **3. Layout**.

The photo is fetched from private storage server-side and sent to the AI
provider as a data URL. No public photo URL is created. Photos are still
removed from location metadata before storage and are not used in marketing.

## Tester flow

1. Complete Step 1 and Step 2 for every wall.
2. Open **3. Layout** and choose **Detect layout from photos**.
3. Review the selected wall. Low-confidence and needs-input items are first.
4. Correct dimensions, type fractions such as `14 1/2`, add/delete items and
   fronts, and tape-confirm each item/front you measured.
5. Click **Save this wall** or **Save all changes**.
6. To change a wall length or ceiling, save/discard layout changes, edit the
   measurement, then detect that wall again. The stale banner explains which
   measurement changed.
7. Returning to Check and opening the Designer creates the room shell with the
   project ceiling (or the detected ceiling when no ceiling was typed) and any
   detected windows/door openings on a standard Back + Left/Right rectangle.
   Detected cabinets and appliances stay in Flip My Kitchen for Phase 3.

An already-opened designer room is not overwritten by later detection. Start a
new project or let Phase 3 attach the detected layout to a new room.

## Not in Phase 2

- Catalog cabinet/filler order lines and SKU selection (New Cabinets path).
- Instant Design, 3D rendering, pricing, checkout and the side-by-side Reface
  path.
- L/U-shaped room reconstruction. Detection is per wall; the room shell remains
  the Phase 1 rectangle.
- The guided camera, blur checks, standard-card size reference and card-number
  blurring (Phase 5).
- Mapping detected appliances/sink into placed Designer objects. The open room
  currently gets the shell and detected openings only.

## Automated checks run

- Backend: `shared/flipMyKitchen.test.ts`,
  `server/flipMyKitchen.phase1.test.ts`, `server/flipMyKitchen.phase2.test.ts`,
  `server/lib/flipPhoto.test.ts`, `server/lib/flipWallDetection.test.ts` — 44
  tests.
- Frontend: `shared/flipMyKitchen.test.ts`,
  `client/src/pages/FlipMyKitchen.phase1.test.ts`,
  `client/src/pages/FlipMyKitchen.phase2.test.ts`,
  `client/src/components/flip/flipLayoutDraft.test.ts` — 35 tests.
- Frontend production Vite build passed.
- Backend production esbuild bundle passed.

No live AI call was made in this workspace because the local `GEMINI_API_KEY`
is empty. The request shape, JSON schema and response parser are covered by a
mocked LLM test. Live detection accuracy, including the 20-kitchen and 95%
door/drawer targets, still needs a real-key run with hand-measured kitchens.
