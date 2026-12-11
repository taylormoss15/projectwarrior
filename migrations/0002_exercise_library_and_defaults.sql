-- Built-in exercise library and default board settings (not sample data).

INSERT INTO metrics (id, name, rule, unit, direction, aggregation, library, sort, created_at) VALUES
 ('pushups',          'Pushups',          'One unbroken set',             'reps',            'higher', 'best',      1, 10, '2026-01-01T00:00:00.000Z'),
 ('pullups',          'Pullups',          'One unbroken set',             'reps',            'higher', 'best',      1, 20, '2026-01-01T00:00:00.000Z'),
 ('mile-time',        'Mile time',        'Fastest completed mile',       'seconds',         'lower',  'best',      1, 30, '2026-01-01T00:00:00.000Z'),
 ('miles-run',        'Miles run',        'Total this calendar month',    'hundredths_mile', 'higher', 'month_sum', 1, 40, '2026-01-01T00:00:00.000Z'),
 ('plank',            'Plank',            'One continuous hold',          'seconds',         'higher', 'best',      1, 50, '2026-01-01T00:00:00.000Z'),
 ('wall-sit',         'Wall sit',         'One continuous hold',          'seconds',         'higher', 'best',      1, 60, '2026-01-01T00:00:00.000Z'),
 ('dead-hang',        'Dead hang',        'One continuous hang',          'seconds',         'higher', 'best',      1, 70, '2026-01-01T00:00:00.000Z'),
 ('incline-pushups',  'Incline pushups',  'One unbroken set',             'reps',            'higher', 'best',      1, 80, '2026-01-01T00:00:00.000Z'),
 ('assisted-pullups', 'Assisted pullups', 'One unbroken set',             'reps',            'higher', 'best',      1, 90, '2026-01-01T00:00:00.000Z'),
 ('confidence',       'Confidence challenge', 'Practice a skill I chose on five different days', 'checkin', 'higher', 'day_count', 1, 100, '2026-01-01T00:00:00.000Z');

INSERT INTO settings (key, value) VALUES
 ('board', '{"name":"Warrior Kid Way","family":"The Moss Family","timezone":"America/Denver","theme":"light","view":"overview","accent":"#caff45","sleepMinutes":0,"lockOnSleep":true,"sampleData":false}'),
 ('ourWay', '[{"title":"Train hard","text":"Strong bodies build strong minds."},{"title":"Study","text":"Learn one new thing every day."},{"title":"Fuel right","text":"Eat to perform, not to please."},{"title":"Own it","text":"No excuses. No blame. Fix it."},{"title":"Love","text":"Even when it’s hard."},{"title":"Serve","text":"Give more than you take."}]'),
 ('habits', '["Train","Study","Fuel","Own it"]'),
 ('mission', '{"title":"Push-ups this week","metricId":"pushups","period":"week","target":1000,"tagline":"Growing stronger together."}'),
 ('adventures', '[]'),
 ('apps', '[{"key":"lifting","label":"Lifting Log","url":"","mode":"tab"},{"key":"tv","label":"TV","url":"","mode":"tab"},{"key":"videos","label":"Videos","url":"","mode":"tab"}]');
