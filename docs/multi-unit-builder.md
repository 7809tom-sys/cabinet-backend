# Multi-Unit Builder

Multi-Unit Builder is a new mode inside the existing Cabinet Deals designer. It
does not replace or fork the designer: a builder signs in, creates a project,
adds each distinct floor plan once, gives that plan a unit count, and opens each
room design in the normal Designer. The builder receives one rolled-up build list
and a container estimate. Bathroom builder projects use the existing Bathroom
Designer (`?room=bathroom`); there is no second bathroom designer.

> **Current rollout:** `MULTI_UNIT_BUILDER_ADMIN_ONLY` is `true` in
> `shared/multiUnitBuilder.ts` (both repos). Only the Cabinet Deals **admin** role
> can open the pages, see the nav/Designer entry points, or call the
> project/settings/quote/sample APIs. Flip that one flag in both shared copies
> to open the mode to builder accounts. The flag lives in the shared file so the
> nav links, Designer button, page gate and API cannot drift apart.

## First release flow

1. A signed-in user opens **Multi-Unit Builder** (top navigation → More, or
   `/multi-unit-builder`) and creates a project: name, location, total units,
   apartment, hotel, mixed-use, other, or **Bathroom builder**.
2. The builder adds a floor plan (called a room type for hotels) and enters how
   many units use it. The plan is created with its usual room designs:
   kitchen, bathroom, laundry and closets for apartments; bathroom, vanity,
   closets and room furniture for hotels. A **Bathroom builder** plan starts with
   bathroom and vanity rooms only.
3. Each room is designed in the normal `/design` route with Instant Design, the
   NKBA rules engine and the entire catalog. The Designer opens in the room type
   of that room. Bathroom and Vanity rooms open the existing Bathroom Designer.
4. The navy **Multi-Unit Builder** bar in the Designer saves the room plan to
   the project. Physical conflicts and NKBA attention findings block the save
   until they are resolved. The same save stores the normal `kitchen_designs`
   row for reloading and links it to the project's CRM deal.
5. The builder chooses one project finish (Sherwin-Williams paint or
   Minwax stain) and one door style from the complete active catalog. An optional
   finish batch can assign some units to a different color, door style or
   countertop. Unit counts never move off the floor plan.
6. The project roll-up multiplies every room's master-code quantities by the
   plan's unit count, splits the result by finish batch, and computes the
   service quantities:
   - quartz countertop good slabs, pooled by product;
   - backsplash square feet;
   - sink and faucet piece counts;
   - flooring square feet;
   - hardware knobs, pulls and cup pulls by item;
   - bathroom fixtures placed in the Bathroom Designer (toilets, bidets,
     tubs, tub fillers, shower doors, surrounds, pans, systems, niches and
     soap trays), grouped by product and fixture type and split by batch.
7. The builder can export the master build list or a per-factory build list in
   CSV. The per-factory list replaces master codes with that factory's SKUs and
   shows the factory's real finish and door-style names next to the standards.
8. When the readiness checklist passes, the builder can send one rolled-up build
   list to several live partner factories at once. Separate lanes go to the
   countertop fabricator, the hardware supplier and Pelican.

## Data and standards

- **One code lookup**: `scripts/lib/cabinetResolver.mjs` (same file in both
  repos) normalizes separators and resolves published master codes, cabinet
  aliases, approved master-SKU aliases and active two-way code equivalences.
  `W-1530` and `W-15-30` are always one cabinet. All quantities are stored and
  reported in master codes; a factory SKU is substituted only on that factory's
  export/quote list.
- **Color standard**: paint colors use the full published Sherwin-Williams list
  (1,526 colors); stain colors use the Minwax list (48 colors). Both were
  generated from the existing published data under `data/door-colors/`.
- **Per-factory finish mapping**: `multi_unit_factory_finish_map` stores the
  factory's real finish name/code against a finish type, color code and optional
  door style. Only mappings with `approvalStatus = approved` are sent.
- **Per-factory door-style mapping**: `multi_unit_factory_door_style_map`.
- **Per-factory SKU mapping**: `multi_unit_factory_sku_map`. The admin screen is
  `/multi-unit-builder/admin` and only admins can call the mapping APIs.
- **Unit ownership**: `multi_unit_floor_plans.unitCount` is the only unit count.
  `multi_unit_floor_plan_rooms` holds room designs. `multi_unit_finish_batches`
  has no unit column; `multi_unit_batch_allocations` assigns some of a plan's
  units to a batch, and the remainder uses the project finish.
- **Container estimate**: uses the working number of 700 flat-packed RTA
  cabinets per container. Assembled-cabinet capacity is a per-partner setting
  and is never guessed. Every container count is labelled an estimate; the
  factory or shipper confirms the real number. An order must meet the selected
  partner's minimum container load before it can be sent for quote.
