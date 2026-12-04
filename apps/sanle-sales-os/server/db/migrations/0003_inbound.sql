CREATE TABLE `opportunities` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text,
	`source` text NOT NULL,
	`title` text NOT NULL,
	`stage` text DEFAULT '新询盘' NOT NULL,
	`owner_id` text,
	`next_action` text DEFAULT '' NOT NULL,
	`sla_due` text,
	`intent` text DEFAULT 'other' NOT NULL,
	`verdict` text DEFAULT '待核实' NOT NULL,
	`hits` text DEFAULT '[]' NOT NULL,
	`data_origin` text DEFAULT 'sample' NOT NULL,
	`import_key` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `opp_import` ON `opportunities` (`import_key`);
--> statement-breakpoint
CREATE INDEX `opp_account` ON `opportunities` (`account_id`);
--> statement-breakpoint
CREATE INDEX `opp_sla` ON `opportunities` (`sla_due`);
--> statement-breakpoint
CREATE TABLE `inbound_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`opportunity_id` text,
	`account_id` text,
	`channel` text NOT NULL,
	`direction` text DEFAULT 'in' NOT NULL,
	`peer` text DEFAULT '' NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`occurred_at` text NOT NULL,
	`hits` text DEFAULT '[]' NOT NULL,
	`data_origin` text DEFAULT 'sample' NOT NULL,
	`import_key` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inbound_import` ON `inbound_messages` (`import_key`);
--> statement-breakpoint
CREATE INDEX `inbound_account` ON `inbound_messages` (`account_id`);
--> statement-breakpoint
CREATE INDEX `inbound_opp` ON `inbound_messages` (`opportunity_id`);
