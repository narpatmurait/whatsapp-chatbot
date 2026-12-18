CREATE TABLE IF NOT EXISTS system_settings (
  setting_key VARCHAR(100) PRIMARY KEY,
  setting_value LONGTEXT NOT NULL,
  updated_by INT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES
  ('wa_mobile_verify', 'true'),
  ('wa_require_otp', 'false'),
  ('wa_active_only', 'true');

DROP PROCEDURE IF EXISTS sp_add_column_if_missing;

CREATE PROCEDURE sp_add_column_if_missing(
  IN tbl VARCHAR(64),
  IN col VARCHAR(64),
  IN col_def TEXT
)
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = tbl
      AND COLUMN_NAME = col
  ) THEN
    SET @ddl = CONCAT('ALTER TABLE `', tbl, '` ADD COLUMN `', col, '` ', col_def);
    PREPARE stmt FROM @ddl;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END;

CALL sp_add_column_if_missing('otp_verifications', 'failed_attempts', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER is_used');
CALL sp_add_column_if_missing('password_resets', 'failed_attempts', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER is_used');

DROP PROCEDURE IF EXISTS sp_add_column_if_missing;
