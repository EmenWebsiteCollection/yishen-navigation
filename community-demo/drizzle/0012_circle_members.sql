CREATE TABLE `circle_members` (
	`circle` text NOT NULL,
	`owner` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`joined_at` text NOT NULL,
	PRIMARY KEY(`circle`, `owner`),
	FOREIGN KEY (`circle`) REFERENCES `circles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `circle_member_owner` ON `circle_members` (`owner`);--> statement-breakpoint
ALTER TABLE `circles` ADD `visibility` text DEFAULT 'public' NOT NULL;--> statement-breakpoint
-- #226 已有圈子保持公开，建圈人回填为圈主。
INSERT INTO `circle_members`(`circle`,`owner`,`role`,`joined_at`)
	SELECT `id`,`owner`,'owner','' FROM `circles` WHERE `owner` IS NOT NULL;
