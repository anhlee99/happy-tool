/**
 * Schema migrations, applied in order. Never edit an entry that has shipped:
 * append a new one. The array index + 1 is the schema version.
 */
export const MIGRATIONS: string[] = [
  `
  -- A channel owns the style kit that keeps its videos consistent.
  CREATE TABLE channels(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    platform TEXT NOT NULL DEFAULT 'youtube',
    kit TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- A blueprint: how a reference video works, reusable across projects.
  CREATE TABLE blueprints(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source_url TEXT NOT NULL DEFAULT '',
    source_title TEXT NOT NULL DEFAULT '',
    transcript TEXT NOT NULL DEFAULT '',
    metrics TEXT,
    data TEXT NOT NULL,
    findings TEXT NOT NULL DEFAULT '[]',
    author TEXT NOT NULL DEFAULT 'stage',
    run_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE projects(
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id),
    title TEXT NOT NULL,
    slug TEXT NOT NULL,
    idea TEXT NOT NULL DEFAULT '',
    target_seconds INTEGER NOT NULL DEFAULT 60,
    direction TEXT NOT NULL DEFAULT '',
    blueprint_id TEXT REFERENCES blueprints(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(channel_id, slug)
  );

  -- Versioned, immutable outputs of each stage. Editing creates a new version.
  CREATE TABLE artifacts(
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    version INTEGER NOT NULL,
    data TEXT NOT NULL,
    findings TEXT NOT NULL DEFAULT '[]',
    -- 'stage' when produced by a pipeline run, 'user' when edited by hand
    author TEXT NOT NULL,
    run_id TEXT,
    -- ids of the artifacts this one was built from, as a JSON object {kind: id}
    based_on TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    UNIQUE(project_id, kind, version)
  );

  -- Every exact prompt text that was ever used, keyed by content hash.
  CREATE TABLE prompt_versions(
    hash TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX prompt_versions_skill ON prompt_versions(skill_id, created_at);

  -- One run = one skill applied to one set of inputs, including repair attempts.
  -- This is the record prompt iteration is built on.
  CREATE TABLE runs(
    id TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL,
    prompt_hash TEXT NOT NULL REFERENCES prompt_versions(hash),
    project_id TEXT,
    provider TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    variables TEXT NOT NULL,
    output TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    error TEXT,
    findings TEXT NOT NULL DEFAULT '[]',
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    rating INTEGER,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX runs_skill ON runs(skill_id, created_at);

  -- Raw model exchanges of a run, for inspection.
  CREATE TABLE llm_calls(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    attempt INTEGER NOT NULL,
    messages TEXT NOT NULL,
    response TEXT,
    error TEXT,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX llm_calls_run ON llm_calls(run_id, id);

  -- Background work. Survives restarts: unfinished jobs are marked failed and can be retried.
  CREATE TABLE jobs(
    id TEXT PRIMARY KEY,
    stage TEXT NOT NULL,
    project_id TEXT,
    params TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,
    progress REAL NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    result TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
  CREATE INDEX jobs_project ON jobs(project_id, created_at);
  `,
  `
  -- The process running a job. The server and the CLI can share one database,
  -- so "unfinished" alone does not mean "abandoned": the owner must also be gone.
  ALTER TABLE jobs ADD COLUMN pid INTEGER;
  `,
  `
  ALTER TABLE blueprints ADD COLUMN has_frames INTEGER NOT NULL DEFAULT 0;
  UPDATE blueprints SET has_frames = 1 WHERE run_id IN
    (SELECT id FROM runs WHERE COALESCE(json_extract(variables, '$.frames'), '') <> '');
  `,
  `ALTER TABLE runs ADD COLUMN snapshot TEXT;`,
];
