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

CALL sp_add_column_if_missing('customers', 'drive_folder_id', 'VARCHAR(120) NULL AFTER address');
CALL sp_add_column_if_missing('customers', 'drive_folder_url', 'TEXT NULL AFTER drive_folder_id');
CALL sp_add_column_if_missing('customers', 'drive_last_synced_at', 'DATETIME NULL AFTER drive_folder_url');

CALL sp_add_column_if_missing('documents', 'source_type', "VARCHAR(20) NOT NULL DEFAULT 'upload' AFTER status");
CALL sp_add_column_if_missing('documents', 'drive_file_id', 'VARCHAR(120) NULL AFTER source_type');
CALL sp_add_column_if_missing('documents', 'drive_web_link', 'TEXT NULL AFTER drive_file_id');
CALL sp_add_column_if_missing('documents', 'drive_modified_at', 'DATETIME NULL AFTER drive_web_link');

DROP PROCEDURE IF EXISTS sp_add_column_if_missing;
