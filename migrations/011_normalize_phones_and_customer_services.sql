USE abc_consultants_db;

CREATE TABLE IF NOT EXISTS customer_services (
  customer_id INT NOT NULL,
  service_id INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (customer_id, service_id),
  CONSTRAINT fk_cs_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  CONSTRAINT fk_cs_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Normalize existing 10-digit / 91-prefixed Indian mobile numbers to +91XXXXXXXXXX
UPDATE customers
SET mobile_number = CONCAT('+91', SUBSTRING(REPLACE(REPLACE(REPLACE(mobile_number, '+', ''), ' ', ''), '-', ''), 3))
WHERE REPLACE(REPLACE(REPLACE(mobile_number, '+', ''), ' ', ''), '-', '') REGEXP '^91[6-9][0-9]{9}$'
  AND mobile_number NOT LIKE '+91%';

UPDATE customers
SET mobile_number = CONCAT('+91', REPLACE(REPLACE(REPLACE(mobile_number, '+', ''), ' ', ''), '-', ''))
WHERE REPLACE(REPLACE(REPLACE(mobile_number, '+', ''), ' ', ''), '-', '') REGEXP '^[6-9][0-9]{9}$';

UPDATE conversations
SET whatsapp_number = CONCAT('+91', SUBSTRING(REPLACE(REPLACE(REPLACE(whatsapp_number, '+', ''), ' ', ''), '-', ''), 3))
WHERE REPLACE(REPLACE(REPLACE(whatsapp_number, '+', ''), ' ', ''), '-', '') REGEXP '^91[6-9][0-9]{9}$'
  AND whatsapp_number NOT LIKE '+91%';

UPDATE conversations
SET whatsapp_number = CONCAT('+91', REPLACE(REPLACE(REPLACE(whatsapp_number, '+', ''), ' ', ''), '-', ''))
WHERE REPLACE(REPLACE(REPLACE(whatsapp_number, '+', ''), ' ', ''), '-', '') REGEXP '^[6-9][0-9]{9}$';
