-- A run pays out once on finish: accumulate the credited damage of the current run so
-- /raid/sync can pay the whole run at the end instead of rewarding every progress delta.
ALTER TABLE raid_participants ADD COLUMN last_run_credited INTEGER DEFAULT 0;
