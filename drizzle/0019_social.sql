CREATE TABLE `social_cheers` (
	`post` text NOT NULL,
	`player` text NOT NULL,
	`kind` text NOT NULL,
	PRIMARY KEY(`post`, `player`),
	FOREIGN KEY (`post`) REFERENCES `social_posts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`player`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `social_members` (
	`team` text NOT NULL,
	`player` text NOT NULL,
	`accepted` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`team`, `player`),
	FOREIGN KEY (`team`) REFERENCES `social_teams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`player`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `social_player` ON `social_members` (`player`);--> statement-breakpoint
CREATE TABLE `social_posts` (
	`id` text PRIMARY KEY NOT NULL,
	`author` text NOT NULL,
	`audience` text NOT NULL,
	`team` text,
	`content` text NOT NULL,
	`created` integer NOT NULL,
	FOREIGN KEY (`author`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team`) REFERENCES `social_teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `social_recent` ON `social_posts` (`created`,`id`);--> statement-breakpoint
CREATE INDEX `social_author` ON `social_posts` (`author`,`created`);--> statement-breakpoint
CREATE TABLE `social_teams` (
	`id` text PRIMARY KEY NOT NULL,
	`captain` text NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`captain`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action
);
