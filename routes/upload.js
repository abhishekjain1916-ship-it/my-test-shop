const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const crypto = require('crypto');
const { Pool } = require('pg');
const path = require('path');
const router = express.Router();

const db = new Pool({ connectionString: process.env.DATABASE_URL });

const storage = multer.memoryStorage();
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

router.post('/upload-photo', upload.single('photo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No photo uploaded' });

    // Resize to 1024px + convert to webp
    const processed = await sharp(req.file.buffer)
      .resize(1024, 1024, { fit: 'inside' })
      .webp({ quality: 85 })
      .toBuffer();

    // MD5 hash for cache keying
    const photo_hash = crypto.createHash('md5').update(processed).digest('hex');
    const filename = `${photo_hash}.webp`;
    const filepath = path.join(__dirname, '../uploads', filename);

    await sharp(processed).toFile(filepath);
    const photo_url = `/uploads/${filename}`;

    // Upsert user
    const { shopify_customer_id, email } = req.body;
    const result = await db.query(
      `INSERT INTO users (shopify_customer_id, email, photo_url, photo_hash)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (shopify_customer_id) DO UPDATE
       SET photo_url=$3, photo_hash=$4, updated_at=NOW()
       RETURNING id`,
      [shopify_customer_id || null, email || null, photo_url, photo_hash]
    );

    res.json({ user_id: result.rows[0].id, photo_hash, photo_url });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
