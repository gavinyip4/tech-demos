CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`market_code` text NOT NULL,
	`name` text NOT NULL,
	`name_norm` text NOT NULL,
	`legal_id` text,
	`legal_id_type` text,
	`entity_type` text DEFAULT '' NOT NULL,
	`product_route` text DEFAULT '' NOT NULL,
	`website` text,
	`address` text,
	`city` text,
	`tier` text DEFAULT 'C' NOT NULL,
	`rating_raw` text,
	`tier_legacy` text,
	`score` integer,
	`score_components` text,
	`light` text,
	`stage` text DEFAULT '待开发' NOT NULL,
	`owner_id` text,
	`stock_check` text DEFAULT 'pending' NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`entry_point` text DEFAULT '' NOT NULL,
	`warning` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`stats` text,
	`data_origin` text DEFAULT 'real' NOT NULL,
	`import_key` text NOT NULL,
	`import_run_id` text,
	`last_contact_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_import_key` ON `accounts` (`market_code`,`import_key`);--> statement-breakpoint
CREATE INDEX `accounts_market` ON `accounts` (`market_code`);--> statement-breakpoint
CREATE INDEX `accounts_name_norm` ON `accounts` (`name_norm`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`ts` text NOT NULL,
	`actor` text DEFAULT 'Gavin' NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`before` text,
	`after` text,
	`note` text
);
--> statement-breakpoint
CREATE INDEX `audit_entity` ON `audit_log` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_ts` ON `audit_log` (`ts`);--> statement-breakpoint
CREATE TABLE `cadence_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`cadence_id` text NOT NULL,
	`step_no` integer NOT NULL,
	`label` text NOT NULL,
	`channel` text NOT NULL,
	`offset_business_days` integer NOT NULL,
	`purpose` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cadences` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`is_default` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `competitor_prices` (
	`id` text PRIMARY KEY NOT NULL,
	`market_code` text NOT NULL,
	`spec` text NOT NULL,
	`competitor` text DEFAULT '' NOT NULL,
	`price_usd_per_m2` real NOT NULL,
	`incoterm` text DEFAULT '' NOT NULL,
	`source` text DEFAULT '' NOT NULL,
	`observed_at` text,
	`data_origin` text DEFAULT 'real' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `contact_points` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`contact_id` text,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`value_norm` text NOT NULL,
	`confidence` text DEFAULT 'unverified' NOT NULL,
	`evidence` text DEFAULT '' NOT NULL,
	`is_generic` integer DEFAULT false NOT NULL,
	`source_url` text,
	`source_name` text,
	`note` text DEFAULT '' NOT NULL,
	`delivery_status` text DEFAULT 'unknown' NOT NULL,
	`do_not_contact` integer DEFAULT false NOT NULL,
	`checked_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cp_unique` ON `contact_points` (`account_id`,`kind`,`value_norm`);--> statement-breakpoint
CREATE INDEX `cp_account` ON `contact_points` (`account_id`);--> statement-breakpoint
CREATE INDEX `cp_norm` ON `contact_points` (`kind`,`value_norm`);--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`name` text,
	`role_title` text DEFAULT '' NOT NULL,
	`kind` text DEFAULT 'company' NOT NULL,
	`procurement_status` text DEFAULT 'unverified' NOT NULL,
	`disposition` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`import_key` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `contacts_import_key` ON `contacts` (`account_id`,`import_key`);--> statement-breakpoint
CREATE INDEX `contacts_account` ON `contacts` (`account_id`);--> statement-breakpoint
CREATE TABLE `data_quality_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`import_run_id` text NOT NULL,
	`market_code` text NOT NULL,
	`account_id` text,
	`severity` text DEFAULT 'medium' NOT NULL,
	`kind` text NOT NULL,
	`detail` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `deals` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`title` text NOT NULL,
	`stage` text DEFAULT '询盘确认' NOT NULL,
	`owner_id` text,
	`spec` text DEFAULT '' NOT NULL,
	`containers` integer,
	`incoterm` text,
	`dest_port` text,
	`fob_confirmed` integer DEFAULT false NOT NULL,
	`next_step_date` text,
	`note` text DEFAULT '' NOT NULL,
	`data_origin` text DEFAULT 'real' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `enrollments` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`contact_id` text,
	`cadence_id` text NOT NULL,
	`owner_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`current_step` integer DEFAULT 1 NOT NULL,
	`next_due_date` text,
	`stop_reason` text,
	`started_at` text NOT NULL,
	`stopped_at` text
);
--> statement-breakpoint
CREATE INDEX `enr_account` ON `enrollments` (`account_id`);--> statement-breakpoint
CREATE INDEX `enr_status` ON `enrollments` (`status`);--> statement-breakpoint
CREATE TABLE `import_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`market_code` text NOT NULL,
	`adapter` text NOT NULL,
	`source_dir` text DEFAULT '' NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`status` text DEFAULT 'running' NOT NULL,
	`counts` text,
	`data_origin` text DEFAULT 'real' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `interactions` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`contact_id` text,
	`deal_id` text,
	`type` text NOT NULL,
	`direction` text DEFAULT 'internal' NOT NULL,
	`occurred_at` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`meta` text,
	`actor` text DEFAULT '系统' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `int_account` ON `interactions` (`account_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `markets` (
	`code` text PRIMARY KEY NOT NULL,
	`name_zh` text NOT NULL,
	`name_en` text NOT NULL,
	`region` text DEFAULT '' NOT NULL,
	`iso_numeric` text,
	`priority` integer DEFAULT 5 NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`language` text DEFAULT 'en' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`deal_id` text,
	`account_id` text NOT NULL,
	`pi_no` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`incoterm` text,
	`dest_port` text,
	`payment_terms` text,
	`container_type` text,
	`containers` integer,
	`currency` text DEFAULT 'USD' NOT NULL,
	`total_amount` real,
	`consignee` text,
	`hs_code` text,
	`lines` text DEFAULT '[]' NOT NULL,
	`docs` text DEFAULT '{}' NOT NULL,
	`checklist` text DEFAULT '{}' NOT NULL,
	`fob_confirmed` integer DEFAULT false NOT NULL,
	`quote_valid_until` text,
	`data_origin` text DEFAULT 'real' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `owners` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`role` text DEFAULT '销售' NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `quotes` (
	`id` text PRIMARY KEY NOT NULL,
	`deal_id` text,
	`account_id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`incoterm` text DEFAULT 'FOB' NOT NULL,
	`dest_port` text,
	`container_type` text DEFAULT '20GP' NOT NULL,
	`inputs` text NOT NULL,
	`result` text,
	`sell_price_usd_per_m2` real,
	`valid_until` text,
	`note` text DEFAULT '' NOT NULL,
	`data_origin` text DEFAULT 'real' NOT NULL,
	`created_at` text NOT NULL,
	`sent_at` text
);
--> statement-breakpoint
CREATE TABLE `saved_views` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`page` text DEFAULT 'accounts' NOT NULL,
	`filters` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`market_code` text NOT NULL,
	`url` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`level` text DEFAULT 'C' NOT NULL,
	`supports` text DEFAULT '' NOT NULL,
	`limits` text DEFAULT '' NOT NULL,
	`checked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sources_market_url` ON `sources` (`market_code`,`url`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`account_id` text NOT NULL,
	`enrollment_id` text,
	`contact_point_id` text,
	`step_no` integer,
	`label` text,
	`channel` text DEFAULT 'email' NOT NULL,
	`due_date` text NOT NULL,
	`status` text DEFAULT 'pending_approval' NOT NULL,
	`subject` text,
	`body` text,
	`lint` text,
	`checklist` text,
	`owner_id` text,
	`approved_by` text,
	`approved_at` text,
	`content_hash` text,
	`completed_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tasks_due` ON `tasks` (`due_date`,`status`);--> statement-breakpoint
CREATE INDEX `tasks_account` ON `tasks` (`account_id`);--> statement-breakpoint
CREATE TABLE `trade_records` (
	`id` text PRIMARY KEY NOT NULL,
	`market_code` text NOT NULL,
	`account_id` text,
	`importer_name` text NOT NULL,
	`date` text,
	`exporter` text,
	`origin` text,
	`description` text,
	`hs` text,
	`qty` real,
	`unit` text,
	`qty_m2` real,
	`weight_kg` real,
	`amount_usd` real,
	`load_port` text,
	`discharge_port` text,
	`category` text,
	`is_target` integer DEFAULT false NOT NULL,
	`is_duplicate` integer DEFAULT false NOT NULL,
	`anomaly` text,
	`raw_row` integer,
	`data_origin` text DEFAULT 'real' NOT NULL,
	`import_key` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tr_import_key` ON `trade_records` (`market_code`,`import_key`);--> statement-breakpoint
CREATE INDEX `tr_account` ON `trade_records` (`account_id`);