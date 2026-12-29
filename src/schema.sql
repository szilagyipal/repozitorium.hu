CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  email_verified_at DATETIME NULL,
  display_name VARCHAR(255) NOT NULL DEFAULT '',
  mtmt_id VARCHAR(64) NOT NULL DEFAULT '',
  mtmt_url VARCHAR(512) NOT NULL DEFAULT '',
  orcid VARCHAR(32) NOT NULL DEFAULT '',
  affiliation VARCHAR(255) NOT NULL DEFAULT '',
  show_email_public TINYINT(1) NOT NULL DEFAULT 0,
  locale CHAR(2) NOT NULL DEFAULT 'hu',
  created_at DATETIME NOT NULL,
  deleted_at DATETIME NULL,
  UNIQUE KEY users_email_unique (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  csrf_token CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY sessions_token_unique (token_hash),
  KEY sessions_user_id (user_id),
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS email_tokens (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  purpose VARCHAR(32) NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY email_tokens_hash_unique (token_hash),
  KEY email_tokens_user_id (user_id),
  CONSTRAINT email_tokens_user_fk FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS papers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id VARCHAR(32) NOT NULL,
  submitter_id INT UNSIGNED NULL,
  title VARCHAR(512) NOT NULL,
  abstract TEXT NOT NULL,
  keywords VARCHAR(512) NOT NULL DEFAULT '',
  academic_field VARCHAR(128) NOT NULL DEFAULT '',
  paper_language VARCHAR(32) NOT NULL DEFAULT '',
  doi VARCHAR(255) NOT NULL DEFAULT '',
  publication_year VARCHAR(16) NOT NULL DEFAULT '',
  source_url VARCHAR(2048) NULL,
  source_citation TEXT NULL,
  authors_json JSON NOT NULL,
  references_text TEXT NOT NULL,
  status VARCHAR(64) NOT NULL,
  storage_folder VARCHAR(64) NOT NULL,
  storage_key VARCHAR(255) NOT NULL DEFAULT '',
  original_filename VARCHAR(255) NOT NULL DEFAULT '',
  mime_type VARCHAR(128) NOT NULL DEFAULT 'application/pdf',
  file_sha256 CHAR(64) NOT NULL DEFAULT '',
  is_example TINYINT(1) NOT NULL DEFAULT 0,
  published_at DATETIME NULL,
  withdrawn_at DATETIME NULL,
  deleted_at DATETIME NULL,
  openalex_declaration TINYINT(1) NOT NULL DEFAULT 0,
  openalex_declaration_at DATETIME NULL,
  openalex_declaration_version VARCHAR(64) NOT NULL DEFAULT '',
  openalex_declaration_text TEXT NULL,
  openalex_id VARCHAR(64) NOT NULL DEFAULT '',
  analysis_public TINYINT(1) NOT NULL DEFAULT 0,
  analysis_public_at DATETIME NULL,
  doi_declaration VARCHAR(16) NOT NULL DEFAULT '',
  zenodo_consent TINYINT(1) NOT NULL DEFAULT 0,
  zenodo_consent_at DATETIME NULL,
  zenodo_consent_version VARCHAR(64) NOT NULL DEFAULT '',
  zenodo_consent_text TEXT NULL,
  zenodo_deposition_id VARCHAR(64) NOT NULL DEFAULT '',
  zenodo_record_id VARCHAR(64) NOT NULL DEFAULT '',
  zenodo_doi VARCHAR(255) NOT NULL DEFAULT '',
  zenodo_status VARCHAR(32) NOT NULL DEFAULT '',
  zenodo_error TEXT NULL,
  zenodo_attempts INT UNSIGNED NOT NULL DEFAULT 0,
  zenodo_updated_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY papers_public_id_unique (public_id),
  KEY papers_submitter_id (submitter_id),
  KEY papers_status (status),
  CONSTRAINT papers_submitter_fk FOREIGN KEY (submitter_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS consent_records (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  paper_id INT UNSIGNED NULL,
  record_type VARCHAR(32) NOT NULL DEFAULT 'submission',
  user_name VARCHAR(255) NOT NULL DEFAULT '',
  user_email VARCHAR(255) NOT NULL DEFAULT '',
  privacy_notice_version VARCHAR(64) NOT NULL,
  privacy_notice_date VARCHAR(32) NOT NULL DEFAULT '',
  consent_version VARCHAR(64) NOT NULL,
  acknowledged_privacy TINYINT(1) NOT NULL,
  consent_ai_screening TINYINT(1) NOT NULL,
  consent_publication_after_confirm TINYINT(1) NOT NULL,
  consent_ai_training TINYINT(1) NOT NULL,
  consent_recheck TINYINT(1) NOT NULL DEFAULT 0,
  consent_deposit TINYINT(1) NOT NULL DEFAULT 0,
  doi_declaration VARCHAR(16) NOT NULL DEFAULT '',
  declared_doi VARCHAR(255) NOT NULL DEFAULT '',
  consent_zenodo TINYINT(1) NOT NULL DEFAULT 0,
  zenodo_declaration_version VARCHAR(64) NOT NULL DEFAULT '',
  zenodo_declaration_text TEXT NULL,
  consent_openalex TINYINT(1) NOT NULL DEFAULT 0,
  openalex_declaration_version VARCHAR(64) NOT NULL DEFAULT '',
  openalex_declaration_text TEXT NULL,
  coauthors_agreed TINYINT(1) NOT NULL,
  locale CHAR(2) NOT NULL,
  accepted_text MEDIUMTEXT NULL,
  archive_basename VARCHAR(255) NOT NULL DEFAULT '',
  archive_local_markdown VARCHAR(512) NOT NULL DEFAULT '',
  archive_local_json VARCHAR(512) NOT NULL DEFAULT '',
  archive_drive_markdown_id VARCHAR(128) NOT NULL DEFAULT '',
  archive_drive_json_id VARCHAR(128) NOT NULL DEFAULT '',
  paper_closed_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  KEY consent_user_id (user_id),
  KEY consent_paper_id (paper_id),
  CONSTRAINT consent_user_fk FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT consent_paper_fk FOREIGN KEY (paper_id) REFERENCES papers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS import_sessions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id VARCHAR(32) NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  source_url VARCHAR(1024) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  candidates_json JSON NOT NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY import_sessions_public_id_unique (public_id),
  KEY import_sessions_user_id (user_id),
  CONSTRAINT import_sessions_user_fk FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS screening_jobs (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paper_id INT UNSIGNED NOT NULL,
  status VARCHAR(64) NOT NULL,
  disagreement_threshold DECIMAL(4,2) NULL,
  score_combination VARCHAR(32) NOT NULL DEFAULT '',
  referred_to_owner TINYINT(1) NOT NULL DEFAULT 0,
  owner_note TEXT NULL,
  created_at DATETIME NOT NULL,
  completed_at DATETIME NULL,
  KEY screening_jobs_paper_id (paper_id),
  KEY screening_jobs_status (status),
  CONSTRAINT screening_jobs_paper_fk FOREIGN KEY (paper_id) REFERENCES papers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS screening_model_runs (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  job_id INT UNSIGNED NOT NULL,
  model_name VARCHAR(128) NOT NULL,
  model_channel VARCHAR(64) NOT NULL DEFAULT 'direct',
  citation_accuracy DECIMAL(4,2) NOT NULL,
  originality DECIMAL(4,2) NOT NULL,
  methodology DECIMAL(4,2) NOT NULL,
  findings_json JSON NOT NULL,
  created_at DATETIME NOT NULL,
  KEY screening_runs_job_id (job_id),
  CONSTRAINT screening_runs_job_fk FOREIGN KEY (job_id) REFERENCES screening_jobs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS screening_results (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paper_id INT UNSIGNED NOT NULL,
  job_id INT UNSIGNED NOT NULL,
  citation_accuracy DECIMAL(4,2) NOT NULL,
  originality DECIMAL(4,2) NOT NULL,
  methodology DECIMAL(4,2) NOT NULL,
  overall DECIMAL(4,2) NOT NULL,
  findings_json JSON NOT NULL,
  is_public TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  UNIQUE KEY screening_results_paper_unique (paper_id),
  CONSTRAINT screening_results_paper_fk FOREIGN KEY (paper_id) REFERENCES papers (id),
  CONSTRAINT screening_results_job_fk FOREIGN KEY (job_id) REFERENCES screening_jobs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rechecks (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paper_id INT UNSIGNED NOT NULL,
  due_at DATETIME NOT NULL,
  completed_at DATETIME NULL,
  outcome_json JSON NULL,
  notified_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  KEY rechecks_paper_id (paper_id),
  KEY rechecks_due_at (due_at),
  CONSTRAINT rechecks_paper_fk FOREIGN KEY (paper_id) REFERENCES papers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS oai_records (
  public_id VARCHAR(32) NOT NULL PRIMARY KEY,
  identifier VARCHAR(128) NOT NULL,
  datestamp DATETIME NOT NULL,
  status VARCHAR(16) NOT NULL,
  set_spec VARCHAR(128) NOT NULL DEFAULT '',
  metadata_json JSON NOT NULL,
  UNIQUE KEY oai_records_identifier_unique (identifier),
  KEY oai_records_datestamp (datestamp),
  KEY oai_records_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS withdrawal_notices (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paper_public_id VARCHAR(32) NOT NULL,
  title VARCHAR(512) NOT NULL,
  author_names VARCHAR(512) NOT NULL,
  withdrawn_at DATETIME NOT NULL,
  zenodo_deposition_id VARCHAR(64) NOT NULL DEFAULT '',
  zenodo_record_id VARCHAR(64) NOT NULL DEFAULT '',
  zenodo_doi VARCHAR(255) NOT NULL DEFAULT '',
  UNIQUE KEY withdrawal_public_id_unique (paper_public_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS repository_notifications (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paper_public_id VARCHAR(32) NOT NULL,
  repository VARCHAR(64) NOT NULL,
  action VARCHAR(32) NOT NULL,
  status VARCHAR(16) NOT NULL,
  detail_json JSON NULL,
  created_at DATETIME NOT NULL,
  KEY repository_notifications_paper (paper_public_id),
  KEY repository_notifications_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS preview_emails (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  to_email VARCHAR(255) NOT NULL,
  from_email VARCHAR(255) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body_text TEXT NOT NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_log (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor VARCHAR(128) NOT NULL,
  action VARCHAR(128) NOT NULL,
  detail_json JSON NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
