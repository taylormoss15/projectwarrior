-- Adds the "pounds" unit (stored as tenths of a pound) and three lifts to the library.
--
-- The original metrics table limited `unit` with a CHECK list, which SQLite cannot change
-- in place, and D1 rewrites child foreign keys when a table is renamed. So metrics and the
-- three tables that reference it (assignments, targets, results) are rebuilt together,
-- copying every row. The unit list moves out of the schema (the app validates units), so
-- future units need no rebuild. D1 runs the whole migration as one transaction.
PRAGMA defer_foreign_keys = true;

CREATE TABLE metrics_new (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  rule             TEXT NOT NULL,
  unit             TEXT NOT NULL,
  direction        TEXT NOT NULL CHECK (direction IN ('higher', 'lower')),
  aggregation      TEXT NOT NULL CHECK (aggregation IN ('best', 'month_sum', 'day_count')),
  library          INTEGER NOT NULL DEFAULT 1,
  owner_person_id  TEXT REFERENCES people(id),
  sort             INTEGER NOT NULL DEFAULT 100,
  created_at       TEXT NOT NULL
);
INSERT INTO metrics_new (id, name, rule, unit, direction, aggregation, library, owner_person_id, sort, created_at)
  SELECT id, name, rule, unit, direction, aggregation, library, owner_person_id, sort, created_at FROM metrics;

CREATE TABLE assignments_new (
  id           TEXT PRIMARY KEY,
  person_id    TEXT NOT NULL REFERENCES people(id),
  metric_id    TEXT NOT NULL REFERENCES metrics_new(id),
  position     INTEGER NOT NULL DEFAULT 0,
  featured     INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL CHECK (status IN ('active', 'retired')),
  assigned_at  TEXT NOT NULL,
  retired_at   TEXT,
  UNIQUE (person_id, metric_id)
);
INSERT INTO assignments_new (id, person_id, metric_id, position, featured, status, assigned_at, retired_at)
  SELECT id, person_id, metric_id, position, featured, status, assigned_at, retired_at FROM assignments;

CREATE TABLE targets_new (
  id                   TEXT PRIMARY KEY,
  person_id            TEXT NOT NULL REFERENCES people(id),
  metric_id            TEXT NOT NULL REFERENCES metrics_new(id),
  value                INTEGER NOT NULL,
  effective_at         TEXT NOT NULL,
  ended_at             TEXT,
  completed_at         TEXT,
  completed_result_id  TEXT,
  created_at           TEXT NOT NULL
);
INSERT INTO targets_new (id, person_id, metric_id, value, effective_at, ended_at, completed_at, completed_result_id, created_at)
  SELECT id, person_id, metric_id, value, effective_at, ended_at, completed_at, completed_result_id, created_at FROM targets;

CREATE TABLE results_new (
  id             TEXT PRIMARY KEY,
  submission_id  TEXT NOT NULL UNIQUE,
  person_id      TEXT NOT NULL REFERENCES people(id),
  metric_id      TEXT NOT NULL REFERENCES metrics_new(id),
  value          INTEGER NOT NULL,
  source         TEXT NOT NULL DEFAULT 'entry' CHECK (source IN ('entry', 'baseline')),
  performed_at   TEXT NOT NULL,
  saved_at       TEXT NOT NULL,
  updated_at     TEXT,
  deleted_at     TEXT
);
INSERT INTO results_new (id, submission_id, person_id, metric_id, value, source, performed_at, saved_at, updated_at, deleted_at)
  SELECT id, submission_id, person_id, metric_id, value, source, performed_at, saved_at, updated_at, deleted_at FROM results;

-- Children first, then the parent, so nothing ever references a dropped table.
DROP TABLE results;
DROP TABLE targets;
DROP TABLE assignments;
DROP TABLE metrics;

-- Renaming metrics_new also updates the *_new tables' references to "metrics".
ALTER TABLE metrics_new RENAME TO metrics;
ALTER TABLE assignments_new RENAME TO assignments;
ALTER TABLE targets_new RENAME TO targets;
ALTER TABLE results_new RENAME TO results;

CREATE INDEX targets_person_metric ON targets (person_id, metric_id, effective_at);
CREATE INDEX results_person_metric ON results (person_id, metric_id, performed_at);
CREATE INDEX results_performed ON results (performed_at);

INSERT OR IGNORE INTO metrics (id, name, rule, unit, direction, aggregation, library, sort, created_at) VALUES
 ('bench-press', 'Bench press', 'Heaviest weight for one full rep', 'pounds', 'higher', 'best', 1, 110, '2026-12-21T00:00:00.000Z'),
 ('back-squat',  'Back squat',  'Heaviest weight for one full rep', 'pounds', 'higher', 'best', 1, 120, '2026-12-21T00:00:00.000Z'),
 ('deadlift',    'Deadlift',    'Heaviest weight for one full rep', 'pounds', 'higher', 'best', 1, 130, '2026-12-21T00:00:00.000Z');

UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'version';
