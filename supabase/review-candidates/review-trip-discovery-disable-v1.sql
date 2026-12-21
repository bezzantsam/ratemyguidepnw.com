-- Stop new location patches and discovery reads without mutating stored data.
UPDATE rmg_private.review_trip_discovery_control_v1 SET enabled=false WHERE singleton;
