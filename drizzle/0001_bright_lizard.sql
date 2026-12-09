ALTER TABLE `games` ADD `visibility` text DEFAULT 'unlisted' NOT NULL;--> statement-breakpoint
CREATE INDEX `games_discovery` ON `games` (`visibility`,`cancelled`,`starts`,`id`);