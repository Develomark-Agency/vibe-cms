ALTER TABLE `vibe_documents` ADD `position` text;--> statement-breakpoint
CREATE INDEX `vibe_documents_position` ON `vibe_documents` (`type`,`position`);