-- Serialize against WA claims/owner operations. Retain evidence, approvals and offerings.
UPDATE rmg_private.wa_listed_claim_control_v1 SET enabled=false WHERE singleton AND enabled;
