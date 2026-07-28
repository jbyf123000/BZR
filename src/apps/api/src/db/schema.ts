export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  grade TEXT,
  school_year TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  name TEXT NOT NULL,
  gender TEXT,
  student_no TEXT,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (class_id) REFERENCES classes(id)
);

CREATE INDEX IF NOT EXISTS idx_students_class_name ON students(class_id, name);

CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  details TEXT,
  involved_people_json TEXT NOT NULL DEFAULT '[]',
  teacher_action TEXT,
  follow_up TEXT,
  source TEXT NOT NULL,
  raw_transcript TEXT,
  normalized_text TEXT,
  ai_structured_json TEXT,
  confirmed_by_teacher INTEGER NOT NULL DEFAULT 0,
  voice_session_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS record_students (
  record_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'primary',
  PRIMARY KEY (record_id, student_id),
  FOREIGN KEY (record_id) REFERENCES records(id),
  FOREIGN KEY (student_id) REFERENCES students(id)
);

CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  student_id TEXT,
  record_id TEXT,
  due_at TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (record_id) REFERENCES records(id)
);

CREATE TABLE IF NOT EXISTS voice_sessions (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_ms INTEGER,
  audio_path TEXT,
  partial_transcript TEXT,
  final_transcript TEXT,
  error_code TEXT,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS ai_logs (
  id TEXT PRIMARY KEY,
  task_type TEXT NOT NULL,
  input_summary TEXT,
  context_record_ids_json TEXT NOT NULL DEFAULT '[]',
  model_name TEXT,
  output TEXT,
  created_at TEXT NOT NULL
);
`;
