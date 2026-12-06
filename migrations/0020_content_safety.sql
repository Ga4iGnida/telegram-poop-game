-- PHASE 6: remove legacy player-facing slurs from persisted raid metadata.
-- The event IDs remain stable; only display strings are replaced.

UPDATE raid_events
SET boss_name = REPLACE(boss_name, 'Владосос', 'Босс')
WHERE boss_name LIKE '%Владосос%';

UPDATE raid_events
SET title = REPLACE(title, 'Владосос', 'Босс')
WHERE title LIKE '%Владосос%';
