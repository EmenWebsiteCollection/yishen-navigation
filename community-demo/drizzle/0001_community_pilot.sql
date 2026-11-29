CREATE TABLE `moderation_events` (
	`id` text PRIMARY KEY NOT NULL,
	`target` text NOT NULL,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`reason` text NOT NULL,
	`date` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pilot_members` (
	`owner` text PRIMARY KEY NOT NULL,
	`verifier` text NOT NULL,
	`code_hash` text,
	`code_expires` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`verified_at` integer
);
--> statement-breakpoint
CREATE TABLE `reports` (
	`id` text PRIMARY KEY NOT NULL,
	`post` text NOT NULL,
	`reply` text DEFAULT '' NOT NULL,
	`reporter` text NOT NULL,
	`reason` text NOT NULL,
	`date` text NOT NULL,
	`closed` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`post`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `report_once` ON `reports` (`reporter`,`post`,`reply`);--> statement-breakpoint
ALTER TABLE `posts` ADD `policy` text;--> statement-breakpoint
ALTER TABLE `posts` ADD `published` text;--> statement-breakpoint
ALTER TABLE `replies` ADD `published` text;--> statement-breakpoint
CREATE INDEX `reply_visibility` ON `replies` (`post`,`parent`,`decision`);