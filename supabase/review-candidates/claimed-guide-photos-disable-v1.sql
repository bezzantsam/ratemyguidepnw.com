-- Stops reads and writes immediately while preserving claims, reports and stored derivatives.
UPDATE rmg_private.guide_photo_control_v1 SET enabled=false WHERE singleton;
