const express = require('express');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const sharp = require('sharp');
const { Pool } = require('pg');
const path = require('path');
const fs = require('fs');
const router = express.Router();

const db = new Pool({ connectionString: process.env.DATABASE_URL });
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

async function getCachedTryOn(user_id, product_id, photo_hash) {
  const r = await db.query(
    `SELECT result_image_url FROM tryon_cache
     WHERE user_id=$1 AND product_id=$2 AND photo_hash=$3`,
    [user_id, product_id, photo_hash]
  );
  if (r.rows.length > 0) {
    await db.query(
      `UPDATE tryon_cache SET hit_count=hit_count+1 WHERE user_id=$1 AND product_id=$2 AND photo_hash=$3`,
      [user_id, product_id, photo_hash]
    );
    return r.rows[0].result_image_url;
  }
  return null;
}

async function generateWithGemini(userPhotoPath, productImageUrl, productName) {
  const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash-exp' });

  const userPhotoBuffer = fs.readFileSync(userPhotoPath);
  const userPhotoB64 = userPhotoBuffer.toString('base64');

  const productRes = await fetch(productImageUrl);
  const productBuffer = Buffer.from(await productRes.arrayBuffer());
  const productB64 = productBuffer.toString('base64');

  const result = await model.generateContent([
    {
      inlineData: { mimeType: 'image/webp', data: userPhotoB64 }
    },
    {
      inlineData: { mimeType: 'image/jpeg', data: productB64 }
    },
    `Show this person wearing the ${productName} diamond jewellery from the second image. 
     Keep the person's face, skin tone, and features completely identical. 
     Place the jewellery naturally on the person. 
     Maintain realistic lighting and proportions. 
     High quality, photorealistic output.`
  ]);

  const base64Image = result.response.candidates[0].content.parts
    .find(p => p.inlineData)?.inlineData?.data;

  if (!base64Image) throw new Error('Gemini returned no image');
  return Buffer.from(base64Image, 'base64');
}

// POST /api/generate-tryon
router.post('/generate-tryon', async (req, res) => {
  const { user_id, product_id, product_image_url, product_name } = req.body;
  if (!user_id || !product_id || !product_image_url)
    return res.status(400).json({ error: 'user_id, product_id, product_image_url required' });

  try {
    const user = await db.query('SELECT * FROM users WHERE id=$1', [user_id]);
    if (!user.rows.length) return res.status(404).json({ error: 'User not found' });

    const { photo_url, photo_hash } = user.rows[0];

    // Cache check
    const cached = await getCachedTryOn(user_id, product_id, photo_hash);
    if (cached) {
      await db.query(
        `INSERT INTO tryon_history (user_id, product_id, result_image_url, was_cache_hit) VALUES ($1,$2,$3,true)`,
        [user_id, product_id, cached]
      );
      return res.json({ result_url: cached, cache_hit: true });
    }

    // Generate with Gemini
    const userPhotoPath = path.join(__dirname, '..', photo_url);
    const imageBuffer = await generateWithGemini(userPhotoPath, product_image_url, product_name || 'diamond jewellery');

    // Save result
    const filename = `tryon_${user_id}_${product_id}_${Date.now()}.webp`;
    const resultPath = path.join(__dirname, '../results', filename);
    await sharp(imageBuffer).webp({ quality: 85 }).resize(800, null, { fit: 'inside' }).toFile(resultPath);
    const result_url = `/results/${filename}`;

    // Save to cache + history
    await db.query(
      `INSERT INTO tryon_cache (user_id, product_id, photo_hash, result_image_url) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, product_id, photo_hash) DO UPDATE SET result_image_url=$4`,
      [user_id, product_id, photo_hash, result_url]
    );
    await db.query(
      `INSERT INTO tryon_history (user_id, product_id, result_image_url, was_cache_hit) VALUES ($1,$2,$3,false)`,
      [user_id, product_id, result_url]
    );

    res.json({ result_url, cache_hit: false });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// POST /api/regenerate-tryon (force, skip cache)
router.post('/regenerate-tryon', async (req, res) => {
  const { user_id, product_id, product_image_url, product_name } = req.body;
  try {
    const user = await db.query('SELECT * FROM users WHERE id=$1', [user_id]);
    if (!user.rows.length) return res.status(404).json({ error: 'User not found' });

    const { photo_url, photo_hash } = user.rows[0];
    const userPhotoPath = path.join(__dirname, '..', photo_url);
    const imageBuffer = await generateWithGemini(userPhotoPath, product_image_url, product_name || 'diamond jewellery');

    const filename = `tryon_${user_id}_${product_id}_regen_${Date.now()}.webp`;
    const resultPath = path.join(__dirname, '../results', filename);
    await sharp(imageBuffer).webp({ quality: 85 }).resize(800, null, { fit: 'inside' }).toFile(resultPath);
    const result_url = `/results/${filename}`;

    await db.query(
      `INSERT INTO tryon_cache (user_id, product_id, photo_hash, result_image_url) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, product_id, photo_hash) DO UPDATE SET result_image_url=$4, hit_count=0`,
      [user_id, product_id, photo_hash, result_url]
    );
    await db.query(
      `INSERT INTO tryon_history (user_id, product_id, result_image_url, was_cache_hit) VALUES ($1,$2,$3,false)`,
      [user_id, product_id, result_url]
    );

    res.json({ result_url, cache_hit: false });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
