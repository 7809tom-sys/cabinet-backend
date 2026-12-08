# Wipe all test transactions

Hand-run SQL for TiDB Cloud, schema `cabinet_dealz`. Nothing in this pull request connects to the database or runs these statements.

Scripts:

- `docs/sql/wipe_all_test_transactions.tidb.sql` — Part A reads, Part B backups, Part C deletes inside `START TRANSACTION` … `ROLLBACK`.
- `docs/sql/wipe_all_test_transactions.paste.tidb.sql` — the same statements, one per line, for the TiDB Cloud SQL editor.

## What Tom decided

7 Dec 2026: there are no real orders yet. Every order, quote, and countertop quote is test data.

8 Dec 2026, and these rules win:

1. Do not delete CRM data for distributors, cabinet suppliers or manufacturers, or fabricators. That is contacts, companies, deals, notes, and activities. The app tags those deals the way the frontend filters do: company starts with `Distributor prospect`, `Cabinet shop prospect`, or `Fabricator prospect`, or the notes contain `distributor_master_list_`, `cabinet_shop_list_`, or `fabricator_list_`. Company starting with `manufacturer` or `supplier`, and notes containing `manufacturer_list_` or `supplier_list_`, are kept the same way. `source = pro_application` is kept because those deals are the pro network, not buyers.
2. Delete a CRM deal only when it is a test customer or buyer: a fake domain from `docs/sql/admin_test_rows_findings.md`, a test account, an `orderRequestId` or `source = order_request` (every order is test data), a countertop quote with the same email, or an installation estimate on that deal. If none of that is true and the deal is not an industry row, it is ambiguous and it stays. Part A lists those rows.
3. Do not delete admin or staff users. `role = admin` keeps Tom (`7809tom@gmail.com`, openId `7809tom-sys`), Selina, and any service or bot admin. Selina is not matched by email. `designer` and `sales_rep` are the staff roles in `shared/designerAccessPlans.ts`. `partner`, `distributor`, and `dealer` are store and vendor logins and are kept too. Part A prints the admin and staff list so Tom can confirm Selina is on it before any delete.

## How to run it

In the TiDB Cloud SQL editor, open `wipe_all_test_transactions.paste.tidb.sql`. The editor commits every statement by itself, so the `START TRANSACTION` / `ROLLBACK` wrapper in the other file does nothing there and is omitted. Run Part A and read it. Run every Part B line next. Run Part C only after the backups exist. There is no undo in the editor.

In a mysql client that honors transactions, use `wipe_all_test_transactions.tidb.sql`. Part B still commits on its own because `CREATE TABLE` is DDL. Part C ends in `ROLLBACK`. Change that one word to `COMMIT` only when the delete should stick. If a Part C statement errors, run `ROLLBACK` and stop.

`payment_link_sends` is not defined in this repo or in cabinet-frontend `docs/sql`. Part A asks `information_schema` whether the name exists. The script does not delete it.

## Every table

