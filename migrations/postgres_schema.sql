CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  customer_code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  mobile_number VARCHAR(20) NOT NULL UNIQUE,
  email VARCHAR(150) NULL,
  gst_number VARCHAR(20) NULL,
  pan_number VARCHAR(20) NULL,
  company_name VARCHAR(200) NULL,
  address TEXT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
  last_chat_at TIMESTAMPTZ NULL,
  last_document_download_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers (mobile_number);
CREATE INDEX IF NOT EXISTS idx_customers_status ON customers (status);

CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  document_name VARCHAR(200) NOT NULL,
  category VARCHAR(40) NOT NULL DEFAULT 'Others'
    CHECK (category IN ('Tax Documents', 'Audit Documents', 'Compliance', 'Financial', 'Others')),
  sub_type VARCHAR(100) NULL,
  file_name VARCHAR(255) NOT NULL,
  file_path VARCHAR(500) NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  upload_date DATE NOT NULL,
  expiry_date DATE NULL,
  version VARCHAR(30) NOT NULL DEFAULT '1.0',
  remarks TEXT NULL,
  extracted_text TEXT NULL,
  uploaded_by VARCHAR(100) NOT NULL DEFAULT 'Admin',
  ai_index_status VARCHAR(20) NOT NULL DEFAULT 'Indexed'
    CHECK (ai_index_status IN ('Pending', 'Indexed', 'Failed')),
  indexed_at TIMESTAMPTZ NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Available'
    CHECK (status IN ('Available', 'Pending', 'Expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_documents_customer_cat ON documents (customer_id, category);
CREATE INDEX IF NOT EXISTS idx_documents_expiry ON documents (expiry_date);
CREATE INDEX IF NOT EXISTS idx_documents_subtype ON documents (sub_type);

CREATE TABLE IF NOT EXISTS services (
  id SERIAL PRIMARY KEY,
  service_name VARCHAR(150) NOT NULL UNIQUE,
  description TEXT NOT NULL,
  faqs TEXT NULL,
  required_documents TEXT NULL,
  processing_time VARCHAR(100) NULL,
  charges VARCHAR(100) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_services_status ON services (status);

CREATE TABLE IF NOT EXISTS conversations (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NULL REFERENCES customers(id) ON DELETE SET NULL,
  whatsapp_number VARCHAR(20) NOT NULL,
  current_menu_state VARCHAR(50) NOT NULL DEFAULT 'MAIN_MENU',
  is_authenticated BOOLEAN NOT NULL DEFAULT FALSE,
  escalated_to_human BOOLEAN NOT NULL DEFAULT FALSE,
  satisfaction_rating SMALLINT NULL,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_conversations_number ON conversations (whatsapp_number);
CREATE INDEX IF NOT EXISTS idx_conversations_customer ON conversations (customer_id);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender VARCHAR(20) NOT NULL CHECK (sender IN ('customer', 'bot', 'admin')),
  message_text TEXT NOT NULL,
  intent VARCHAR(100) NULL,
  document_id INTEGER NULL REFERENCES documents(id) ON DELETE SET NULL,
  ai_confidence NUMERIC(4, 2) NULL,
  response_time_ms INTEGER NULL,
  is_failed_request BOOLEAN NOT NULL DEFAULT FALSE,
  whatsapp_message_id VARCHAR(120) NULL,
  delivery_status VARCHAR(20) NOT NULL DEFAULT 'sent'
    CHECK (delivery_status IN ('queued', 'sent', 'delivered', 'read', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  recipient_type VARCHAR(20) NOT NULL CHECK (recipient_type IN ('admin', 'customer')),
  customer_id INTEGER NULL REFERENCES customers(id) ON DELETE CASCADE,
  event_type VARCHAR(100) NOT NULL,
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  delivery_status VARCHAR(20) NOT NULL DEFAULT 'sent'
    CHECK (delivery_status IN ('pending', 'sent', 'delivered', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications (recipient_type, is_read);

CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id SERIAL PRIMARY KEY,
  template_name VARCHAR(100) NOT NULL UNIQUE,
  category VARCHAR(30) NOT NULL DEFAULT 'UTILITY'
    CHECK (category IN ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  language VARCHAR(20) NOT NULL DEFAULT 'en_US',
  body TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Approved'
    CHECK (status IN ('Approved', 'Pending', 'Rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS otp_verifications (
  id SERIAL PRIMARY KEY,
  mobile_number VARCHAR(20) NOT NULL,
  otp_code VARCHAR(10) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  is_used BOOLEAN NOT NULL DEFAULT FALSE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_otp_mobile ON otp_verifications (mobile_number, is_used);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(150) NOT NULL,
  firm_name VARCHAR(200) NOT NULL DEFAULT 'ABC Consultants',
  email VARCHAR(150) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'Executive' CHECK (role IN ('Admin', 'Executive')),
  status VARCHAR(20) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
  last_login_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS password_resets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email VARCHAR(150) NOT NULL,
  reset_token VARCHAR(20) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  is_used BOOLEAN NOT NULL DEFAULT FALSE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_password_resets_email ON password_resets (email, is_used);

CREATE TABLE IF NOT EXISTS auth_logs (
  id SERIAL PRIMARY KEY,
  actor_type VARCHAR(20) NOT NULL CHECK (actor_type IN ('admin', 'customer')),
  actor_identifier VARCHAR(150) NOT NULL,
  user_id INTEGER NULL,
  customer_id INTEGER NULL,
  action VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'failed', 'blocked')),
  ip_address VARCHAR(64) NULL,
  details VARCHAR(500) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_auth_logs_created ON auth_logs (created_at);
CREATE INDEX IF NOT EXISTS idx_auth_logs_actor ON auth_logs (actor_type, status);

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key VARCHAR(100) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_by INTEGER NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO system_settings (setting_key, setting_value) VALUES
  ('wa_mobile_verify', 'true'),
  ('wa_require_otp', 'false'),
  ('wa_active_only', 'true')
ON CONFLICT (setting_key) DO NOTHING;

ALTER TABLE customers ADD COLUMN IF NOT EXISTS drive_folder_id VARCHAR(120) NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS drive_folder_url TEXT NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS drive_last_synced_at TIMESTAMPTZ NULL;

ALTER TABLE documents ADD COLUMN IF NOT EXISTS source_type VARCHAR(20) NOT NULL DEFAULT 'upload';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS drive_file_id VARCHAR(120) NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS drive_web_link TEXT NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS drive_modified_at TIMESTAMPTZ NULL;
CREATE INDEX IF NOT EXISTS idx_documents_drive_file ON documents (drive_file_id);

CREATE TABLE IF NOT EXISTS customer_services (
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (customer_id, service_id)
);
CREATE INDEX IF NOT EXISTS idx_customer_services_customer ON customer_services (customer_id);
