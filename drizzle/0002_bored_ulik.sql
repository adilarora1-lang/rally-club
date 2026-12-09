CREATE TABLE `video_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`video` text NOT NULL,
	`at` integer NOT NULL,
	`author` text NOT NULL,
	`body` text NOT NULL,
	`created` integer NOT NULL,
	FOREIGN KEY (`video`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_comments_time` ON `video_comments` (`video`,`created`);--> statement-breakpoint
CREATE TABLE `videos` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`title` text NOT NULL,
	`duration` integer NOT NULL,
	`mime` text NOT NULL,
	`bytes` integer NOT NULL,
	`audience` text DEFAULT 'pending' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `videos_audience_created` ON `videos` (`audience`,`created`);