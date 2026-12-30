ALTER TABLE `videos` ADD `shared_by` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `featured_at` integer;--> statement-breakpoint
CREATE INDEX `videos_profile` ON `videos` (`shared_by`,`audience`,`featured_at`);