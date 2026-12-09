ALTER TABLE `videos` ADD `session_id` text;--> statement-breakpoint
CREATE INDEX `videos_session` ON `videos` (`session_id`,`created`);