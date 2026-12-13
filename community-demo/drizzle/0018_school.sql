ALTER TABLE `community_profiles` ADD `school` text;
--> statement-breakpoint
ALTER TABLE `community_profiles` ADD `department` text;
--> statement-breakpoint
CREATE INDEX `community_profiles_school` ON `community_profiles` (`school`);
