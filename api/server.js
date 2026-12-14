'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const initSqlJs = require('sql.js');

const PORT = parseInt(process.env.PORT || '3000', 10) || 3000;
const DB_PATH = process.env.SQLITE_PATH || path.join(__dirname, 'data', 'schedule.db');
const SAVE_TOKEN = process.env.SCHEDULE_SAVE_TOKEN || '';

const corsOrigins = (process.env.CORS_ORIGIN || '*')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const corsOptions =
  corsOrigins.length === 1 && corsOrigins[0] === '*'
    ? { origin: true }
    : { origin: corsOrigins };

function persistDb(db) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function getList(db) {
  const r = db.exec('SELECT payload FROM schedule_snapshot WHERE id = 1');
  if (!r.length || !r[0].values || !r[0].values.length) return [];
  const payload = r[0].values[0][0];
  try {
    const parsed = JSON.parse(payload);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.data)) return parsed.data;
    return [];
  } catch {
    return [];
  }
}

function setList(db, list) {
  const text = JSON.stringify(list);
  db.run(
    "INSERT OR REPLACE INTO schedule_snapshot (id, payload, updated_at) VALUES (1, ?, datetime('now'))",
    [text]
  );
  persistDb(db);
}

async function main() {
  const SQL = await initSqlJs();
  let db;
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(new Uint8Array(fs.readFileSync(DB_PATH)));
  } else {
    db = new SQL.Database();
  }

  db.run(`CREATE TABLE IF NOT EXISTS schedule_snapshot (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const exists = db.exec('SELECT 1 FROM schedule_snapshot WHERE id = 1');
  if (!exists.length || !exists[0].values || !exists[0].values.length) {
    db.run("INSERT INTO schedule_snapshot (id, payload, updated_at) VALUES (1, '[]', datetime('now'))");
    persistDb(db);
  }

  const app = express();
  app.use(cors(corsOptions));
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.type('text').send('ok');
  });

  app.get('/api/schedule', (_req, res) => {
    try {
      res.json(getList(db));
    } catch {
      res.status(500).json({ error: 'read_failed' });
    }
  });

  app.post('/api/schedule', (req, res) => {
    if (SAVE_TOKEN) {
      const auth = req.headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (token !== SAVE_TOKEN) {
        return res.status(401).json({ error: 'unauthorized' });
      }
    }

    const body = req.body;
    const list = Array.isArray(body) ? body : body && Array.isArray(body.data) ? body.data : null;
    if (!Array.isArray(list)) {
      return res.status(400).json({ error: 'expected_json_array_or_object_with_data_array' });
    }

    try {
      setList(db, list);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'write_failed' });
    }
  });

  app.listen(PORT, () => {
    console.log(`cup-schedule-api listening on ${PORT}, db=${DB_PATH}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
