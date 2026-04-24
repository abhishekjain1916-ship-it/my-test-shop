require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;

// DB
const db = new Pool({ connectionString: process.env.DATABASE_URL });

// Middleware
app.use(cors());
app.use(express.json());
app.use('/uploads', express.static('uploads'));
app.use('/results', express.static('results'));

// Health check
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ status: 'ok', db: 'connected', app: 'mycarat-tryon' });
  } catch (e) {
    res.status(500).json({ status: 'error', db: e.message });
  }
});

// Routes
app.use('/api', require('./routes/upload'));
app.use('/api', require('./routes/tryon'));
app.use('/webhook', require('./routes/webhook'));

app.listen(PORT, () => {
  console.log(`mycarat-tryon API running on port ${PORT}`);
});
