CREATE TABLE `account_numbers` (
	`uid` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner` text NOT NULL,
	`join_code` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_numbers_owner_unique` ON `account_numbers` (`owner`);--> statement-breakpoint
CREATE UNIQUE INDEX `account_numbers_join_code_unique` ON `account_numbers` (`join_code`);