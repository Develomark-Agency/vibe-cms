CREATE TABLE `vibe_variable_stale` (
	`id` text NOT NULL,
	`locale` text NOT NULL,
	`seq` integer NOT NULL,
	PRIMARY KEY(`id`, `locale`)
);
--> statement-breakpoint
CREATE TABLE `vibe_variable_uses` (
	`id` text NOT NULL,
	`locale` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`live` integer NOT NULL,
	`key` text NOT NULL,
	`path` text NOT NULL,
	`kind` text NOT NULL,
	`checked` integer NOT NULL,
	`issue` text
);
--> statement-breakpoint
CREATE INDEX `vibe_variable_uses_doc` ON `vibe_variable_uses` (`id`,`locale`);--> statement-breakpoint
CREATE INDEX `vibe_variable_uses_key` ON `vibe_variable_uses` (`key`);