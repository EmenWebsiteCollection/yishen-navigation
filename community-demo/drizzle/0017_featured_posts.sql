ALTER TABLE `posts` ADD `featured` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `posts` ADD `featured_at` text;
--> statement-breakpoint
CREATE INDEX `posts_featured` ON `posts` (`featured`, `featured_at`);
