-- Warrior Kid Way: core schema. Timestamps are ISO-8601 UTC strings.
-- Durations are whole seconds, distance is integer hundredths of a mile.

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL            -- JSON
);

CREATE TABLE people (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('family', 'friend')),
  position    INTEGER NOT NULL DEFAULT 0,
  role_label  TEXT NOT NULL DEFAULT '',
  habits      TEXT,               -- JSON array; NULL uses the board default
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE TABLE metrics (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  rule             TEXT NOT NULL,
  unit             TEXT NOT NULL CHECK (unit IN ('reps', 'seconds', 'hundredths_mile', 'checkin')),
  direction        TEXT NOT NULL CHECK (direction IN ('higher', 'lower')),
  aggregation      TEXT NOT NULL CHECK (aggregation IN ('best', 'month_sum', 'day_count')),
  library          INTEGER NOT NULL DEFAULT 1,
  owner_person_id  TEXT REFERENCES people(id),
  sort             INTEGER NOT NULL DEFAULT 100,
  created_at       TEXT NOT NULL
);

CREATE TABLE assignments (
  id           TEXT PRIMARY KEY,
  person_id    TEXT NOT NULL REFERENCES people(id),
  metric_id    TEXT NOT NULL REFERENCES metrics(id),
  position     INTEGER NOT NULL DEFAULT 0,
  featured     INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL CHECK (status IN ('active', 'retired')),
  assigned_at  TEXT NOT NULL,
  retired_at   TEXT,
  UNIQUE (person_id, metric_id)
);

-- Every target is a dated version. The active target has ended_at IS NULL.
CREATE TABLE targets (
  id                   TEXT PRIMARY KEY,
  person_id            TEXT NOT NULL REFERENCES people(id),
  metric_id            TEXT NOT NULL REFERENCES metrics(id),
  value                INTEGER NOT NULL,
  effective_at         TEXT NOT NULL,
  ended_at             TEXT,
  completed_at         TEXT,
  completed_result_id  TEXT,
  created_at           TEXT NOT NULL
);
CREATE INDEX targets_person_metric ON targets (person_id, metric_id, effective_at);

CREATE TABLE results (
  id             TEXT PRIMARY KEY,
  submission_id  TEXT NOT NULL UNIQUE,
  person_id      TEXT NOT NULL REFERENCES people(id),
  metric_id      TEXT NOT NULL REFERENCES metrics(id),
  value          INTEGER NOT NULL,
  source         TEXT NOT NULL DEFAULT 'entry' CHECK (source IN ('entry', 'baseline')),
  performed_at   TEXT NOT NULL,
  saved_at       TEXT NOT NULL,
  updated_at     TEXT,
  deleted_at     TEXT
);
CREATE INDEX results_person_metric ON results (person_id, metric_id, performed_at);
CREATE INDEX results_performed ON results (performed_at);

CREATE TABLE habit_checks (
  person_id  TEXT NOT NULL REFERENCES people(id),
  day        TEXT NOT NULL,      -- local YYYY-MM-DD in the gym time zone
  habit      TEXT NOT NULL,
  PRIMARY KEY (person_id, day, habit)
);

CREATE TABLE workout_templates (
  id          TEXT PRIMARY KEY,
  person_id   TEXT NOT NULL REFERENCES people(id),
  name        TEXT NOT NULL,
  exercises   TEXT NOT NULL,     -- JSON [{exercise, sets, reps, load, unit}]
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE workout_sessions (
  id             TEXT PRIMARY KEY,
  submission_id  TEXT NOT NULL UNIQUE,
  person_id      TEXT NOT NULL REFERENCES people(id),
  template_id    TEXT,
  name           TEXT NOT NULL,
  sets           TEXT NOT NULL,  -- JSON [{exercise, set, reps, load, unit}] actually performed
  performed_at   TEXT NOT NULL,
  saved_at       TEXT NOT NULL,
  deleted_at     TEXT
);
CREATE INDEX workout_sessions_person ON workout_sessions (person_id, performed_at);

CREATE TABLE auth_sessions (
  token_hash  TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('admin', 'board')),
  locked      INTEGER NOT NULL DEFAULT 0,
  label       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  last_seen   TEXT NOT NULL
);

CREATE TABLE pair_codes (
  code_hash   TEXT PRIMARY KEY,
  expires_at  TEXT NOT NULL
);

CREATE TABLE auth_attempts (
  bucket  TEXT NOT NULL,
  at      INTEGER NOT NULL        -- epoch ms of a failed attempt
);
CREATE INDEX auth_attempts_bucket ON auth_attempts (bucket, at);

INSERT INTO meta (key, value) VALUES ('version', '1'), ('schema', '1');
