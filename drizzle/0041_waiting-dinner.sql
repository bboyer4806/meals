PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_waiting_amounts` (
	`id` integer PRIMARY KEY NOT NULL,
	`household_id` integer NOT NULL,
	`item_id` integer NOT NULL,
	`quantity` real NOT NULL,
	`unit` text,
	`need_id` integer,
	`dinner_id` integer,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`item_id`) REFERENCES `items`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`need_id`) REFERENCES `grocery_needs`(`household_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`household_id`,`dinner_id`) REFERENCES `dinners`(`household_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "waiting_amounts_quantity" CHECK("__new_waiting_amounts"."quantity" != 0)
);
--> statement-breakpoint
INSERT INTO `__new_waiting_amounts`("id", "household_id", "item_id", "quantity", "unit", "need_id", "dinner_id") SELECT "id", "household_id", "item_id", "quantity", "unit", "need_id", "dinner_id" FROM `waiting_amounts`;--> statement-breakpoint
DROP TABLE `waiting_amounts`;--> statement-breakpoint
ALTER TABLE `__new_waiting_amounts` RENAME TO `waiting_amounts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `waiting_amounts_item` ON `waiting_amounts` (`item_id`);--> statement-breakpoint
CREATE INDEX `waiting_amounts_dinner` ON `waiting_amounts` (`dinner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `waiting_amounts_need` ON `waiting_amounts` (`need_id`);