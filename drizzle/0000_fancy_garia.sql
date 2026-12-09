CREATE TABLE `bookings` (
	`game` text NOT NULL,
	`guest` text NOT NULL,
	`name` text NOT NULL,
	PRIMARY KEY(`game`, `guest`),
	FOREIGN KEY (`game`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `games` (
	`id` text PRIMARY KEY NOT NULL,
	`host` text NOT NULL,
	`request_key` text NOT NULL,
	`event` text NOT NULL,
	`starts` integer NOT NULL,
	`capacity` integer NOT NULL,
	`cancelled` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `games_host_request` ON `games` (`host`,`request_key`);