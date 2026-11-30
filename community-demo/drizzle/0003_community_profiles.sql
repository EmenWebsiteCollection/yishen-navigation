CREATE TABLE `community_profiles` (
	`owner` text PRIMARY KEY NOT NULL,
	`public_id` text NOT NULL,
	`handle` text NOT NULL,
	`display_name` text NOT NULL,
	`avatar_key` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `community_profiles_public_id_unique` ON `community_profiles` (`public_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `community_profiles_handle_unique` ON `community_profiles` (`handle`);--> statement-breakpoint
CREATE UNIQUE INDEX `community_profiles_avatar_key_unique` ON `community_profiles` (`avatar_key`);