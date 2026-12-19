CREATE TABLE `expired_offers` (
	`entry` integer PRIMARY KEY NOT NULL,
	`player` text NOT NULL,
	`session` text NOT NULL,
	`slot` integer NOT NULL,
	`expired` integer NOT NULL,
	FOREIGN KEY (`session`) REFERENCES `court_sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recent_expiry` ON `expired_offers` (`player`,`expired`);--> statement-breakpoint
CREATE TABLE `spare_places` (
	`token` text PRIMARY KEY NOT NULL,
	`session` text NOT NULL,
	`slot` integer NOT NULL,
	FOREIGN KEY (`session`) REFERENCES `court_sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `one_open_spare` ON `spare_places` (`session`);--> statement-breakpoint
ALTER TABLE `court_entries` ADD `offer_until` integer;--> statement-breakpoint
ALTER TABLE `court_entries` ADD `spare_id` text;--> statement-breakpoint
CREATE INDEX `session_offer_expiry` ON `court_entries` (`offer_until`);--> statement-breakpoint
CREATE UNIQUE INDEX `claimed_spare` ON `court_entries` (`spare_id`);--> statement-breakpoint
-- Give existing unconfirmed offers one fresh window on upgrade.
UPDATE court_entries AS e SET offer_until=min(
  unixepoch()*1000+1800000,
  (SELECT json_extract(s.details,'$.slots['||e.slot||'].start') FROM court_sessions s WHERE s.id=e.session)
) WHERE e.confirmed=0 AND EXISTS (
  SELECT 1 FROM court_sessions s WHERE s.id=e.session AND s.cancelled=0
    AND json_extract(s.details,'$.slots['||e.slot||'].start')>unixepoch()*1000
    AND (SELECT count(*) FROM court_entries q WHERE q.session=e.session AND q.slot=e.slot AND q.seq<e.seq)
      < json_extract(s.details,'$.slots['||e.slot||'].capacity')
);
