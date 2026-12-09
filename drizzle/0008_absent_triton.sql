CREATE TABLE `court_entries` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session` text NOT NULL,
	`slot` integer NOT NULL,
	`player` text NOT NULL,
	`name` text NOT NULL,
	`confirmed` integer NOT NULL,
	FOREIGN KEY (`session`) REFERENCES `court_sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_slot_player` ON `court_entries` (`session`,`slot`,`player`);--> statement-breakpoint
CREATE INDEX `session_player` ON `court_entries` (`player`,`session`);--> statement-breakpoint
CREATE TABLE `court_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`host` text NOT NULL,
	`request_key` text NOT NULL,
	`details` text NOT NULL,
	`cancelled` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_host_request` ON `court_sessions` (`host`,`request_key`);