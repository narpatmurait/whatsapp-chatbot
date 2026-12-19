const db = require('../config/db');
const { normalizeIndianMobile } = require('../utils/phoneUtils');

async function migrateExistingRecords() {
  const [custs] = await db.query('SELECT id, mobile_number FROM customers ORDER BY id');
  for (const c of custs) {
    const norm = normalizeIndianMobile(c.mobile_number);
    if (norm && norm !== c.mobile_number) {
      const [dup] = await db.query(
        'SELECT id FROM customers WHERE mobile_number = ? AND id != ?',
        [norm, c.id]
      );
      if (dup.length === 0) {
        await db.query('UPDATE customers SET mobile_number = ? WHERE id = ?', [norm, c.id]);
        console.log(`Normalized customer #${c.id}: ${c.mobile_number} -> ${norm}`);
      }
    }
  }

  const [convs] = await db.query('SELECT id, whatsapp_number FROM conversations ORDER BY id');
  for (const conv of convs) {
    const norm = normalizeIndianMobile(conv.whatsapp_number);
    if (norm && norm !== conv.whatsapp_number) {
      await db.query('UPDATE conversations SET whatsapp_number = ? WHERE id = ?', [norm, conv.id]);
      console.log(`Normalized conversation #${conv.id}: ${conv.whatsapp_number} -> ${norm}`);
    }
  }

  // Seed document-backed active services for Testing Narpat (#9) if none assigned yet
  const [[narpat]] = await db.query('SELECT id FROM customers WHERE id = 9');
  if (narpat) {
    const [existingAssigned] = await db.query(
      'SELECT service_id FROM customer_services WHERE customer_id = 9'
    );
    if (existingAssigned.length === 0) {
      const [srvs] = await db.query(
        'SELECT id, service_name FROM services WHERE id IN (17, 18, 19, 20, 21, 22)'
      );
      for (const s of srvs) {
        await db.query(
          'INSERT INTO customer_services (customer_id, service_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
          [9, s.id]
        );
      }
      console.log(
        `Seeded ${srvs.length} customer_services for customer #9: ${srvs
          .map((s) => s.service_name)
          .join(', ')}`
      );
    }
  }
}

migrateExistingRecords()
  .then(() => db.end())
  .catch((err) => {
    console.error('Data migration failed:', err.message);
    process.exit(1);
  });
