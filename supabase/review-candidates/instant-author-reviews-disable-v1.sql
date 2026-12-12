-- Pause author publication without changing reviews, receipts, reports or independent claim gates.
UPDATE rmg_private.instant_review_control_v1 SET enabled=false WHERE singleton;
