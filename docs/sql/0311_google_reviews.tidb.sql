-- Google Reviews for affiliate storefronts.
-- File number 0311. 0310 is the highest sibling at the time of writing; bump at
-- merge if a sibling takes 0311.
--
-- Run one line at a time in the TiDB Cloud SQL editor. Not applied by the app.
-- The encrypted key columns hold AES-GCM envelopes, never plaintext keys.
--
-- What this adds:
--   googlePlaceId                 the affiliate's Google Place ID
--   googlePlaceRefreshedAt        when that ID was last confirmed
--   googlePlacesApiKeyEnc         encrypted Places API (New) key
--   googleMapsEmbedApiKeyEnc      encrypted Maps Embed key
--   googlePlacesApiKeyUpdatedAt   last key write
--   googleMapsEmbedApiKeyUpdatedAt last key write

ALTER TABLE cabinet_dealz.affiliates ADD COLUMN googlePlaceId VARCHAR(512) NULL DEFAULT NULL;

ALTER TABLE cabinet_dealz.affiliates ADD COLUMN googlePlaceRefreshedAt TIMESTAMP NULL DEFAULT NULL;

ALTER TABLE cabinet_dealz.affiliates ADD COLUMN googlePlacesApiKeyEnc TEXT NULL DEFAULT NULL;

ALTER TABLE cabinet_dealz.affiliates ADD COLUMN googleMapsEmbedApiKeyEnc TEXT NULL DEFAULT NULL;

ALTER TABLE cabinet_dealz.affiliates ADD COLUMN googlePlacesApiKeyUpdatedAt TIMESTAMP NULL DEFAULT NULL;

ALTER TABLE cabinet_dealz.affiliates ADD COLUMN googleMapsEmbedApiKeyUpdatedAt TIMESTAMP NULL DEFAULT NULL;
