CREATE TABLE `activities` (
	`post` text PRIMARY KEY NOT NULL,
	`starts_at` text NOT NULL,
	`capacity` integer NOT NULL,
	FOREIGN KEY (`post`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `activity_schedule` ON `activities` (`starts_at`,`post`);--> statement-breakpoint
CREATE TABLE `activity_registrations` (
	`activity` text NOT NULL,
	`owner` text NOT NULL,
	PRIMARY KEY(`activity`, `owner`),
	FOREIGN KEY (`activity`) REFERENCES `activities`(`post`) ON UPDATE no action ON DELETE no action
);
