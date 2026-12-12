-- Add departure towns without identifying a specific dock or changing saved trip data.
WITH towns(state,match_name,name) AS (VALUES
 ('OR','charleston harbor','Charleston'),
 ('OR','rainier','Rainier'),
 ('OR','portland','Portland')
)
INSERT INTO rmg_private.review_trip_ports_v1(state,match_name,name)
SELECT state,match_name,name FROM towns
WHERE NOT EXISTS (
 SELECT 1 FROM rmg_private.review_trip_ports_v1 existing
 WHERE (existing.state,existing.match_name,existing.name)=(towns.state,towns.match_name,towns.name)
);
