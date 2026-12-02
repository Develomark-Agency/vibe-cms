CREATE TABLE `vibe_link_stale` (
	`id` text NOT NULL,
	`locale` text NOT NULL,
	`copy` text NOT NULL,
	`seq` integer NOT NULL,
	PRIMARY KEY(`id`, `locale`, `copy`)
);
--> statement-breakpoint
CREATE TABLE `vibe_links` (
	`from_id` text NOT NULL,
	`from_locale` text NOT NULL,
	`copy` text NOT NULL,
	`from_type` text NOT NULL,
	`path` text NOT NULL,
	`kind` text NOT NULL,
	`to_type` text,
	`to_id` text NOT NULL,
	`anchor` text
);
--> statement-breakpoint
CREATE INDEX `vibe_links_to` ON `vibe_links` (`to_id`,`kind`,`from_locale`);--> statement-breakpoint
CREATE INDEX `vibe_links_from` ON `vibe_links` (`from_id`,`from_locale`,`copy`);