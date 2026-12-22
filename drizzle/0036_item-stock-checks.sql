PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_items` (
	`id` integer PRIMARY KEY NOT NULL,
	`household_id` integer NOT NULL,
	`name` text NOT NULL,
	`notes` text,
	`default_store_id` integer,
	`always_have` integer DEFAULT false NOT NULL,
	`stock_quantity` real,
	`stock_unit` text,
	`photo_key` text,
	`standard_image_checked_at` integer,
	`standard_photo_key` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`default_store_id`) REFERENCES `stores`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "items_stock_quantity" CHECK("__new_items"."stock_quantity" >= 0),
	CONSTRAINT "items_stock_unit" CHECK("__new_items"."stock_unit" is null or "__new_items"."stock_quantity" is not null),
	CONSTRAINT "items_always_have" CHECK(not "__new_items"."always_have" or "__new_items"."stock_quantity" is null)
);
--> statement-breakpoint
INSERT INTO `__new_items`("id", "household_id", "name", "notes", "default_store_id", "always_have", "stock_quantity", "stock_unit", "photo_key", "standard_image_checked_at", "standard_photo_key", "archived_at", "created_at") SELECT "id", "household_id", "name", "notes", "default_store_id", "always_have", "stock_quantity", "stock_unit", "photo_key", "standard_image_checked_at", "standard_photo_key", "archived_at", "created_at" FROM `items`;--> statement-breakpoint
DROP TABLE `items`;--> statement-breakpoint
ALTER TABLE `__new_items` RENAME TO `items`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `items_photo_key` ON `items` (`photo_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `items_household_id` ON `items` (`household_id`,`id`);