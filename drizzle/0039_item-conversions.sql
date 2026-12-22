CREATE TABLE `item_conversions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`household_id` integer NOT NULL,
	`item_id` integer NOT NULL,
	`quantity` real NOT NULL,
	`unit` text,
	`equals_quantity` real NOT NULL,
	`equals_unit` text,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`item_id`) REFERENCES `items`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "item_conversions_quantity" CHECK("item_conversions"."quantity" > 0),
	CONSTRAINT "item_conversions_equals_quantity" CHECK("item_conversions"."equals_quantity" > 0)
);
--> statement-breakpoint
CREATE INDEX `item_conversions_item` ON `item_conversions` (`item_id`);--> statement-breakpoint
CREATE TABLE `waiting_amounts` (
	`id` integer PRIMARY KEY NOT NULL,
	`household_id` integer NOT NULL,
	`item_id` integer NOT NULL,
	`quantity` real NOT NULL,
	`unit` text,
	`need_id` integer,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`item_id`) REFERENCES `items`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`need_id`) REFERENCES `grocery_needs`(`household_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "waiting_amounts_quantity" CHECK("waiting_amounts"."quantity" != 0)
);
--> statement-breakpoint
CREATE INDEX `waiting_amounts_item` ON `waiting_amounts` (`item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `waiting_amounts_need` ON `waiting_amounts` (`need_id`);