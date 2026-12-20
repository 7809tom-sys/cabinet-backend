# Multi-Unit Builder migration (0313) — split files

Each numbered file contains exactly one SQL statement. Use these when the TiDB
Cloud SQL editor will not run the full combined file or only runs one statement
at a time.

The canonical combined file is [../0313_multi_unit_builder.tidb.sql](../0313_multi_unit_builder.tidb.sql).

Run the files in numeric order:

| File | What it does |
| --- | --- |
| [01_multi_unit_partners.sql](01_multi_unit_partners.sql) | `multi_unit_partners` table |
| [02_multi_unit_projects.sql](02_multi_unit_projects.sql) | `multi_unit_projects` table |
| [03_multi_unit_floor_plans.sql](03_multi_unit_floor_plans.sql) | `multi_unit_floor_plans` table |
| [04_multi_unit_floor_plan_rooms.sql](04_multi_unit_floor_plan_rooms.sql) | `multi_unit_floor_plan_rooms` table |
| [05_multi_unit_room_items.sql](05_multi_unit_room_items.sql) | `multi_unit_room_items` table |
| [06_multi_unit_finish_batches.sql](06_multi_unit_finish_batches.sql) | `multi_unit_finish_batches` table |
| [07_multi_unit_batch_allocations.sql](07_multi_unit_batch_allocations.sql) | `multi_unit_batch_allocations` table |
| [08_multi_unit_factory_sku_map.sql](08_multi_unit_factory_sku_map.sql) | `multi_unit_factory_sku_map` table |
| [09_multi_unit_factory_finish_map.sql](09_multi_unit_factory_finish_map.sql) | `multi_unit_factory_finish_map` table |
| [10_multi_unit_factory_door_style_map.sql](10_multi_unit_factory_door_style_map.sql) | `multi_unit_factory_door_style_map` table |
| [11_multi_unit_quote_requests.sql](11_multi_unit_quote_requests.sql) | `multi_unit_quote_requests` table |
| [12_multi_unit_samples.sql](12_multi_unit_samples.sql) | `multi_unit_samples` table |
| [13_multi_unit_custom_requests.sql](13_multi_unit_custom_requests.sql) | `multi_unit_custom_requests` table |
| [14_seed_multi_unit_partners.sql](14_seed_multi_unit_partners.sql) | Seeds the four first-release partners |

Every file is safe to re-run. All table files use `CREATE TABLE IF NOT EXISTS`
and the seed uses `INSERT IGNORE`. If an earlier attempt already created some
tables (for example, `multi_unit_partners`), run all 14 files anyway; the
existing tables are left untouched.

After running all 14, verify:

```sql
SHOW TABLES FROM cabinet_dealz LIKE 'multi_unit_%';
```

It should return **13 rows**, including `multi_unit_projects`. If a single file
fails, copy the error from the TiDB **Query log** for that file; that is the
actual database error to fix.

If these tables already exist from the earlier Multi-Unit release, also run
`../0320_multi_unit_bathroom_builder.tidb.sql` after the files above. It adds the
Bathroom builder project type used by the existing Bathroom Designer.