| Table | Decision | Why |
|---|---|---|
| `users` | wipe matching rows | role user or contractor with a fake domain or a test-account openId. Admin, designer, sales_rep, partner, distributor, and dealer are excluded. 7809tom@gmail.com is excluded by email as well. |
| `password_reset_tokens` | wipe matching rows | Reset tokens of a test account. |
| `customer_favorites` | wipe matching rows | Favorites of a test account. |
| `customer_favorite_syncs` | wipe matching rows | Favorite sync rows of a test account. |
| `customer_preferred_products` | wipe matching rows | Preferred products of a test account. |
| `design_photo_renders` | wipe matching rows | Renders of a test-account design, or renders saved by a test account. |
| `design_gemini_image_test_jobs` | wipe matching rows | Jobs for a test-account design or a test account. An admin's own jobs stay. |
| `design_image_requests` | wipe matching rows | Image requests on a test-account design. |
| `admin_sticky_notes` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `distributors` | keep | Distributors. Catalog and accounts, not CRM buyer deals. |
| `warehouses` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_styles` | keep | Catalog. |
| `door_style_measurement_submissions` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_style_measurement_drafts` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_style_room_scenes` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_style_room_scene_generations` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_rendering_audit_runs` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_rendering_audit_results` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_rendering_versions` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_rendering_version_events` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_model_audits` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_model_audit_attempts` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_model_audit_events` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinets` | keep | Catalog. |
| `cabinet_aliases` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `catalog_imports` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_onboarding_imports` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_onboarding_rows` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `distributor_integrations` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `distributor_integration_events` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `distributor_skus` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_products` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `hardware_category_affiliate_markups` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `hardware_shipping_profiles` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_hardware_commission_snapshots` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `cabinet_distributor_eligibility` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `room_shape_presets` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `layout_presets` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `layout_preset_zones` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `pantry_bundles` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `carts` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `cart_items` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `orders` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `order_items` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `kitchen_designs` | wipe matching rows | Saved designs whose userId is a test account. Designs owned by anyone else stay. |
| `three_d_room_shares` | wipe matching rows | Share links for a saved design owned by a test account. |
| `design_layout_instances` | wipe matching rows | Layout rows for a saved design owned by a test account. |
| `design_layout_zone_selections` | wipe matching rows | Layout rows for a saved design owned by a test account. |
| `subscribers` | keep | Dealer storefront records. |
| `countertop_quotes` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `pro_applications` | keep | Installer and fabricator applications. Kept in full. |
| `fabrication_shops` | keep | Real fabrication shops. The link table countertop_quote_fab_shops is wiped; the shops are not. |
| `countertop_quote_fab_shops` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `vendor_applications` | keep | Supplier applications. Kept in full, including a fake-looking email, because suppliers are not buyers. |
| `vendor_referrals` | keep | Referrals of suppliers. Kept in full. |
| `order_requests` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `order_request_line_costs` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `order_request_commerce_snapshots` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `contractor_customers` | wipe matching rows | Contractor customer folders with a fake email, or folders owned by a test account. |
| `contractor_access_requests` | wipe matching rows | Requests with a fake contractor email, or filed by a test account. |
| `contractor_kitchen_cost_defaults` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_contractor_markups` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_installation_estimates` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `affiliates` | keep the store | The store row stays. Part C sets `userId` to null only when that login is a test account. A fake-email store that is not linked to a test login is left alone, because deleting a store touches branding, invoices, and team rows. Unsure beyond that link. |
| `affiliate_storefront_claims` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_documents` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_pricing_tiers` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_testimonials` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_style_branding` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_generated_images` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_distributor_selections` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_feature_publish` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_hidden_catalog_products` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `crm_deals` | wipe matching rows | Test customers and buyers only. Industry prospects and ambiguous deals stay. See the rule below. |
| `affiliate_team_members` | wipe matching rows | Only a team row whose `userId` is a test account. The store and every other member stay. |
| `crm_activities` | wipe matching rows | Timeline rows for a test customer deal only. |
| `crm_deal_designs` | wipe matching rows | Links from a test customer deal, or links to a design owned by a test account. |
| `design_view_log` | wipe matching rows | Views of a removed design or a removed deal. |
| `crm_email_log` | wipe matching rows | Email log rows for a test customer deal only. |
| `affiliate_email_settings` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `crm_email_drafts` | wipe matching rows | Drafts attached to a test customer deal only. Templates stay. |
| `crm_email_templates` | keep | Reusable templates, not a customer timeline. |
| `crm_deal_files` | wipe matching rows | Files attached to a test customer deal only. |
| `code_aliases` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `shipping_settings` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `freight_zones` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `pricing_settings` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `platform_pricing_settings` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_payouts` | keep (unsure, left alone) | Weekly store commission rollups. Left alone. They can describe test orders, and a paid row is a money record for a real store. Unsure. |
| `cost_change_log` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `payment_settings` | keep | Settings. The payments table is the charge log and is wiped. |
| `payments` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `design_leads` | wipe matching rows | Design leads with a fake email. Other leads stay, with the deal link cleared when that deal is removed. |
| `affiliate_featured_distributor_events` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_style_corrections` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `designer_availability` | keep | Designer calendar slots, not a booking. Bookings with a fake email are in design_consultations. |
| `design_consultations` | wipe matching rows | Consultations with a fake customer email. Other bookings stay. |
| `affiliate_invoices` | keep | Affiliate membership invoices, not product orders. |
| `affiliate_free_usage` | wipe matching rows | Free-use rows spent by a test account. The affiliate's other rows stay. |
| `affiliate_design_grants` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `stripe_payment_records` | wipe matching rows | Order charges, and non-membership charges with a fake email. purpose = affiliate_membership is kept. |
| `stripe_webhook_events` | keep (unsure, left alone) | Webhook log. Not clearly one order. Left alone. |
| `sales_commissions` | wipe matching rows | The commission on a test customer deal only. A commission on a kept deal stays. |
| `site_settings` | keep | Settings. |
| `email_settings` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `branding_settings` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `notification_settings` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_images` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `pelican_category_markups` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_lines` | keep | Cabinet lines. Catalog. |
| `surface_previews` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `crm_events` | wipe matching rows | order_submitted events, and events whose contact email is a fake domain. Other events stay. |
| `vendor_promotions` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `product_gallery_images` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `product_views` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `ai_service_requests` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `qbo_tokens` | keep | Accounting credentials. |
| `measure_sessions` | wipe matching rows | Measure sessions of a test account. |
| `media_library` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `page_content` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_config_change_log` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_recovery_snapshots` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_master_change_requests` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `distributor_cabinet_overrides` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `category_aliases` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `banners` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_banner_schedules` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_promo_discounts` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `coupons` | keep (unsure, left alone) | Admin-issued coupon codes, including the WELCOME10 seed. Kept. timesUsed may count test checkouts and is not reset. Unsure, left alone. |
| `sku_master_aliases` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_code_equivalences` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_brand_attributes` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `design_missing_price_events` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `sku_merge_suggestions` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `sku_matching_rules` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_categories` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_sub_categories` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `categorization_rules` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `cabinet_3d_previews` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `price_shop_snapshots` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `bundle_deals` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `customer_projects` | wipe matching rows | Projects owned by a test account. A real customer's project stays, without the wiped quote links. |
| `customer_project_designs` | wipe matching rows | Links from a test account's project, or links to a test-account design. |
| `customer_project_quotes` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `kitchen_design_revisions` | wipe matching rows | Revisions of a saved design owned by a test account. |
| `customer_notices` | wipe matching rows | Notices for a test account. |
| `customer_quote_revisions` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `media_images` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_literature` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_resources` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_resource_progress` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `freight_quote_history` | keep (unsure, left alone) | Carrier rate log, not a customer quote. Unsure, left alone. |
| `order_shipments` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `sales_forecast_close_brackets` | keep | Forecast settings. |
| `pricing_setting_audit` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_inventory_api_keys` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_price_increases` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_admin_updates` | keep | Supplier inbox, not an order. |
| `vendor_catalog_edit_log` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `door_style_sample_offers` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `sample_kits` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `sample_kit_items` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `crm_cleanup_previews` | keep | Cleanup tool history. Left alone. |
| `crm_cleanup_audit` | keep | Cleanup tool history. Left alone. |
| `crm_cleanup_backup_rows` | keep | Cleanup tool backups. Left alone. |
| `vendor_email_addresses` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_email_routes` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `vendor_inbound_emails` | keep | Supplier mail, not an order. |
| `vendor_email_forwards` | keep | Supplier mail routing. |
| `affiliate_legal_documents` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_legal_document_versions` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_legal_signing_sessions` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `affiliate_legal_signatures` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `backup_runs` | keep | Backup history. Left alone. |
| `backup_settings` | keep | Backup settings. |
| `crm_contact_imports` | keep | Import batches. Only the child row of a deleted deal is removed. |
| `crm_contact_import_rows` | wipe matching rows | Only the import row hanging off a test customer deal. The import batch itself stays. |
| `outreach_settings` | keep | Outreach is off. Settings stay. |
| `outreach_enrollments` | wipe matching rows | Only enrollments on a test customer deal. Distributor and shop prospects stay enrolled. |
| `outreach_messages` | wipe matching rows | Only rows whose deal is a test customer deal. Outreach settings and suppressions stay. |
| `outreach_suppressions` | keep | Do-not-email list. Stays, including for people whose deals stay. |
| `outreach_events` | wipe matching rows | Only rows whose deal is a test customer deal. |
| `designer_subscriptions` | wipe matching rows | Designer subscriptions of a test account. Everyone else's plan stays. |
| `designer_access` | wipe matching rows | Designer-access row of a test account. |
| `designer_access_purchases` | wipe matching rows | Designer-access purchases of a test account. |
| `kitchen_rules` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `kitchen_rule_settings` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `order_closures` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `countertop_pools` | keep | Pool settings (truck size, state). The jobs in countertop_pool_jobs are wiped. |
| `countertop_pool_jobs` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `cart_reminder_settings` | keep | Reminder settings. The saved carts are wiped. |
| `cart_reminder_store_settings` | keep | Per-store reminder switch. |
| `cart_reminder_carts` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `cart_reminder_sends` | wipe | Every row is an order, quote, cart, payment, or fulfillment child. Tom said there are no real orders yet, so the whole table is emptied. |
| `cart_reminder_suppressions` | keep | Unsubscribe list. Not a cart. Left alone. |
| `pelican_products` | keep | Catalog. |
| `pelican_sink_packages` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |
| `pelican_shipping_profiles` | keep | Kept. Not an order, quote, cart, payment, test-account design, or test user. |

