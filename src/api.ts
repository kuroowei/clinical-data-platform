import express from 'express';
import { DatabaseSync } from 'node:sqlite';

const MIN_COUNT = 10;
const db = new DatabaseSync('out/clinical.db', { readOnly: true });
const app = express();

const { total } = db.prepare('SELECT COUNT(*) AS total FROM patients').get() as { total: number };

// Releases a count only if both the group and everyone outside it are large enough.
function release(res: express.Response, sql: string, ...params: (string | number)[]) {
  const { n } = db.prepare(sql).get(...params) as { n: number };
  if (n < MIN_COUNT || total - n < MIN_COUNT) {
    res.status(403).json({ error: 'Refused: result could identify a small group' });
    return;
  }
  res.json({ patients: n });
}

// Returns the parameters only if every one is expected and is a single short value.
function params(req: express.Request, res: express.Response, allowed: string[]) {
  const valid = Object.entries(req.query).every(
    ([k, v]) => allowed.includes(k) && typeof v === 'string' && v.length > 0 && v.length <= 60,
  );
  if (valid) return req.query as Record<string, string | undefined>;
  res.status(400).json({ error: `Allowed parameters: ${allowed.join(', ')}` });
  return null;
}

app.get('/count/diagnosis', (req, res) => {
  const q = params(req, res, ['code']);
  if (!q) return;
  if (!q.code) return void res.status(400).json({ error: 'code is required' });
  release(res, 'SELECT COUNT(DISTINCT pid) AS n FROM conditions WHERE code = ?', q.code);
});

app.get('/count/drug', (req, res) => {
  const q = params(req, res, ['name']);
  if (!q) return;
  if (!q.name) return void res.status(400).json({ error: 'name is required' });
  release(res, 'SELECT COUNT(DISTINCT pid) AS n FROM medications WHERE generic_name = ?', q.name.toLowerCase());
});

app.get('/count/lab', (req, res) => {
  const q = params(req, res, ['code', 'above']);
  if (!q) return;
  const above = Number(q.above);
  if (!q.code || !Number.isFinite(above)) {
    return void res.status(400).json({ error: 'code and a numeric above are required' });
  }
  release(
    res,
    `SELECT COUNT(DISTINCT pid) AS n FROM observations
     WHERE code = ? AND value GLOB '*[0-9]*' AND CAST(value AS REAL) > ?`,
    q.code,
    above,
  );
});

app.use((_req, res) => void res.status(404).json({ error: 'Unknown endpoint' }));

app.listen(3000, '127.0.0.1', (error?: Error) => {
  if (error) {
    console.error(`Could not start the API: ${error.message}`);
    process.exit(1);
  }
  console.log('Query API on http://127.0.0.1:3000');
});