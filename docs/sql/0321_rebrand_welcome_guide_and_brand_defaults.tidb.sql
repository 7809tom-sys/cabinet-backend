-- Point the published affiliate welcome guide at the rebranded PDF served by the app.
-- Also refresh leftover house brand defaults that still show the previous name.
-- Safe to re-run. Does not change cabinetdealz.com URLs, emails, or table/column names.

UPDATE affiliate_resources
SET url = 'https://www.cabinetdealz.com/old-guys-cabinetry-affiliate-welcome-guide.pdf'
WHERE type = 'pdf'
  AND title = 'Affiliate Welcome Guide'
  AND url LIKE '%Cabinet-Dealz-Affiliate-Welcome-Guide%';

UPDATE branding_settings
SET siteName = 'Old Guys Cabinetry'
WHERE siteName IN ('Cabinet Dealz', 'CabinetDealz', 'Cabinetdealz');

UPDATE outreach_settings
SET senderName = 'Old Guys Cabinetry'
WHERE senderName IN ('Cabinet Dealz', 'CabinetDealz', 'Cabinetdealz');
