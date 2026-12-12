-- Pause feature changes only. Keep stored review and approved offering data.
UPDATE rmg_private.booking_trip_features_control_v1 SET enabled=false WHERE singleton;
