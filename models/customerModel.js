const db = require('../config/db');
const { getMobileVariants } = require('../utils/phoneUtils');

async function attachAssignedServices(rows) {
  if (!rows.length) return rows;
  const [links] = await db.query(
    'SELECT customer_id, service_id FROM customer_services ORDER BY service_id ASC'
  );
  const byCustomer = new Map();
  for (const link of links) {
    const list = byCustomer.get(link.customer_id) || [];
    list.push(Number(link.service_id));
    byCustomer.set(link.customer_id, list);
  }
  return rows.map((row) => ({
    ...row,
    assigned_service_ids: byCustomer.get(row.id) || []
  }));
}

const CustomerModel = {
  async findAll({ status, search } = {}) {
    const conditions = [];
    const params = [];

    if (status) {
      conditions.push('status = ?');
      params.push(status);
    }

    if (search) {
      conditions.push(
        "(LOWER(name) LIKE LOWER(?) OR LOWER(mobile_number) LIKE LOWER(?) OR LOWER(COALESCE(company_name, '')) LIKE LOWER(?) OR LOWER(customer_code) LIKE LOWER(?))"
      );
      const term = `%${search}%`;
      params.push(term, term, term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await db.query(
      `SELECT c.*,
        (SELECT COUNT(*) FROM documents d WHERE d.customer_id = c.id) AS total_documents,
        (SELECT COUNT(*) FROM documents d WHERE d.customer_id = c.id AND d.status = 'Pending') AS pending_documents,
        (SELECT COUNT(*) FROM documents d WHERE d.customer_id = c.id AND (d.status = 'Expired' OR (d.expiry_date IS NOT NULL AND d.expiry_date < CURRENT_DATE))) AS expired_documents,
        (SELECT COUNT(*) FROM customer_services cs JOIN services s ON cs.service_id = s.id WHERE cs.customer_id = c.id AND s.status = 'Active') AS services_active,
        (SELECT d.file_name FROM documents d WHERE d.customer_id = c.id ORDER BY d.upload_date DESC, d.id DESC LIMIT 1) AS last_document_name
       FROM customers c ${whereClause} ORDER BY c.created_at DESC`,
      params
    );
    return attachAssignedServices(rows);
  },

  async findById(id) {
    const [rows] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    if (!rows[0]) return null;
    const [enriched] = await attachAssignedServices([rows[0]]);
    return enriched;
  },

  async findByMobile(mobileNumber) {
    const variants = getMobileVariants(mobileNumber);
    if (!variants.length) return null;
    const placeholders = variants.map(() => '?').join(', ');
    const [rows] = await db.query(
      `SELECT * FROM customers WHERE mobile_number IN (${placeholders}) LIMIT 1`,
      variants
    );
    return rows[0] || null;
  },

  async findDuplicateByMobile(mobileNumber, excludeId = null) {
    const variants = getMobileVariants(mobileNumber);
    if (!variants.length) return null;
    const placeholders = variants.map(() => '?').join(', ');
    const params = [...variants];
    let sql = `SELECT id, name, mobile_number FROM customers WHERE mobile_number IN (${placeholders})`;
    if (excludeId !== null && excludeId !== undefined) {
      sql += ' AND id != ?';
      params.push(excludeId);
    }
    sql += ' LIMIT 1';
    const [rows] = await db.query(sql, params);
    return rows[0] || null;
  },

  async syncServices(customerId, serviceIds) {
    if (!Array.isArray(serviceIds)) return;
    await db.query('DELETE FROM customer_services WHERE customer_id = ?', [customerId]);

    const uniqueIds = [
      ...new Set(serviceIds.map((id) => Number(id)).filter((n) => Number.isInteger(n) && n > 0))
    ];
    if (!uniqueIds.length) return;

    const placeholders = uniqueIds.map(() => '?').join(', ');
    const [validRows] = await db.query(
      `SELECT id FROM services WHERE id IN (${placeholders})`,
      uniqueIds
    );
    for (const row of validRows) {
      await db.query(
        'INSERT INTO customer_services (customer_id, service_id) VALUES (?, ?)',
        [customerId, row.id]
      );
    }
  },

  async create(data) {
    const customerCode = data.customer_code || `CUST-${Date.now().toString().slice(-6)}`;
    const [result] = await db.query(
      `INSERT INTO customers
        (customer_code, name, mobile_number, email, gst_number, pan_number, company_name, address, drive_folder_id, drive_folder_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        customerCode,
        data.name,
        data.mobile_number,
        data.email || null,
        data.gst_number || null,
        data.pan_number || null,
        data.company_name || null,
        data.address || null,
        data.drive_folder_id || null,
        data.drive_folder_url || null,
        data.status || 'Active'
      ]
    );
    if (Array.isArray(data.service_ids)) {
      await this.syncServices(result.insertId, data.service_ids);
    }
    return this.findById(result.insertId);
  },

  async update(id, data) {
    const existing = await this.findById(id);
    if (!existing) return null;

    await db.query(
      `UPDATE customers SET
        customer_code = ?,
        name = ?,
        mobile_number = ?,
        email = ?,
        gst_number = ?,
        pan_number = ?,
        company_name = ?,
        address = ?,
        drive_folder_id = ?,
        drive_folder_url = ?,
        status = ?
       WHERE id = ?`,
      [
        data.customer_code ?? existing.customer_code,
        data.name ?? existing.name,
        data.mobile_number ?? existing.mobile_number,
        data.email !== undefined ? data.email : existing.email,
        data.gst_number !== undefined ? data.gst_number : existing.gst_number,
        data.pan_number !== undefined ? data.pan_number : existing.pan_number,
        data.company_name ?? existing.company_name,
        data.address !== undefined ? data.address : existing.address,
        data.drive_folder_id !== undefined ? data.drive_folder_id : existing.drive_folder_id,
        data.drive_folder_url !== undefined ? data.drive_folder_url : existing.drive_folder_url,
        data.status ?? existing.status,
        id
      ]
    );
    if (Array.isArray(data.service_ids)) {
      await this.syncServices(id, data.service_ids);
    }
    return this.findById(id);
  },

  async touchDriveSync(id) {
    await db.query('UPDATE customers SET drive_last_synced_at = NOW() WHERE id = ?', [id]);
  },

  async remove(id) {
    const [result] = await db.query('DELETE FROM customers WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  async touchLastChat(id) {
    await db.query('UPDATE customers SET last_chat_at = NOW() WHERE id = ?', [id]);
  },

  async touchLastDownload(id) {
    await db.query('UPDATE customers SET last_document_download_at = NOW() WHERE id = ?', [id]);
  },

  async getDashboard(id) {
    const customer = await this.findById(id);
    if (!customer) return null;

    const [[docStats]] = await db.query(
      `SELECT
        COUNT(*) AS total_documents,
        SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending_documents,
        SUM(CASE WHEN status = 'Expired' OR (expiry_date IS NOT NULL AND expiry_date < CURRENT_DATE) THEN 1 ELSE 0 END) AS expired_documents
       FROM documents
       WHERE customer_id = ?`,
      [id]
    );

    const [assignedRows] = await db.query(
      `SELECT s.id, s.service_name, s.status
       FROM customer_services cs
       JOIN services s ON cs.service_id = s.id
       WHERE cs.customer_id = ?
       ORDER BY s.id ASC`,
      [id]
    );
    const activeAssignedCount = assignedRows.filter((s) => s.status === 'Active').length;

    return {
      customer_id: customer.id,
      customer_code: customer.customer_code,
      name: customer.name,
      status: customer.status,
      total_documents: Number(docStats.total_documents || 0),
      pending_documents: Number(docStats.pending_documents || 0),
      expired_documents: Number(docStats.expired_documents || 0),
      services_active: activeAssignedCount,
      assigned_service_ids: assignedRows.map((s) => Number(s.id)),
      assigned_services: assignedRows,
      last_chat_date: customer.last_chat_at,
      last_document_download: customer.last_document_download_at
    };
  }
};

module.exports = CustomerModel;
