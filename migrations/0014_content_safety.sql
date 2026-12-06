-- Content-safety update for existing raid rows seeded before the de-identification pass.
UPDATE raid_events
   SET title = 'Бывший из общего чата', boss_name = 'Созвон-Босс'
 WHERE event_id = 'vlad_husband';

UPDATE raid_events
   SET title = 'Бывшая гостя', boss_name = 'Соня Сплетница'
 WHERE event_id = 'sonya_syphilis';
