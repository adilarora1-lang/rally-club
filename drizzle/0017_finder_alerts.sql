CREATE TABLE `finder_devices` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`keys` text NOT NULL,
	`language` text NOT NULL,
	FOREIGN KEY (`owner`) REFERENCES `finder_places`(`owner`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `finder_device_owner` ON `finder_devices` (`owner`);--> statement-breakpoint
CREATE TABLE `finder_posts` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ref` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `finder_posts_ref_unique` ON `finder_posts` (`ref`);--> statement-breakpoint
CREATE TABLE `finder_push_keys` (
	`id` integer PRIMARY KEY NOT NULL,
	`public_key` text NOT NULL,
	`private_key` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `finder_places` ADD `alerts_after` integer;--> statement-breakpoint
ALTER TABLE `finder_places` ADD `read_through` integer DEFAULT 0 NOT NULL;