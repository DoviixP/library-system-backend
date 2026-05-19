require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();

// 1. Parse JSON bodies first!
app.use(express.json());

// 2. Apply global CORS configuration
app.use(cors({
  origin: 'https://libaryhub.netlify.app',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));

// 3. Explicitly intercept and handle preflight OPTIONS requests immediately
app.use((req, res, next) => {
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204); // No content, just pass validation
  }
  next();
});

// ... the rest of your server.js code remains exactly the same

// 2. Body Parsing Middleware
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_library_key';

const dbConfig = {
  host: 'mysql-4db0777-doviixtech237.c.aivencloud.com',
  user: 'avnadmin',
  password: process.env.DATABASE_PASSWORD,
  database: 'defaultdb',
  port: 26113,
  ssl: { rejectUnauthorized: false },
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
};

// Initialize pool globally
const pool = mysql.createPool(dbConfig);

// 🚀 AUTOMATED DB STRUCTURE GENERATION
// 🚀 AUTOMATED DB STRUCTURE GENERATION
async function initializeDatabase() {
  try {
    console.log('Validating Aiven database structure...');
    
    // 1. 🛡️ Force drop all old tables by temporarily disabling foreign key checks
    await pool.query('SET FOREIGN_KEY_CHECKS = 0;');
    await pool.query('DROP TABLE IF EXISTS user_notifications;');
    await pool.query('DROP TABLE IF EXISTS notifications;');
    await pool.query('DROP TABLE IF EXISTS books;');
    await pool.query('DROP TABLE IF EXISTS users;');
    await pool.query('SET FOREIGN_KEY_CHECKS = 1;');
    
    console.log('Wiped stale tables cleanly. Building fresh schema...');

    // 2. Rebuild Users Table safely
    await pool.query(`
      CREATE TABLE users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(100) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(50) NOT NULL DEFAULT 'customer',
        language_pref VARCHAR(5) DEFAULT 'en',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 3. Rebuild Books Table
    await pool.query(`
      CREATE TABLE books (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        author VARCHAR(255) NOT NULL,
        genre VARCHAR(100) NOT NULL,
        image_url TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 4. Rebuild Notifications Table
    await pool.query(`
      CREATE TABLE notifications (
        id INT AUTO_INCREMENT PRIMARY KEY,
        book_id INT,
        message_en TEXT,
        message_fr TEXT,
        message_he TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
      );
    `);

    // 5. Rebuild User Notifications Mapping Table
    await pool.query(`
      CREATE TABLE user_notifications (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT,
        notification_id INT,
        is_read BOOLEAN DEFAULT FALSE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE
      );
    `);

    console.log('✅ Aiven MySQL database tables verified and live.');
  } catch (err) {
    console.error('❌ Table initialization failed critical error:', err.message);
  }
}

// Invoke table check
initializeDatabase();

// --- MIDDLEWARE FOR AUTHORIZATION ---
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.sendStatus(401);

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
};

// --- AUTH ROUTING ---
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, password, role } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password fields are required' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    await pool.query(
      'INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
      [username, hashedPassword, role || 'customer']
    );
    return res.status(200).json({ message: 'Registration complete' });
  } catch (err) {
    console.error('CRASH LOG REGISTER:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    const [rows] = await pool.query('SELECT * FROM users WHERE username = ?', [username]);
    if (rows.length === 0) {
      return res.status(400).json({ error: 'User registration matching profile missing' });
    }

    const user = rows[0];
    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      return res.status(400).json({ error: 'Access credential parsing error' });
    }

    const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET);
    return res.status(200).json({ token, role: user.role, language_pref: user.language_pref });
  } catch (err) {
    console.error('CRASH LOG LOGIN:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/user/language', authenticateToken, async (req, res) => {
  try {
    const { lang } = req.body;
    await pool.query('UPDATE users SET language_pref = ? WHERE id = ?', [lang, req.user.id]);
    return res.status(200).json({ message: 'Language state synchronized' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// --- OPERATIONAL ACTIONS ---
app.get('/api/books', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM books ORDER BY created_at DESC');
    return res.status(200).json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/books', authenticateToken, async (req, res) => {
  if (req.user.role !== 'librarian') return res.sendStatus(403);
  const { title, author, genre, image_url } = req.body;
  try {
    await pool.query(
      'INSERT INTO books (title, author, genre, image_url) VALUES (?, ?, ?, ?)',
      [title, author, genre, image_url]
    );
    return res.status(200).json({ message: 'Inventory registry updated' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/notifications/send', authenticateToken, async (req, res) => {
  if (req.user.role !== 'librarian') return res.sendStatus(403);
  const { book_id, msg_en, msg_fr, msg_he } = req.body;
  try {
    const [result] = await pool.query(
      'INSERT INTO notifications (book_id, message_en, message_fr, message_he) VALUES (?, ?, ?, ?)',
      [book_id, msg_en, msg_fr, msg_he]
    );
    const notifId = result.insertId;

    const [customers] = await pool.query("SELECT id FROM users WHERE role = 'customer'");
    for (let c of customers) {
      await pool.query('INSERT INTO user_notifications (user_id, notification_id) VALUES (?, ?)', [c.id, notifId]);
    }
    return res.status(200).json({ message: 'Broadcast processing completed.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/customer/notifications', authenticateToken, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT un.id as map_id, un.is_read, b.title, b.author, b.image_url, b.genre, n.message_en, n.message_fr, n.message_he, n.created_at 
       FROM user_notifications un
       JOIN notifications n ON un.notification_id = n.id
       JOIN books b ON n.book_id = b.id
       WHERE un.user_id = ? ORDER BY n.created_at DESC`,
      [req.user.id]
    );
    return res.status(200).json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Fallback 404 handler for unknown endpoints
app.use((req, res) => res.status(404).json({ error: 'Endpoint route context not found' }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 API active on port ${PORT}`));