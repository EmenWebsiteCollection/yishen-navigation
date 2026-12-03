CREATE TABLE `identity_applications` (
	`id` text NOT NULL,
	`owner` text PRIMARY KEY NOT NULL,
	`group_name` text NOT NULL,
	`group_nickname` text NOT NULL,
	`uid` text,
	`join_code` text,
	`status` text NOT NULL,
	`evidence` text,
	`evidence_count` integer DEFAULT 0 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`revision` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identity_applications_id_unique` ON `identity_applications` (`id`);--> statement-breakpoint
CREATE INDEX `identity_pending` ON `identity_applications` (`status`,`updated_at`,`id`);--> statement-breakpoint
ALTER TABLE `pilot_members` ADD `application_invite` text;