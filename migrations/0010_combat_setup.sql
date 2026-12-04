-- Keep the initial battle snapshot so a shadow run can be replayed offline
-- after the client state is long gone.
ALTER TABLE combat_runs ADD COLUMN setup_json TEXT NOT NULL DEFAULT '';
