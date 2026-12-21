CREATE TABLE `line_waitlist` (
	`entry` integer PRIMARY KEY NOT NULL,
	`pair_hash` text,
	`expires` integer NOT NULL,
	`recipient` text,
	`locale` text NOT NULL,
	`delivery` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_try` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	FOREIGN KEY (`entry`) REFERENCES `court_entries`(`seq`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `line_pair` ON `line_waitlist` (`pair_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `line_delivery` ON `line_waitlist` (`delivery`);--> statement-breakpoint
CREATE INDEX `line_pending` ON `line_waitlist` (`status`,`next_try`);--> statement-breakpoint
CREATE INDEX `line_recipient` ON `line_waitlist` (`recipient`);