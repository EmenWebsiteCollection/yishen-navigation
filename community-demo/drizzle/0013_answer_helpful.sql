CREATE TABLE `answer_helpful` (
	`reply` text NOT NULL,
	`owner` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`reply`, `owner`),
	FOREIGN KEY (`reply`) REFERENCES `replies`(`id`) ON UPDATE no action ON DELETE no action
);
