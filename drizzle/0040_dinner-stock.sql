CREATE TABLE `taken_amounts` (
	`id` integer PRIMARY KEY NOT NULL,
	`household_id` integer NOT NULL,
	`dinner_id` integer NOT NULL,
	`item_id` integer NOT NULL,
	`quantity` real NOT NULL,
	`unit` text,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`dinner_id`) REFERENCES `dinners`(`household_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`household_id`,`item_id`) REFERENCES `items`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "taken_amounts_quantity" CHECK("taken_amounts"."quantity" > 0)
);
--> statement-breakpoint
CREATE INDEX `taken_amounts_dinner` ON `taken_amounts` (`dinner_id`);--> statement-breakpoint
CREATE INDEX `taken_amounts_item` ON `taken_amounts` (`item_id`);--> statement-breakpoint
ALTER TABLE `households` ADD `dinners_used_from` text;--> statement-breakpoint
ALTER TABLE `households` ADD `dinners_used_through` text;--> statement-breakpoint
ALTER TABLE `items` ADD `counted_through` text;--> statement-breakpoint
ALTER TABLE `waiting_amounts` ADD `dinner_id` integer;