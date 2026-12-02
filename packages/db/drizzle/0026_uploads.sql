CREATE TABLE `app_uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`file_name` text NOT NULL,
	`media_type` text NOT NULL,
	`size` integer NOT NULL,
	`pages` integer NOT NULL,
	`text` text NOT NULL,
	`truncated` integer NOT NULL,
	`data` blob NOT NULL,
	`thread_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `app_sources` ADD `upload_id` text REFERENCES app_uploads(id);