CREATE TABLE `player_profiles` (
	`owner` text PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`years` integer NOT NULL,
	`level` text NOT NULL,
	`listed` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `player_profiles_id_unique` ON `player_profiles` (`id`);--> statement-breakpoint
CREATE INDEX `player_directory` ON `player_profiles` (`listed`,`id`);