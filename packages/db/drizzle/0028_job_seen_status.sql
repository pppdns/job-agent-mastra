-- "Seen" becomes a status the user sets. Jobs that opening them marked seen more than 3 weeks ago
-- (and the user left at new) move to seen; the recent ones stay new, so they show as unseen again.
UPDATE `app_jobs` SET `status` = 'seen', `status_changed_at` = `seen_at`
WHERE `status` = 'new' AND `archived_at` IS NULL AND `seen_at` IS NOT NULL
  AND `seen_at` < unixepoch() * 1000 - 21 * 86400000;--> statement-breakpoint
ALTER TABLE `app_jobs` DROP COLUMN `seen_at`;
