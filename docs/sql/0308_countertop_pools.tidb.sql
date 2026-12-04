-- Countertop pool: market-area signed countertop jobs filling one slab truck.
-- File number 0308. 0307 is the highest sibling at the time of writing; bump at
-- merge if a sibling takes 0308.
--
-- Paste ONE LINE at a time in the TiDB Cloud SQL editor: every statement is on
-- a single line by design, and every table is cabinet_dealz.<table>. No
-- IF NOT EXISTS anywhere, because TiDB Cloud rejects it on CREATE TABLE in some
-- regions.
--
-- Not applied by the application, and never run by CI. Tom runs it by hand.
--
-- Safe to re-run, but not silent: on a second run CREATE TABLE answers
-- "Table ... already exists", CREATE INDEX answers "Duplicate key name", and
-- the seed INSERT answers nothing because it is guarded on the slug. THAT ERROR
-- IS SAFE: the object already exists. Skip that line and paste the next.
--
-- What this adds:
--
--   countertop_pools       one row per market area. halfTruckSlabs and
--                          fullTruckSlabs drive the progress display.
--                          status moves filling -> payment -> ordered ->
--                          delivered; targetWeek is the tentative week given
--                          to customers, confirmedDate is only set after the
--                          paid threshold is reached.
--
--   countertop_pool_jobs   one row per customer sign-off. No deposit. A job
--                          counts only while status is signed or paid;
--                          cancelled jobs drop out of every count. The owning
--                          store sees the customer; every other store sees
--                          counts only. affiliateId is the store that sold the
--                          cabinets.
--
-- No customer pricing, contact details or store names are exposed by the pool
-- procedures; they are only read by house admin.

-- 1. Pools.
CREATE TABLE cabinet_dealz.countertop_pools (id INT NOT NULL AUTO_INCREMENT, slug VARCHAR(80) NOT NULL, name VARCHAR(120) NOT NULL, state VARCHAR(8) NOT NULL, isActive TINYINT(1) NOT NULL DEFAULT 1, halfTruckSlabs INT NOT NULL DEFAULT 20, fullTruckSlabs INT NOT NULL DEFAULT 40, bufferSlabs INT NOT NULL DEFAULT 42, status VARCHAR(16) NOT NULL DEFAULT 'filling', targetWeek VARCHAR(40) NULL, confirmedDate VARCHAR(20) NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY countertop_pools_slug_uq (slug)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. Signed jobs.
CREATE TABLE cabinet_dealz.countertop_pool_jobs (id INT NOT NULL AUTO_INCREMENT, poolId INT NOT NULL, affiliateId INT NOT NULL, customerName VARCHAR(160) NOT NULL, address VARCHAR(255) NULL, zip VARCHAR(12) NULL, signedOffAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, status VARCHAR(16) NOT NULL DEFAULT 'signed', paidAt TIMESTAMP NULL DEFAULT NULL, paymentDeadline TIMESTAMP NULL DEFAULT NULL, cancelledAt TIMESTAMP NULL DEFAULT NULL, cancelledByUserId INT NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY countertop_pool_jobs_pool_idx (poolId, status), KEY countertop_pool_jobs_affiliate_idx (affiliateId)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. The first market.
INSERT INTO cabinet_dealz.countertop_pools (slug, name, state, isActive, halfTruckSlabs, fullTruckSlabs, bufferSlabs, status) SELECT 'tampa-bay', 'Tampa Bay', 'FL', 1, 20, 40, 42, 'filling' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM cabinet_dealz.countertop_pools WHERE slug = 'tampa-bay');

