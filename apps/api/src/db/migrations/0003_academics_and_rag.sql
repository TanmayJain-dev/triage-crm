-- Triage Sprint 4: Academics folder mapping, portal caches, and hybrid RAG Drive index

CREATE TABLE IF NOT EXISTS drive_index (
  file_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  folder_path TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  modified_time TEXT,
  summary TEXT NOT NULL DEFAULT '',
  ocr_text TEXT NOT NULL DEFAULT '',
  topics TEXT[] NOT NULL DEFAULT '{}'::text[],
  course_code TEXT,
  doc_type TEXT NOT NULL DEFAULT 'file',
  search_tsv TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(course_code, '') || ' ' || coalesce(folder_path, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(summary, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(ocr_text, '')), 'C')
  ) STORED,
  indexed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_drive_index_tsv ON drive_index USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_drive_index_folder ON drive_index (folder_path);

CREATE TABLE IF NOT EXISTS academic_cache (
  key TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
