CREATE TABLE `social_game_invites` (
	`session` text NOT NULL,
	`team` text NOT NULL,
	`sender` text NOT NULL,
	`player` text NOT NULL,
	`expires` integer NOT NULL,
	`dismissed` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`session`, `player`),
	FOREIGN KEY (`session`) REFERENCES `court_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team`,`player`) REFERENCES `social_members`(`team`,`player`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team`,`sender`) REFERENCES `social_members`(`team`,`player`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `social_upcoming` ON `social_game_invites` (`player`,`expires`);