CREATE TABLE `topic_rounds` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`created_at` text NOT NULL,
	`closed` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `topic_one_open` ON `topic_rounds` (`closed`) WHERE closed = 0;--> statement-breakpoint
CREATE TABLE `topic_supports` (
	`post` text NOT NULL,
	`owner` text NOT NULL,
	PRIMARY KEY(`post`, `owner`),
	FOREIGN KEY (`post`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `posts` ADD `topic_round` text REFERENCES topic_rounds(id);--> statement-breakpoint
ALTER TABLE `posts` ADD `topic_selected` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `posts` ADD `answers_topic` text REFERENCES posts(id);--> statement-breakpoint
CREATE INDEX `post_topic_round` ON `posts` (`topic_round`,`decision`);--> statement-breakpoint
CREATE INDEX `post_answers_topic` ON `posts` (`answers_topic`,`decision`);