## Tables that are not in the Drizzle schema

| Table | Decision | Why |
|---|---|---|
| `order_distributor_emails` | wipe all, only if present | Per-distributor send log for an order. Created by `docs/sql/order-verified-columns-create.sql`. Optional section. |
| `order_events` | wipe all, only if present | Order timeline. Frontend `docs/sql/0251_order_activity_log.tidb.sql`. Optional section. |
| `order_tracking` | wipe all, only if present | Customer freight tracking on an order. Frontend `docs/sql/0283_damage_claims.tidb.sql`. Optional section. |
| `damage_claims` | wipe all, only if present | Claims on an order. Same frontend file. Photos and line items go first. |
| `damage_claim_items` | wipe all, only if present | Child of damage_claims. |
| `damage_claim_photos` | wipe all, only if present | Child of damage_claims. |
| `payment_link_sends` | keep (not found) | Tom named this table. It is not in `drizzle/schema.ts`, `drizzle/pelicanSchema.ts`, or cabinet-frontend `docs/sql`. No DELETE. Part A shows whether `information_schema` has it. |
| `designer_helper_queue` | keep | Designer availability sign, not an order. Frontend `docs/sql/0257`. |
| `designer_helper_requests` | keep (unsure, left alone) | Customer help requests. Not clearly an order or a quote. Left alone. Part A shows whether the table exists. |
| `designer_helper_events` | keep (unsure, left alone) | Trail for designer helper requests. Left alone with the requests. |
| `sales_rep_applications` | keep (unsure, left alone) | Careers applications. Written by `server/careersApply.ts`. Not an order. Left alone. |
| `affiliate_room_scene_gallery` | keep | Store creative. Found in a hand-run CREATE TABLE, not in the wipe. |
| `distributor_column_mappings` | keep | Catalog import mapping. |
| `import_pending_skus` | keep | Catalog import staging. |
| `__drizzle_migrations` | keep | Migration bookkeeping, if the table exists. The script never names it. |

## Unsure, and left alone

- `payment_link_sends` — name not found in either repo's schema.
- CRM deals that are neither an industry prospect nor a test customer. Part A lists them and Part C does not delete them.
- `affiliates` rows with a fake email that are not linked to a test login. The store stays. Part C only clears `userId` when that login is a test account.
- `affiliate_payouts`. They roll up order commission for a store and may already be paid.
- `coupons.timesUsed`. The code list stays. The counter is not rewritten.
- `freight_quote_history`. Carrier quotes, not customer quotes.
- `designer_helper_requests` and `designer_helper_events`.
- `sales_rep_applications`.
- `stripe_webhook_events`.
- `vendor_applications`, `vendor_referrals`, and `pro_applications`, including rows with a fake email, because those tables are suppliers, referrals, and fabricators.
- Stripe rows with `purpose = affiliate_membership`, even if the email looks like a test.

## Tests

`server/design.countertop.test.ts`, `server/vendorFulfillment.test.ts`, `server/crm.orderAddress.test.ts`, and `server/design.ownerScope.test.ts` skip unless `TEST_DATABASE_URL` is set. When it is set, they point `DATABASE_URL` at that URL and refuse to write if a connection is already open to a different URL. The countertop test deletes the quote it inserts.

