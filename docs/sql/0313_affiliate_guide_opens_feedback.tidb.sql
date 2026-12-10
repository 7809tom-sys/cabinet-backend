-- Affiliate guide opens and feedback. File number 0313. 0312 is the highest on
-- main at the time of writing; bump at merge if a sibling takes 0313.
--
-- TiDB Cloud SQL editor. Paste each numbered block on its own; one statement
-- per block. Every table is cabinet_dealz.<table>. Not applied by the app and
-- never run by CI. Tom runs it by hand.
--
-- Why (Tom, Dec 2026): see which guides affiliates open, and let each person
-- rate a guide and leave a comment. Admin sees everything; an affiliate never
-- sees another affiliate's rating, comment or any counts.
--
-- What this adds. Two NEW tables; nothing existing is changed or deleted:
--   affiliate_guide_opens     one row each time a person opens a published,
--                             affiliate-visible guide (affiliate_literature).
--   affiliate_guide_feedback  one rating (1-5) and optional comment per guide
--                             per PERSON. The server refuses a rating unless an
--                             open is recorded for that person and guide.
-- "Unique affiliates" in the admin view counts stores (affiliateId), not people.
-- No cost or margin columns.
--
-- Before this is run, the site keeps working: opening a guide works as today,
-- no opens are recorded, and the rating box says feedback is not available yet.
--
-- Safe to re-run, but not silent: a second run answers "Table ... already
-- exists" on blocks 2 and 3. THAT ERROR IS SAFE: skip that block.

-- 1. Read-only: confirm neither table exists yet. Expect zero rows.
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('affiliate_guide_opens', 'affiliate_guide_feedback');

-- 2. Guide opens. One row per open; counts are worked out from these rows.
CREATE TABLE cabinet_dealz.affiliate_guide_opens (id INT NOT NULL AUTO_INCREMENT, literatureId INT NOT NULL, affiliateId INT NOT NULL, userId INT NOT NULL, openedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY affiliate_guide_opens_guide_store_idx (literatureId, affiliateId), KEY affiliate_guide_opens_user_guide_idx (userId, literatureId)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Guide feedback. The UNIQUE key keeps one rating per guide per person; a second rating updates the first.
CREATE TABLE cabinet_dealz.affiliate_guide_feedback (id INT NOT NULL AUTO_INCREMENT, literatureId INT NOT NULL, affiliateId INT NOT NULL, userId INT NOT NULL, rating TINYINT NOT NULL, comment TEXT NULL, handledAt TIMESTAMP NULL DEFAULT NULL, handledByUserId INT NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY affiliate_guide_feedback_guide_user_uq (literatureId, userId), KEY affiliate_guide_feedback_store_idx (affiliateId)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Read-only: confirm both tables now exist. Expect two rows.
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('affiliate_guide_opens', 'affiliate_guide_feedback');

-- 5. Read-only: both tables start empty. Expect 0 and 0.
SELECT (SELECT COUNT(*) FROM cabinet_dealz.affiliate_guide_opens) AS opens, (SELECT COUNT(*) FROM cabinet_dealz.affiliate_guide_feedback) AS feedback;

-- 6.
COMMIT;

-- 7.
SELECT 'COMMITTED';
