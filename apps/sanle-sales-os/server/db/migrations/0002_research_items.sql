CREATE TABLE `research_items` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text,
	`market_code` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`impact` text,
	`confidence` text NOT NULL,
	`source_label` text NOT NULL,
	`source_url` text,
	`observed_at` text NOT NULL,
	`status` text DEFAULT 'found' NOT NULL,
	`data_origin` text DEFAULT 'sample' NOT NULL,
	`import_key` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_import` ON `research_items` (`account_id`,`import_key`);
--> statement-breakpoint
CREATE INDEX `research_account` ON `research_items` (`account_id`);
