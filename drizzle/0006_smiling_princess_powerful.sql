CREATE TABLE `friendships` (
	`low` text NOT NULL,
	`high` text NOT NULL,
	`sender` text NOT NULL,
	`accepted` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`low`, `high`),
	FOREIGN KEY (`low`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`high`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `friendships_high` ON `friendships` (`high`);