CREATE TABLE `limits` (
	`owner` text PRIMARY KEY NOT NULL,
	`window` integer NOT NULL,
	`count` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `posts` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`pinned` integer DEFAULT 0 NOT NULL,
	`circle` text,
	`accepted` text,
	`owner` text,
	`author` text NOT NULL,
	`author_name` text NOT NULL,
	`date` text NOT NULL,
	`body` text NOT NULL,
	`resource` text,
	`decision` text DEFAULT 'allow' NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`reviewed` integer DEFAULT 0 NOT NULL,
	`token` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `post_token` ON `posts` (`owner`,`token`);--> statement-breakpoint
CREATE TABLE `replies` (
	`id` text PRIMARY KEY NOT NULL,
	`post` text NOT NULL,
	`parent` text,
	`owner` text,
	`author` text NOT NULL,
	`author_name` text NOT NULL,
	`date` text NOT NULL,
	`body` text NOT NULL,
	`resource` text,
	`decision` text DEFAULT 'allow' NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`reviewed` integer DEFAULT 0 NOT NULL,
	`token` text,
	FOREIGN KEY (`post`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reply_token` ON `replies` (`owner`,`post`,`token`);--> statement-breakpoint
CREATE TABLE `saves` (
	`owner` text NOT NULL,
	`post` text NOT NULL,
	PRIMARY KEY(`owner`, `post`),
	FOREIGN KEY (`post`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE no action
);