- **Status gate**: designing → quote requested → price agreed → sample in
  production → sample shipped → sample approved → released to production.
  Releasing to production without a current approved sample is rejected by the
  API. A rejected sample returns the project to price agreed with the finish and
  door-style choice unlocked for revision.
- **No prices in the builder view**: the Multi-Unit Builder project pages never
  return or display a price. When the normal Designer is opened from a project
  (`?multiUnitProject=…`), its existing hidden-price mode is switched on. The
  only price-related value stored is the admin-only partner commission rate.

## Quote lanes

| Lane | What is sent | Recipient |
| --- | --- | --- |
| Factory cabinets | Rolled-up cabinet list in that factory's SKUs, finish and door-style names (CSV attachment) | Every selected live factory partner |
| Countertop | One row per countertop product in the existing `countertop_quotes` flow, plus a separate partner request | Connected live countertop fabricator |
| Hardware | Piece counts by selected pull/knob item | Live hardware supplier |
| Pelican | Backsplash sq ft, sink count, faucet count, flooring sq ft and bathroom fixtures by product, in one container-order request | Live Pelican partner |

The countertop and hardware/Pelican lanes never form part of the cabinet
factory build list, and are not billed as cabinet lines.

Bathroom fixture quantities come directly from the fixtures placed in each
saved Bathroom Designer room. They are multiplied by the plan's unit count and
split using the batch allocations. Existing saved rooms count without being
re-saved, and no SQL migration is needed for this takeoff.

CRM: creating a project creates a house CRM deal. Room designs are linked to
that deal, and quote submission, price agreement, samples, release and
"Request something else" add CRM activities. "Request something else" also
emails `CABINETDEALZ_ADMIN_EMAIL` (falling back to `ORDER_NOTIFY_EMAIL` or
`OWNER_EMAIL`) when email is configured.

## Database

Run `docs/sql/0313_multi_unit_builder.tidb.sql` once in TiDB Cloud. It is not
applied automatically. If your SQL editor rejects the combined file or runs only
one statement per click, use the 14 one-statement files in
`docs/sql/0313_multi_unit_builder/` in numeric order instead (the folder's
`README.md` has the run order and verification query). On an existing Multi-Unit
database, also run `docs/sql/0320_multi_unit_bathroom_builder.tidb.sql` to add
the Bathroom builder project type to the enum. The migration seeds:

- Milestone Cabinetry (factory, not yet live),
- Cabo Cabinetry (factory, not yet live),
- Pelican International (Pelican, live),
- Hardware Resources (hardware supplier, not yet live).

The seeded commission rates are `NULL` on purpose. Finance settings are
per-partner; use `/multi-unit-builder/admin` to set the negotiated rate in basis
points, activate factories, set container capacities and add mappings.

## Open decisions kept as settings

These remain owner decisions rather than hard-coded assumptions:

- **Commission rate and payer**: per-partner `commissionRateBps`, initially
  empty. The quote builder shows the rate to admins only. Tom's 3–4% thinking is
  not baked in.
- **Factory live status**: `isLiveForQuotes` on every partner; seeded false for
  the cabinet factories and hardware supplier. Only live partners appear in the
  builder's quote selector.
- **Which countertop fabricator / hardware supplier**: add or edit them in the
  admin page and mark them live. No fabricator is seeded as live.
- **Builder price visibility**: kept at "no prices" for this release. Hiding is
  centralised in the project API's projections and the Designer's existing
  hidden-price mode.
- **Assembled container counts**: `assembledCabinetsPerContainer` on each
  factory; blank means the container estimate is unavailable rather than
  guessed.
- **Per-batch overrides**: implemented per floor plan through unit allocations,
  so floor plans remain the only owner of a unit count.
- **Door sample cost, shipping and approval window**: no charged sample or
  payment is created. The sample row tracks requested/shipped/approved/rejected
  state and an optional `dueAt`; the policy values stay unset until confirmed.
- **Countertop volume shipping**: a large order creates one pooled quote per
  countertop product through the existing flow; splitting it across fabricators
  or shipping it with cabinets is not automated.
- **Appliances**: no appliance lane is automatically created; use "Request
  something else" for appliances until the Pelican scope is confirmed.
- **Pelican container count**: not added to the cabinet estimate. Pelican
  confirms its own container loading.
- **Hotel item container counts**: the hotel categories roll up as quantities;
  no invented container factor is added.

## Verification

```bash
# shared rules + resolver
cd cabinet-backend
pnpm exec vitest run shared/multiUnitBuilder.test.ts server/lib/multiUnitData.test.ts

# server bundle
pnpm run build:server

# frontend bundle
cd ../cabinet-frontend
pnpm exec vitest run client/src/lib/multiUnitUi.test.ts
pnpm exec vite build
```

The price-hidden Designer keeps its full NKBA review. A Multi-Unit Builder room
cannot be saved to its project while the Designer reports a physical conflict or
an attention-level NKBA finding.
