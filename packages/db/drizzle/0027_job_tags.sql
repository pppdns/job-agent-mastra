CREATE TABLE `app_job_tags` (
	`job_id` text NOT NULL,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`job_id`, `kind`, `value`),
	FOREIGN KEY (`job_id`) REFERENCES `app_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `app_job_tags_kind_value_idx` ON `app_job_tags` (`kind`,`value`);--> statement-breakpoint
ALTER TABLE `app_jobs` ADD `tag_overrides` text;--> statement-breakpoint
ALTER TABLE `app_jobs` ADD `tags_version` integer;