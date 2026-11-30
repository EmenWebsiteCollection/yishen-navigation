CREATE TABLE `circles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`owner` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `circles_name_key_unique` ON `circles` (`name_key`);