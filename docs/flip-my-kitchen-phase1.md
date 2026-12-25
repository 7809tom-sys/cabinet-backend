# Flip My Kitchen — Phase 1 test build

Phase 1 is deliberately the private-test foundation and the photo/check-screen
flow only:

- owner-only Off/Test/On switches for **Flip My Kitchen** and **Reface**;
- owner-added testers by login, with a TEST banner on every Flip My Kitchen
  screen and on a test design opened in the existing Designer;
- private wall-photo upload with client and server EXIF/GPS removal;
- one photo and one tape-confirmed length per wall, with fraction entry;
- a check screen showing each photo with its measurement, the provisional room
  outline, unconfirmed walls first and opposite-wall mismatch warnings;
- opening a normal editable `kitchen_designs` record in the existing Designer.

Not in this phase: automatic photo detection, cabinet/appliance layout,
Instant Design integration, before/after rendering, Reface doors and pricing,
checkout, install steps, videos, affiliate rollout and the guided camera. The
Reface switch can be tested but the server refuses Reface **On** because no
supplier or real prices are loaded yet.

## Database

Run `docs/sql/0314_flip_my_kitchen_phase1.tidb.sql` once in TiDB. It creates:

- `flip_feature_settings` (single row, Off/Off by default);
- `flip_testers`;
- `flip_projects`, `flip_walls`, `flip_photos`;
- `kitchen_designs.isTest` and `kitchen_designs.flipProjectId`.

The existing `site_settings` table is not touched.

## Try it

1. Sign in as the owner. Open **Admin → Settings → Flip My Kitchen**.
2. Add tester emails (they need existing accounts).
3. Set **Flip My Kitchen** to **Test**. Leave **Reface** Off.
4. Go to Home. The **Flip My Kitchen** entry is now visible to the owner and
   testers only.
5. Start a kitchen, take or upload a photo for each wall, type tape lengths
   such as `70`, `70 1/4`, `14 1/2`, `14½`, or `5' 10 1/2`, and check each
   tape confirmation.
6. Open **Check**. Every wall needs a photo and a tape-confirmed length before
   **Open in designer** unlocks.
7. The Designer opens a rectangular room from the back-wall and side-wall
   lengths. Its name is prefixed `[TEST]`, and the test banner stays visible.

Turning the feature Off hides it immediately for everyone. No Flip My Kitchen
project, photo or saved design is deleted. Removing a tester hides it for that
account immediately.

## Safety points

- The server gates every Flip My Kitchen project, photo, signed URL and switch
  write. The browser is not the authority.
- Photos are stored in the private bucket under `flip-my-kitchen/`. The database
  stores only the private key. The client gets a 15-minute signed URL only
  after an ownership check.
- Browser uploads are re-encoded, and the server runs `sharp(...).rotate()` and
  re-encodes JPEG without metadata. A unit test asserts EXIF is gone.
- A test design is marked `isTest`. The storefront sales forecast and
  distributor analytics filter those designs out. Saving a test design from the
  Designer skips live CRM linking, and the Flip My Kitchen flow hands the
  Designer a signed-in contact handoff so the test path does not create a live
  designer lead.
- Card-number detection/blurring and the standard-card reference are not in
  Phase 1 because there is no vision detector yet. The upload screen tells
  customers not to include a payment card number.

## Automated checks run

- Backend: `shared/flipMyKitchen.test.ts`, `server/flipMyKitchen.phase1.test.ts`,
  `server/lib/flipPhoto.test.ts` — 27 tests.
- Frontend: `shared/flipMyKitchen.test.ts`,
  `client/src/pages/FlipMyKitchen.phase1.test.ts` — 24 tests.
- Backend production bundle and frontend `vite build` both passed.
