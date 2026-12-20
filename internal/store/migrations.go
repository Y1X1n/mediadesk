package store

// Migration SQL mirrors the project's existing SQLite schema (v1-v5).
// Kept byte-compatible so the Go binary opens existing workspace databases directly.
type migration struct {
	version int
	sql     string
}

var migrations = []migration{
	{
		version: 1,
		sql:     "CREATE TABLE IF NOT EXISTS settings (\n  key TEXT PRIMARY KEY,\n  value_json TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS accounts (\n  id TEXT PRIMARY KEY,\n  slug TEXT NOT NULL UNIQUE,\n  name TEXT NOT NULL,\n  mode TEXT NOT NULL DEFAULT 'general',\n  role_desc TEXT NOT NULL DEFAULT '',\n  audience TEXT NOT NULL DEFAULT '',\n  tone_style TEXT NOT NULL DEFAULT '',\n  catchphrases_json TEXT NOT NULL DEFAULT '[]',\n  taboo_words_json TEXT NOT NULL DEFAULT '[]',\n  learned_notes TEXT NOT NULL DEFAULT '',\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS projects (\n  id TEXT PRIMARY KEY,\n  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,\n  title TEXT NOT NULL,\n  stage TEXT NOT NULL DEFAULT 'idea',\n  goal TEXT NOT NULL DEFAULT '',\n  folder_rel_path TEXT NOT NULL UNIQUE,\n  source_ref_id TEXT,\n  source_angle_id TEXT,\n  tags_json TEXT NOT NULL DEFAULT '[]',\n  script_updated_at TEXT,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS script_versions (\n  id TEXT PRIMARY KEY,\n  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,\n  origin TEXT NOT NULL,\n  label TEXT NOT NULL,\n  rel_path TEXT NOT NULL,\n  char_count INTEGER NOT NULL DEFAULT 0,\n  created_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS references_items (\n  id TEXT PRIMARY KEY,\n  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,\n  source TEXT NOT NULL,\n  source_item_id TEXT,\n  url TEXT,\n  title TEXT NOT NULL,\n  author TEXT NOT NULL DEFAULT '',\n  published_at TEXT,\n  observed_at TEXT NOT NULL,\n  views INTEGER,\n  likes INTEGER,\n  comments INTEGER,\n  shares INTEGER,\n  fans INTEGER,\n  content_text TEXT NOT NULL DEFAULT '',\n  is_starred INTEGER NOT NULL DEFAULT 0,\n  deconstruct_json TEXT,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\nCREATE UNIQUE INDEX IF NOT EXISTS idx_ref_dedup\n  ON references_items(source, source_item_id) WHERE source_item_id IS NOT NULL;\n\nCREATE TABLE IF NOT EXISTS angles (\n  id TEXT PRIMARY KEY,\n  reference_id TEXT REFERENCES references_items(id) ON DELETE SET NULL,\n  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,\n  statement TEXT NOT NULL,\n  audience TEXT NOT NULL DEFAULT '',\n  locator_text TEXT NOT NULL DEFAULT '',\n  limitations TEXT NOT NULL DEFAULT '',\n  notes TEXT NOT NULL DEFAULT '',\n  created_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS media_assets (\n  id TEXT PRIMARY KEY,\n  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,\n  kind TEXT NOT NULL,\n  filename TEXT NOT NULL,\n  rel_path TEXT NOT NULL,\n  duration_ms INTEGER,\n  width INTEGER,\n  height INTEGER,\n  asr_json TEXT,\n  meta_json TEXT NOT NULL DEFAULT '{}',\n  created_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS copilot_sessions (\n  id TEXT PRIMARY KEY,\n  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,\n  title TEXT NOT NULL,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS copilot_messages (\n  id TEXT PRIMARY KEY,\n  session_id TEXT NOT NULL REFERENCES copilot_sessions(id) ON DELETE CASCADE,\n  role TEXT NOT NULL,\n  content_text TEXT NOT NULL,\n  tool_calls_json TEXT,\n  usage_json TEXT,\n  created_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS publish_records (\n  id TEXT PRIMARY KEY,\n  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,\n  platform TEXT NOT NULL,\n  status TEXT NOT NULL DEFAULT 'exported',\n  export_rel_path TEXT,\n  external_id TEXT,\n  published_url TEXT,\n  published_at TEXT,\n  metrics_json TEXT NOT NULL DEFAULT '{}',\n  review_notes TEXT NOT NULL DEFAULT '',\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);",
	},
	{
		version: 2,
		sql:     "ALTER TABLE references_items ADD COLUMN platform TEXT NOT NULL DEFAULT 'web';\nALTER TABLE references_items ADD COLUMN category TEXT NOT NULL DEFAULT '\u5f85\u5206\u7c7b';\nALTER TABLE references_items ADD COLUMN cover_url TEXT;\nALTER TABLE references_items ADD COLUMN duration_sec INTEGER;\nALTER TABLE references_items ADD COLUMN collects INTEGER;\nALTER TABLE references_items ADD COLUMN status TEXT NOT NULL DEFAULT 'active';\nALTER TABLE references_items ADD COLUMN comment_analysis_json TEXT;\nALTER TABLE references_items ADD COLUMN deep_breakdown_json TEXT;\n\nALTER TABLE projects ADD COLUMN platform TEXT NOT NULL DEFAULT 'douyin';\nALTER TABLE projects ADD COLUMN origin_mode TEXT NOT NULL DEFAULT 'manual';\nALTER TABLE projects ADD COLUMN copy_step TEXT NOT NULL DEFAULT 'input';\nALTER TABLE projects ADD COLUMN compliance_json TEXT;\nALTER TABLE projects ADD COLUMN viral_score_json TEXT;\n\nCREATE TABLE IF NOT EXISTS news_feeds (\n  id TEXT PRIMARY KEY,\n  name TEXT NOT NULL,\n  url TEXT NOT NULL UNIQUE,\n  category TEXT NOT NULL DEFAULT 'AI\u8d44\u8baf',\n  enabled INTEGER NOT NULL DEFAULT 1,\n  last_fetched_at TEXT,\n  last_error TEXT,\n  created_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS news_items (\n  id TEXT PRIMARY KEY,\n  feed_id TEXT REFERENCES news_feeds(id) ON DELETE SET NULL,\n  title TEXT NOT NULL,\n  url TEXT NOT NULL UNIQUE,\n  source_name TEXT NOT NULL,\n  summary TEXT NOT NULL DEFAULT '',\n  category TEXT NOT NULL DEFAULT '\u7cbe\u9009\u8d44\u8baf',\n  published_at TEXT NOT NULL,\n  fetched_at TEXT NOT NULL,\n  is_bookmarked INTEGER NOT NULL DEFAULT 0\n);\n\nCREATE TABLE IF NOT EXISTS tracked_creators (\n  id TEXT PRIMARY KEY,\n  platform TEXT NOT NULL,\n  uid TEXT,\n  name TEXT NOT NULL,\n  profile_url TEXT,\n  avatar_url TEXT,\n  ip_location TEXT,\n  bio TEXT NOT NULL DEFAULT '',\n  tags_json TEXT NOT NULL DEFAULT '[]',\n  followers INTEGER,\n  total_likes INTEGER,\n  total_works INTEGER,\n  deep_report_json TEXT,\n  last_synced_at TEXT,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS creator_works (\n  id TEXT PRIMARY KEY,\n  creator_id TEXT NOT NULL REFERENCES tracked_creators(id) ON DELETE CASCADE,\n  platform_item_id TEXT,\n  title TEXT NOT NULL,\n  url TEXT,\n  cover_url TEXT,\n  published_at TEXT,\n  duration_sec INTEGER,\n  views INTEGER,\n  likes INTEGER,\n  collects INTEGER,\n  shares INTEGER,\n  comments INTEGER,\n  transcript TEXT,\n  breakdown_json TEXT,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\nCREATE UNIQUE INDEX IF NOT EXISTS idx_creator_work_dedup\n  ON creator_works(creator_id, platform_item_id) WHERE platform_item_id IS NOT NULL;\n\nCREATE TABLE IF NOT EXISTS topic_collections (\n  id TEXT PRIMARY KEY,\n  name TEXT NOT NULL UNIQUE,\n  description TEXT NOT NULL DEFAULT '',\n  sort_order INTEGER NOT NULL DEFAULT 0,\n  created_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS topic_collection_items (\n  collection_id TEXT NOT NULL REFERENCES topic_collections(id) ON DELETE CASCADE,\n  reference_id TEXT NOT NULL REFERENCES references_items(id) ON DELETE CASCADE,\n  added_at TEXT NOT NULL,\n  PRIMARY KEY (collection_id, reference_id)\n);\n\nCREATE TABLE IF NOT EXISTS card_decks (\n  id TEXT PRIMARY KEY,\n  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,\n  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,\n  title TEXT NOT NULL,\n  deck_type TEXT NOT NULL DEFAULT 'cards',\n  theme_id TEXT NOT NULL DEFAULT 'editorial_paper',\n  publish_status TEXT NOT NULL DEFAULT 'unpublished',\n  cards_json TEXT NOT NULL DEFAULT '[]',\n  export_dir_rel_path TEXT,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS channel_accounts (\n  id TEXT PRIMARY KEY,\n  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,\n  platform TEXT NOT NULL,\n  handle_name TEXT NOT NULL,\n  platform_uid TEXT,\n  profile_url TEXT,\n  followers INTEGER,\n  total_reads INTEGER,\n  total_plays INTEGER,\n  diagnosis_json TEXT,\n  last_synced_at TEXT,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS channel_daily_snapshots (\n  id TEXT PRIMARY KEY,\n  channel_account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,\n  stat_date TEXT NOT NULL,\n  followers INTEGER,\n  new_followers INTEGER,\n  reads INTEGER,\n  plays INTEGER,\n  created_at TEXT NOT NULL,\n  UNIQUE(channel_account_id, stat_date)\n);",
	},
	{
		version: 3,
		sql:     "-- Migration v3: \u6e20\u9053\u9274\u6743\u6a21\u5f0f\u3001\u5934\u50cf\u3001OAuth \u8fc7\u671f\u65f6\u95f4\u4e0e\u516c\u5f00\u83b7\u8d5e\u6570\nALTER TABLE channel_accounts ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'manual';\nALTER TABLE channel_accounts ADD COLUMN avatar_url TEXT;\nALTER TABLE channel_accounts ADD COLUMN oauth_expires_at TEXT;\nALTER TABLE channel_accounts ADD COLUMN total_likes INTEGER;",
	},
	{
		version: 4,
		sql:     "-- Migration v4: \u81ea\u6709\u6e20\u9053\u9010\u4f5c\u54c1\u91c7\u96c6\u843d\u76d8\uff08\u9010\u4f5c\u54c1\u843d\u76d8\u4e0e\u6bcf\u65e5\u6c47\u603b\uff09\nCREATE TABLE IF NOT EXISTS channel_works (\n  id TEXT PRIMARY KEY,\n  channel_account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,\n  platform_item_id TEXT,\n  title TEXT NOT NULL,\n  url TEXT,\n  published_at TEXT,\n  views INTEGER,\n  likes INTEGER,\n  collects INTEGER,\n  shares INTEGER,\n  comments INTEGER,\n  extra_json TEXT NOT NULL DEFAULT '{}',\n  collected_at TEXT NOT NULL,\n  active INTEGER NOT NULL DEFAULT 1,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\nCREATE UNIQUE INDEX IF NOT EXISTS idx_channel_work_dedup\n  ON channel_works(channel_account_id, platform_item_id) WHERE platform_item_id IS NOT NULL;\nCREATE TABLE IF NOT EXISTS channel_collection_state (\n  channel_account_id TEXT PRIMARY KEY REFERENCES channel_accounts(id) ON DELETE CASCADE,\n  synced_at TEXT,\n  count INTEGER NOT NULL DEFAULT 0,\n  error TEXT NOT NULL DEFAULT '',\n  followers INTEGER\n);",
	},
	{
		version: 5,
		sql:     "-- Migration v5: \u7c89\u4e1d\u65e5\u8868\u4e0e\u9010\u4f5c\u54c1\u6307\u6807\u5feb\u7167\nCREATE TABLE IF NOT EXISTS followers_daily (\n  channel_account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,\n  day TEXT NOT NULL,\n  total INTEGER NOT NULL,\n  gain INTEGER,\n  loss INTEGER,\n  source TEXT NOT NULL DEFAULT 'live',\n  collected_at TEXT NOT NULL,\n  PRIMARY KEY (day, channel_account_id)\n);\nCREATE TABLE IF NOT EXISTS work_metric_snapshots (\n  channel_account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,\n  platform_item_id TEXT NOT NULL,\n  stat_date TEXT NOT NULL,\n  views INTEGER,\n  likes INTEGER,\n  collects INTEGER,\n  shares INTEGER,\n  comments INTEGER,\n  extra_json TEXT NOT NULL DEFAULT '{}',\n  collected_at TEXT NOT NULL,\n  PRIMARY KEY (channel_account_id, platform_item_id, stat_date)\n);",
	},
	{
		version: 6,
		sql:     "-- Migration v6: 文案框架库（上游 v6.1 copy_frameworks 同构 additive 表）+ projects 框架挂接列\nCREATE TABLE IF NOT EXISTS copy_frameworks (\n  id TEXT PRIMARY KEY,\n  name TEXT NOT NULL,\n  category TEXT NOT NULL,\n  summary TEXT NOT NULL DEFAULT '',\n  platform_fit_json TEXT NOT NULL DEFAULT '[]',\n  target_duration_sec INTEGER NOT NULL DEFAULT 60,\n  slots_json TEXT NOT NULL,\n  required_facts_json TEXT NOT NULL DEFAULT '[]',\n  constraints_json TEXT NOT NULL DEFAULT '[]',\n  is_builtin INTEGER NOT NULL DEFAULT 0,\n  source_ref_id TEXT REFERENCES references_items(id) ON DELETE SET NULL,\n  usage_count INTEGER NOT NULL DEFAULT 0,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\nALTER TABLE projects ADD COLUMN framework_id TEXT REFERENCES copy_frameworks(id) ON DELETE SET NULL;\nALTER TABLE projects ADD COLUMN fact_inputs_json TEXT NOT NULL DEFAULT '{}';",
	},
	{
		version: 7,
		sql:     "-- Migration v7: 对标横向对比与单集复盘（上游 v6.1 benchmark_comparisons / episode_reviews 同构 additive 表）\nCREATE TABLE IF NOT EXISTS benchmark_comparisons (\n  id TEXT PRIMARY KEY,\n  title TEXT NOT NULL,\n  creator_ids_json TEXT NOT NULL,\n  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,\n  metrics_matrix_json TEXT NOT NULL,\n  ai_report_json TEXT NOT NULL,\n  created_at TEXT NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS episode_reviews (\n  id TEXT PRIMARY KEY,\n  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,\n  milestone_day INTEGER NOT NULL,\n  summary_json TEXT NOT NULL,\n  ai_insight_json TEXT,\n  notified_feishu INTEGER NOT NULL DEFAULT 0,\n  created_at TEXT NOT NULL\n);",
	},
	{
		version: 8,
		sql:     "-- Migration v8: 列表查询索引（过滤下推后按 status/platform/source + 时间排序走索引）\nCREATE INDEX IF NOT EXISTS idx_ref_status_created ON references_items(status, created_at DESC);\nCREATE INDEX IF NOT EXISTS idx_ref_platform_status ON references_items(platform, status);\nCREATE INDEX IF NOT EXISTS idx_ref_source_status ON references_items(source, status);\nCREATE INDEX IF NOT EXISTS idx_ref_published ON references_items(published_at DESC);\nCREATE INDEX IF NOT EXISTS idx_news_feed_published ON news_items(feed_id, published_at DESC);\nCREATE INDEX IF NOT EXISTS idx_creator_works_creator_published ON creator_works(creator_id, published_at DESC);\nCREATE INDEX IF NOT EXISTS idx_channel_works_channel_published ON channel_works(channel_account_id, published_at DESC);\nCREATE INDEX IF NOT EXISTS idx_topic_items_ref ON topic_collection_items(reference_id);",
	},
	{
		version: 9,
		sql:     "-- Migration v9: references 全文检索（FTS5 trigram 外部内容表 + 同步触发器）\nCREATE VIRTUAL TABLE IF NOT EXISTS references_fts USING fts5(title, author, content_text, content='references_items', content_rowid='rowid', tokenize='trigram');\nCREATE TRIGGER IF NOT EXISTS trg_ref_fts_ai AFTER INSERT ON references_items BEGIN INSERT INTO references_fts(rowid, title, author, content_text) VALUES (new.rowid, new.title, new.author, new.content_text); END;\nCREATE TRIGGER IF NOT EXISTS trg_ref_fts_ad AFTER DELETE ON references_items BEGIN INSERT INTO references_fts(references_fts, rowid, title, author, content_text) VALUES ('delete', old.rowid, old.title, old.author, old.content_text); END;\nCREATE TRIGGER IF NOT EXISTS trg_ref_fts_au AFTER UPDATE OF title, author, content_text ON references_items BEGIN INSERT INTO references_fts(references_fts, rowid, title, author, content_text) VALUES ('delete', old.rowid, old.title, old.author, old.content_text); INSERT INTO references_fts(rowid, title, author, content_text) VALUES (new.rowid, new.title, new.author, new.content_text); END;\nINSERT INTO references_fts(references_fts) VALUES('rebuild');",
	},
	{
		version: 10,
		sql:     "-- Migration v10: provider usage ledger (per-completion token counts)\nCREATE TABLE IF NOT EXISTS provider_usage (\n  id TEXT PRIMARY KEY,\n  provider_id TEXT NOT NULL,\n  model_id TEXT NOT NULL,\n  input_tokens INTEGER NOT NULL DEFAULT 0,\n  output_tokens INTEGER NOT NULL DEFAULT 0,\n  created_at TEXT NOT NULL\n);\nCREATE INDEX IF NOT EXISTS idx_provider_usage_created ON provider_usage(created_at);\nCREATE INDEX IF NOT EXISTS idx_provider_usage_provider ON provider_usage(provider_id, model_id);",
	},
	{
		version: 11,
		sql:     "-- Migration v11: hotspot trend tracking (first/last seen + appearances)\nALTER TABLE news_items ADD COLUMN first_seen_at TEXT;\nALTER TABLE news_items ADD COLUMN last_seen_at TEXT;\nALTER TABLE news_items ADD COLUMN appear_count INTEGER NOT NULL DEFAULT 1;\nUPDATE news_items SET first_seen_at = COALESCE(NULLIF(published_at,''), fetched_at), last_seen_at = COALESCE(NULLIF(published_at,''), fetched_at) WHERE first_seen_at IS NULL;",
	},
	{
		version: 12,
		sql:     "-- Migration v12: episode review root-cause loop (suggested cause, next action, closure)\nALTER TABLE episode_reviews ADD COLUMN root_cause TEXT NOT NULL DEFAULT '';\nALTER TABLE episode_reviews ADD COLUMN next_action TEXT NOT NULL DEFAULT '';\nALTER TABLE episode_reviews ADD COLUMN closed_at TEXT;",
	},
	{
		version: 13,
		sql:     "-- Migration v13: project edit timelines (transcript-driven cut list, subtitle style, render settings)\nCREATE TABLE IF NOT EXISTS edit_timelines (\n  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,\n  timeline_json TEXT NOT NULL,\n  revision INTEGER NOT NULL DEFAULT 1,\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL\n);\nCREATE INDEX IF NOT EXISTS idx_edit_timelines_updated ON edit_timelines(updated_at DESC);",
	},
	{
		version: 14,
		sql: `
CREATE TABLE IF NOT EXISTS director_workspaces (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  state_json TEXT NOT NULL CHECK (json_valid(state_json)),
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO director_workspaces(project_id,state_json,updated_at)
SELECT p.id,s.value_json,s.updated_at FROM projects p JOIN settings s
  ON s.key='director.outline.board.' || p.id WHERE json_valid(s.value_json);
CREATE TABLE IF NOT EXISTS director_evidence (
  project_id TEXT NOT NULL REFERENCES director_workspaces(project_id) ON DELETE CASCADE,
  proposal_revision TEXT NOT NULL,
  evidence_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('signal','pattern','fact')),
  excerpt_hash TEXT NOT NULL,
  start_ms INTEGER,
  end_ms INTEGER,
  paragraph INTEGER NOT NULL DEFAULT 0 CHECK (paragraph >= 0),
  CHECK ((start_ms IS NULL AND end_ms IS NULL) OR
         (start_ms IS NOT NULL AND end_ms IS NOT NULL AND start_ms >= 0 AND end_ms > start_ms AND paragraph = 0)),
  PRIMARY KEY(project_id, proposal_revision, evidence_id)
);`,
	},
	{
		version: 15,
		sql:     `CREATE INDEX IF NOT EXISTS idx_ref_created ON references_items(created_at DESC);`,
	},
	{version: 16, sql: `
CREATE TABLE IF NOT EXISTS feed_validators (
 feed_id TEXT PRIMARY KEY REFERENCES news_feeds(id) ON DELETE CASCADE,
 etag TEXT NOT NULL, modified TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS feed_samples (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 feed_id TEXT NOT NULL REFERENCES news_feeds(id) ON DELETE CASCADE,
 sampled_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS feed_samples_latest ON feed_samples(feed_id,seq DESC);
CREATE TABLE IF NOT EXISTS feed_positions (
 sample INTEGER NOT NULL REFERENCES feed_samples(seq) ON DELETE CASCADE,
 item TEXT NOT NULL REFERENCES news_items(id) ON DELETE CASCADE,
 position INTEGER NOT NULL CHECK(position>0),
 title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(sample,item)
);
CREATE INDEX IF NOT EXISTS feed_position_item ON feed_positions(item,sample);
CREATE TRIGGER IF NOT EXISTS clear_feed_history AFTER UPDATE OF url ON news_feeds WHEN NEW.url<>OLD.url BEGIN
 DELETE FROM feed_validators WHERE feed_id=NEW.id;
 DELETE FROM feed_samples WHERE feed_id=NEW.id;
 UPDATE news_feeds SET last_fetched_at=NULL,last_error=NULL WHERE id=NEW.id;
END;`},
	{version: 17, sql: `
CREATE TABLE IF NOT EXISTS playbook_products (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  market TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'tiktok',
  audience_note TEXT NOT NULL DEFAULT '',
  allowed_formats_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(allowed_formats_json)),
  blocked_formats_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(blocked_formats_json)),
  fact_revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_products_updated ON playbook_products(updated_at DESC);

CREATE TABLE IF NOT EXISTS playbook_facts (
  product_id TEXT NOT NULL REFERENCES playbook_products(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL,
  value_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unknown',
  source_note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (product_id, field_key)
);

CREATE TABLE IF NOT EXISTS playbook_fact_changes (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES playbook_products(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  field_key TEXT NOT NULL,
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  old_status TEXT NOT NULL DEFAULT '',
  new_status TEXT NOT NULL DEFAULT '',
  source_note TEXT NOT NULL DEFAULT '',
  impact_level INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_fact_changes_prod ON playbook_fact_changes(product_id, revision DESC);

CREATE TABLE IF NOT EXISTS playbook_ideas (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES playbook_products(id) ON DELETE CASCADE,
  code TEXT NOT NULL DEFAULT '',
  idea_json TEXT NOT NULL CHECK (json_valid(idea_json)),
  scores_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(scores_json)),
  fact_conflict INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'active',
  reviewed_fact_rev INTEGER NOT NULL DEFAULT 1,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_ideas_prod ON playbook_ideas(product_id, created_at DESC);`},
	{version: 18, sql: `
CREATE TABLE IF NOT EXISTS playbook_references (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES playbook_products(id) ON DELETE SET NULL,
  tier TEXT NOT NULL DEFAULT 'competitor',
  platform TEXT NOT NULL DEFAULT 'tiktok',
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  local_media_path TEXT NOT NULL DEFAULT '',
  cover_url TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT '',
  comments_text TEXT NOT NULL DEFAULT '',
  metrics_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metrics_json)),
  shell_status TEXT NOT NULL DEFAULT 'pending',
  shell_reason TEXT NOT NULL DEFAULT '',
  match_score INTEGER NOT NULL DEFAULT 0,
  breakdown_json TEXT NOT NULL DEFAULT '',
  linked_idea_id TEXT REFERENCES playbook_ideas(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_refs_tier ON playbook_references(tier, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_playbook_refs_prod ON playbook_references(product_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS playbook_scripts (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES playbook_products(id) ON DELETE CASCADE,
  idea_id TEXT REFERENCES playbook_ideas(id) ON DELETE SET NULL,
  reference_id TEXT REFERENCES playbook_references(id) ON DELETE SET NULL,
  parent_script_id TEXT REFERENCES playbook_scripts(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  code TEXT NOT NULL DEFAULT '',
  variant_type TEXT NOT NULL DEFAULT 'original',
  title TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'zh',
  target_pace REAL NOT NULL DEFAULT 240,
  script_json TEXT NOT NULL CHECK (json_valid(script_json)),
  status TEXT NOT NULL DEFAULT 'draft',
  fact_rev_at_write INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_scripts_prod ON playbook_scripts(product_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_playbook_scripts_parent ON playbook_scripts(parent_script_id);`},
	{version: 19, sql: `
CREATE TABLE IF NOT EXISTS playbook_reviews (
  id TEXT PRIMARY KEY,
  script_id TEXT NOT NULL REFERENCES playbook_scripts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES playbook_products(id) ON DELETE CASCADE,
  cut_version TEXT NOT NULL DEFAULT 'V1',
  video_path TEXT NOT NULL DEFAULT '',
  cut_notes TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL DEFAULT 'pending',
  report_json TEXT NOT NULL DEFAULT '',
  manual_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_reviews_script ON playbook_reviews(script_id, created_at DESC);

CREATE TABLE IF NOT EXISTS playbook_publications (
  id TEXT PRIMARY KEY,
  script_id TEXT NOT NULL REFERENCES playbook_scripts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES playbook_products(id) ON DELETE CASCADE,
  platform TEXT NOT NULL DEFAULT 'tiktok',
  channel_account_id TEXT REFERENCES channel_accounts(id) ON DELETE SET NULL,
  platform_item_id TEXT NOT NULL DEFAULT '',
  published_url TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL DEFAULT '',
  metrics_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metrics_json)),
  retro_json TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'published',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_pubs_prod ON playbook_publications(product_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_playbook_pubs_script ON playbook_publications(script_id);`},
	{version: 20, sql: `
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  product_id TEXT REFERENCES playbook_products(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  summary TEXT NOT NULL DEFAULT '',
  steps_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(steps_json)),
  result_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(result_json)),
  error_text TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_created ON agent_runs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_playbook_refs_url ON playbook_references(url) WHERE url != '';`},
	{version: 21, sql: `
ALTER TABLE playbook_products ADD COLUMN rules_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE playbook_references ADD COLUMN external_id TEXT NOT NULL DEFAULT '';
ALTER TABLE playbook_references ADD COLUMN deleted_at TEXT;

ALTER TABLE playbook_ideas ADD COLUMN deleted_at TEXT;

ALTER TABLE playbook_scripts ADD COLUMN save_state TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE playbook_scripts ADD COLUMN citations_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE playbook_scripts ADD COLUMN deleted_at TEXT;

CREATE INDEX IF NOT EXISTS idx_playbook_refs_ext ON playbook_references(product_id, platform, external_id) WHERE external_id != '';
CREATE INDEX IF NOT EXISTS idx_playbook_scripts_state ON playbook_scripts(product_id, save_state, deleted_at);

CREATE TABLE IF NOT EXISTS playbook_accounts (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES playbook_products(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  pool_group TEXT NOT NULL DEFAULT 'core_peer',
  handle TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL,
  profile_url TEXT NOT NULL DEFAULT '',
  follower_count INTEGER NOT NULL DEFAULT 0,
  grade TEXT NOT NULL DEFAULT 'pending',
  ct_json TEXT NOT NULL DEFAULT '{}',
  recent_works_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_accounts_prod ON playbook_accounts(product_id, deleted_at);

CREATE TABLE IF NOT EXISTS playbook_assets (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES playbook_products(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  sha256 TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  duration_sec REAL NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  source_ref_id TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  usage_count INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_assets_hash ON playbook_assets(sha256) WHERE sha256 != '';
CREATE INDEX IF NOT EXISTS idx_playbook_assets_prod ON playbook_assets(product_id, kind, deleted_at);

CREATE TABLE IF NOT EXISTS playbook_corpus (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES playbook_products(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  tags_json TEXT NOT NULL DEFAULT '[]',
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_id TEXT NOT NULL DEFAULT '',
  usage_count INTEGER NOT NULL DEFAULT 0,
  win_count INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playbook_corpus_cat ON playbook_corpus(product_id, category, deleted_at, win_count DESC, usage_count DESC);`},
	{version: 22, sql: `
ALTER TABLE tracked_creators ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE tracked_creators ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
DELETE FROM tracked_creators WHERE uid != '' AND rowid NOT IN (
  SELECT MIN(rowid) FROM tracked_creators WHERE uid != '' GROUP BY platform, uid);
CREATE UNIQUE INDEX IF NOT EXISTS idx_creators_platform_uid ON tracked_creators(platform, uid) WHERE uid != '';

ALTER TABLE creator_works ADD COLUMN source_id TEXT NOT NULL DEFAULT '';
ALTER TABLE creator_works ADD COLUMN collected_at TEXT;
ALTER TABLE creator_works ADD COLUMN field_provenance TEXT NOT NULL DEFAULT '{}';
ALTER TABLE creator_works ADD COLUMN missing_fields TEXT NOT NULL DEFAULT '[]';
DELETE FROM creator_works WHERE platform_item_id != '' AND rowid NOT IN (
  SELECT MIN(rowid) FROM creator_works WHERE platform_item_id != '' GROUP BY creator_id, platform_item_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_works_ext ON creator_works(creator_id, platform_item_id) WHERE platform_item_id != '';
CREATE INDEX IF NOT EXISTS idx_creator_works_pub ON creator_works(creator_id, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_creator_works_likes ON creator_works(likes DESC);

ALTER TABLE channel_works ADD COLUMN source_id TEXT NOT NULL DEFAULT '';
ALTER TABLE channel_works ADD COLUMN field_provenance TEXT NOT NULL DEFAULT '{}';
ALTER TABLE channel_works ADD COLUMN missing_fields TEXT NOT NULL DEFAULT '[]';
DELETE FROM channel_works WHERE platform_item_id != '' AND rowid NOT IN (
  SELECT MIN(rowid) FROM channel_works WHERE platform_item_id != '' GROUP BY channel_account_id, platform_item_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_works_ext ON channel_works(channel_account_id, platform_item_id) WHERE platform_item_id != '';
CREATE INDEX IF NOT EXISTS idx_channel_works_pub ON channel_works(channel_account_id, published_at DESC);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  provider TEXT NOT NULL,
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  auth_status TEXT NOT NULL DEFAULT 'none',
  health_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued',
  cursor TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_run_at TEXT,
  error_code TEXT NOT NULL DEFAULT '',
  error_text TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  total INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_idem ON jobs(idempotency_key) WHERE idempotency_key != '';
CREATE INDEX IF NOT EXISTS idx_jobs_state_next ON jobs(state, next_run_at);
CREATE TABLE IF NOT EXISTS job_items (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (job_id, work_id)
);
CREATE INDEX IF NOT EXISTS idx_job_items_job ON job_items(job_id, status);`},
	{version: 23, sql: `
CREATE TABLE IF NOT EXISTS editorial_tracks(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, revision INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)), updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS editorial_requests(
 id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL CHECK(json_valid(result)));
CREATE TABLE IF NOT EXISTS editorial_projects(
 project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 track_id TEXT NOT NULL REFERENCES editorial_tracks(id), topic_id TEXT NOT NULL,
 UNIQUE(track_id,topic_id));`},
	{version: 24, sql: `
CREATE TABLE IF NOT EXISTS work_comments (
  id TEXT PRIMARY KEY,
  creator_work_id TEXT REFERENCES creator_works(id) ON DELETE CASCADE,
  channel_work_id TEXT REFERENCES channel_works(id) ON DELETE CASCADE,
  platform_item_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  parent_id TEXT,
  likes INTEGER CHECK(likes>=0),
  body TEXT NOT NULL CHECK(length(trim(body))>0),
  published_at TEXT,
  collected_at TEXT NOT NULL,
  CHECK((creator_work_id IS NULL) <> (channel_work_id IS NULL)),
  UNIQUE(creator_work_id,platform_item_id,comment_id),
  UNIQUE(channel_work_id,platform_item_id,comment_id)
);`},
}
