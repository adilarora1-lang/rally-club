CREATE TABLE `discovery_mutes` (
	`player` text NOT NULL,
	`muted` text NOT NULL,
	PRIMARY KEY(`player`, `muted`),
	FOREIGN KEY (`player`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`muted`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `hit_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`sender` text NOT NULL,
	`recipient` text NOT NULL,
	`sender_revision` text NOT NULL,
	`recipient_revision` text NOT NULL,
	`starts` text NOT NULL,
	`until` text NOT NULL,
	`status` text NOT NULL,
	`created` integer NOT NULL,
	FOREIGN KEY (`sender`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipient`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `hit_sent` ON `hit_invites` (`sender`,`created`);--> statement-breakpoint
CREATE INDEX `hit_received` ON `hit_invites` (`recipient`,`created`);--> statement-breakpoint
CREATE TABLE `player_discovery` (
	`player` text PRIMARY KEY NOT NULL,
	`revision` text NOT NULL,
	`area` text NOT NULL,
	`area_key` text NOT NULL,
	`preference` text NOT NULL,
	`tolerance` integer NOT NULL,
	`windows` text NOT NULL,
	`audience` text NOT NULL,
	`alerts` integer NOT NULL,
	FOREIGN KEY (`player`) REFERENCES `player_profiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `player_discovery_area` ON `player_discovery` (`area_key`,`audience`);