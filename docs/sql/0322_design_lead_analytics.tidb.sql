-- Design lead location and visit analytics. File number 0322.
-- 0321 is the latest written; this is the next number.
--
-- TiDB Cloud SQL editor. Paste each numbered block on its own; one statement
-- per block. Every table is cabinet_dealz.<table>. Not applied by the app and
-- never run by CI. Tom runs it by hand.
--
-- Why (Tom, Dec 2026): the owner email for a new design lead currently shows
-- only name, email, phone, and room. Each lead should also keep approximate
-- location (city, region/state, country), device type, browser, referring
-- site, landing page, and campaign tags when those are known.
--
-- What this adds. TEN nullable columns on design_leads; nothing is deleted
-- or updated. NULL means the value was not available for that launch:
--   city, region, country     approximate IP location; never a street address
--   deviceType, browser       parsed from the request User-Agent
--   referrer, landingPage     referring site and landing URL
--   utmSource, utmMedium, utmCampaign
--
-- The app reads and writes these columns only after information_schema shows
-- they exist. Until this SQL is run, lead capture, the owner email, and
-- design.listLeads keep working; listLeads returns the new fields as null.
-- After this SQL is run, stored values appear with no redeploy (the missing
-- column check is retried about once a minute).
--
-- Safe to run twice: each ADD COLUMN uses IF NOT EXISTS (TiDB).

-- 1. Check: do the columns exist yet? (expect 0 rows the first time)
SELECT column_name FROM information_schema.columns WHERE table_schema = 'cabinet_dealz' AND table_name = 'design_leads' AND column_name IN ('city','region','country','deviceType','browser','referrer','landingPage','utmSource','utmMedium','utmCampaign') ORDER BY column_name;

-- 2. Approximate city from the request IP. Never a street address.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS city VARCHAR(128) NULL DEFAULT NULL;

-- 3. Approximate region or state.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS region VARCHAR(64) NULL DEFAULT NULL;

-- 4. Approximate country (ISO code when known).
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS country VARCHAR(64) NULL DEFAULT NULL;

-- 5. Device type parsed from User-Agent: desktop, mobile, or tablet.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS deviceType VARCHAR(32) NULL DEFAULT NULL;

-- 6. Browser family parsed from User-Agent.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS browser VARCHAR(64) NULL DEFAULT NULL;

-- 7. Referring site, when the browser or Referer header provides one.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS referrer VARCHAR(512) NULL DEFAULT NULL;

-- 8. Landing page URL for this visit.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS landingPage VARCHAR(512) NULL DEFAULT NULL;

-- 9. Campaign source tag.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS utmSource VARCHAR(128) NULL DEFAULT NULL;

-- 10. Campaign medium tag.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS utmMedium VARCHAR(128) NULL DEFAULT NULL;

-- 11. Campaign name tag.
ALTER TABLE cabinet_dealz.design_leads ADD COLUMN IF NOT EXISTS utmCampaign VARCHAR(128) NULL DEFAULT NULL;

-- 12. Verify: all ten columns exist and are nullable (expect 10 rows, YES).
SELECT column_name, is_nullable, column_default, column_type FROM information_schema.columns WHERE table_schema = 'cabinet_dealz' AND table_name = 'design_leads' AND column_name IN ('city','region','country','deviceType','browser','referrer','landingPage','utmSource','utmMedium','utmCampaign') ORDER BY column_name;

-- 13.
COMMIT;

-- 14.
SELECT 'COMMITTED';
