CREATE TABLE `group_events` (
	`group_id` text NOT NULL,
	`event` text NOT NULL,
	`kind` text NOT NULL,
	`starts` integer NOT NULL,
	PRIMARY KEY(`group_id`, `event`),
	FOREIGN KEY (`group_id`) REFERENCES `regular_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
