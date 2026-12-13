CREATE TABLE `membership_renewals` (
	`owner` text PRIMARY KEY NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`requested_at` text NOT NULL,
	`result` text,
	`handled_at` text,
	`handled_by` text
);
--> statement-breakpoint
CREATE INDEX `membership_renewal_pending` ON `membership_renewals` (`result`, `requested_at`);
