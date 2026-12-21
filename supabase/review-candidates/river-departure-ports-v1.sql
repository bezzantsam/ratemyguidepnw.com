-- Both public trip-evidence readers resolve the author's state and lowercased departure here.
WITH departures(state, name, aliases) AS (VALUES
 ('OR', 'Fred''s Marina', ARRAY['Freds Marina', 'Fred’s Marina']),
 ('OR', 'Sportcraft Boat Ramp (Oregon City)', ARRAY['Sportcraft Boat Ramp', 'Sportcraft Landing', 'Oregon City Sportcraft Landing']),
 ('OR', 'Chinook Landing Marine Park (Fairview)', ARRAY['Chinook Landing Marine Park', 'Fairview Chinook Landing']),
 ('WA', 'Port of Kalama Marina', ARRAY['Kalama Marina', 'Port of Kalama Boat Launch'])
)
INSERT INTO rmg_private.review_trip_ports_v1 (state, match_name, name)
SELECT d.state, lower(label), d.name
FROM departures d CROSS JOIN LATERAL unnest(array_prepend(d.name, d.aliases)) AS labels(label)
-- Skip identical mappings on replay. A conflicting mapping raises a primary-key violation.
WHERE NOT EXISTS (
 SELECT FROM rmg_private.review_trip_ports_v1 existing
 WHERE (existing.state, existing.match_name, existing.name) = (d.state, lower(label), d.name)
);
