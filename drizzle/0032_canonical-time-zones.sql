-- Households' time zones are now saved by their canonical names, the ones Node gives them (section
-- 5, MEA-272). Each one saved before becomes its canonical name: america/chicago and US/Central
-- become America/Chicago, and America/Chicago stays as it is. canonical_time_zone() is the app's own
-- function, registered before migrating. A time zone Node doesn't know stops the migration,
-- changing nothing.
UPDATE `households`
SET `time_zone` = canonical_time_zone(`time_zone`)
WHERE `time_zone` <> canonical_time_zone(`time_zone`);
