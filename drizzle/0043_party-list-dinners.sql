CREATE TABLE `party_list_dinners` (
	`id` integer PRIMARY KEY NOT NULL,
	`household_id` integer NOT NULL,
	`party_list_id` integer NOT NULL,
	`dinner_id` integer NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`party_list_id`) REFERENCES `party_lists`(`household_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`household_id`,`dinner_id`) REFERENCES `dinners`(`household_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `party_list_dinners_list_dinner` ON `party_list_dinners` (`party_list_id`,`dinner_id`);--> statement-breakpoint
CREATE INDEX `party_list_dinners_dinner` ON `party_list_dinners` (`dinner_id`);