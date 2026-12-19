CREATE TABLE `group_invites` (
	`sender` text NOT NULL,
	`recipient` text NOT NULL,
	`event` text NOT NULL,
	`kind` text NOT NULL,
	`expires` integer NOT NULL,
	`dismissed` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`sender`, `recipient`, `event`)
);
--> statement-breakpoint
CREATE INDEX `active_group_invites` ON `group_invites` (`recipient`,`expires`);--> statement-breakpoint
CREATE TABLE `regular_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`members` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `regular_group_owner` ON `regular_groups` (`owner`);