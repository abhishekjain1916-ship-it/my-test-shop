const express = require('express');
const crypto = require('crypto');
const { Pool } = require('pg');
const router = express.Router();

const db = new Pool({ connectionString: process.env.DATABASE_URL });

router.post('/customer-create', express.raw({ type: 'application/json' }), async (req, res) => {
  const hmac = req.headers['x-shopify-hmac-sha256'];
  const hash = crypto
    .createHmac('sha256', process.env.SHOPIFY_WEBHOOK_SECRET)
    .update(req.body)
    .digest('base64');

  if (hash !== hmac) return res.status(401).send('Unauthorized');

  const customer = JSON.parse(req.body);
  try {
    await db.query(
      `INSERT INTO users (shopify_customer_id, email) VALUES ($1, $2)
       ON CONFLICT (shopify_customer_id) DO NOTHING`,
      [String(customer.id), customer.email]
    );
    res.sendStatus(200);
  } catch (e) {
    console.error(e);
    res.sendStatus(500);
  }
});

module.exports = router;
