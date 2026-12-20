-- Rebrand published affiliate marketing-hub guides and PDF titles.
-- Safe to re-run. Does not change /manus-storage URLs, including the hashed
-- welcome-guide object that still needs a fresh upload after the PDF is replaced.

UPDATE affiliate_resources
SET body = REPLACE(REPLACE(REPLACE(body, 'Cabinet Dealz', 'Old Guys Cabinetry'), 'CabinetDealz', 'Old Guys Cabinetry'), 'Cabinetdealz', 'Old Guys Cabinetry')
WHERE type IN ('guide', 'script', 'social', 'pdf')
  AND (
    body LIKE '%Cabinet Dealz%'
    OR body LIKE '%CabinetDealz%'
    OR body LIKE '%Cabinetdealz%'
  );

UPDATE affiliate_resources
SET title = REPLACE(REPLACE(REPLACE(title, 'Cabinet Dealz', 'Old Guys Cabinetry'), 'CabinetDealz', 'Old Guys Cabinetry'), 'Cabinetdealz', 'Old Guys Cabinetry')
WHERE type IN ('guide', 'script', 'social', 'pdf')
  AND (
    title LIKE '%Cabinet Dealz%'
    OR title LIKE '%CabinetDealz%'
    OR title LIKE '%Cabinetdealz%'
  );
