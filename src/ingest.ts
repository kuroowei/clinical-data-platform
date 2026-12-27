import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import path from 'node:path';
import { parse } from 'csv-parse';

const { values } = parseArgs({ options: { data: { type: 'string' } } });
if (!values.data) throw new Error('Usage: node src/ingest.ts --data <folder>');
const dataDir: string = values.data;

mkdirSync('out', { recursive: true });
const keyFile = 'out/pseudonym.key';
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('hex'));
const key = readFileSync(keyFile, 'utf8');

rmSync('out/clinical.db', { force: true });
const db = new DatabaseSync('out/clinical.db');
db.exec(`
  CREATE TABLE patients (pid TEXT PRIMARY KEY, birth_date TEXT, death_date TEXT, gender TEXT);
  CREATE TABLE conditions (pid TEXT, start TEXT, stop TEXT, code TEXT, description TEXT);
  CREATE TABLE medications (pid TEXT, start TEXT, stop TEXT, code TEXT, description TEXT, generic_name TEXT);
  CREATE TABLE observations (pid TEXT, date TEXT, code TEXT, description TEXT, value TEXT, units TEXT);
  CREATE TABLE rejections (file TEXT, line INTEGER, reason TEXT);
  CREATE TABLE fixes (file TEXT, line INTEGER, rule TEXT);
  CREATE TABLE rule_counts (file TEXT, rule TEXT, rows INTEGER);
`);
const reject = db.prepare('INSERT INTO rejections VALUES (?, ?, ?)');
const fix = db.prepare('INSERT INTO fixes VALUES (?, ?, ?)');
const patients = new Map<string, { pid: string; birth: string }>();

// Rules that apply to very many rows are counted in total, not logged line by line.
const counts = new Map<string, number>();
function tally(file: string, rule: string) {
  const id = `${file}|${rule}`;
  counts.set(id, (counts.get(id) ?? 0) + 1);
}

const DATE_COLUMNS = ['BIRTHDATE', 'DEATHDATE', 'START', 'STOP', 'DATE'];

// Counts the normalisation applied to a row that was accepted.
function tallyRow(file: string, row: Row) {
  if (DATE_COLUMNS.some((c) => row[c]?.includes('T'))) tally(file, 'timestamp reduced to calendar date');
  if (row.STOP === '') tally(file, 'blank stop date kept as empty');
  if (row.DEATHDATE === '') tally(file, 'blank death date kept as empty');
}

// Unit labels that mean the same thing, or are known to be mislabelled.
// Values are never changed: the numbers already use the target unit.
const UNIT_LABELS: Record<string, Record<string, string>> = {
  '10834-0': { 'g/L': 'g/dL' },
  '1742-6': { '[iU]/L': 'U/L' },
  '1920-8': { '[iU]/L': 'U/L' },
  '6768-6': { '[iU]/L': 'U/L' },
  '33914-3': { 'mL/min': 'mL/min/{1.73_m2}' },
};

// Keeps the calendar date as written. Returns null if it is not a real date.
function toDate(text: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}($|T)/.test(text)) return null;
  const day = text.slice(0, 10);
  const d = new Date(`${day}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().startsWith(day) ? day : null;
}

// Heuristic: strips brand, release time, strength and dose form from a drug description.
function genericName(description: string): string {
  return description
    .replace(/\[.*?\]/g, '')
    .split(' / ')
    .map((part) =>
      part
        .replace(/^\s*\d+\s*(HR|ML)\s+/i, '')
        .replace(/\s+\d*\.?\d+\s*(MG|MCG|ML|UNT|MEQ|ACTUAT|%).*$/i, '')
        .replace(/\s+(hydrochloride|hcl)\b/i, '')
        .trim()
        .toLowerCase(),
    )
    .join(' / ');
}

type Row = Record<string, string>;
type Value = string | null;
// Returns the values to insert, or a string explaining why the row is rejected.
type Mapper = (row: Row, line: number) => Value[] | string;

async function load(table: string, columns: string[], map: Mapper) {
  const file = `${table}.csv`;
  const fullPath = path.join(dataDir, file);
  if (!existsSync(fullPath)) throw new Error(`Missing file: ${fullPath}`);

  const parser = createReadStream(fullPath).pipe(
    parse({ bom: true, info: true, relax_column_count: true, skip_empty_lines: true }),
  );
  const seen = new Set<string>();
  let header: string[] | null = null;
  let insert: ReturnType<typeof db.prepare> | null = null;
  let loaded = 0;
  let rejected = 0;

  db.exec('BEGIN');
  for await (const { record, info } of parser) {
    if (!header) {
      header = record as string[];
      const missing = columns.filter((c) => !header!.includes(c));
      if (missing.length) throw new Error(`${file} is missing columns: ${missing.join(', ')}`);
      continue;
    }
    let result: Value[] | string;
    let row: Row | null = null;
    const hash = createHash('sha1').update(JSON.stringify(record)).digest('base64');
    if (record.length !== header.length) result = 'wrong number of columns';
    else if (seen.has(hash)) result = 'exact duplicate row';
    else {
      row = Object.fromEntries(header.map((h, i) => [h, record[i].trim()])) as Row;
      result = map(row, info.lines);
    }
    seen.add(hash);

    if (typeof result === 'string') {
      reject.run(file, info.lines, result);
      rejected++;
    } else {
      insert ??= db.prepare(`INSERT INTO ${table} VALUES (${result.map(() => '?').join(',')})`);
      insert.run(...result);
      if (row) tallyRow(file, row);
      loaded++;
    }
  }
  db.exec('COMMIT');
  console.log(`${file}: loaded ${loaded}, rejected ${rejected}`);
}

// Shared checks for conditions, medications and observations.
function check(row: Row, dateColumn: string) {
  const patient = patients.get(row.PATIENT);
  if (!patient) return 'unknown patient';
  const date = toDate(row[dateColumn]);
  if (!date) return 'missing or invalid date';
  if (date < patient.birth) return 'dated before birth';
  if (!row.CODE) return 'missing code';
  return { pid: patient.pid, date };
}

// A bad stop date is blanked and logged: the start date is still valid evidence.
function period(file: string, row: Row, line: number) {
  const base = check(row, 'START');
  if (typeof base === 'string') return base;
  let stop = row.STOP ? toDate(row.STOP) : null;
  if (row.STOP && !stop) fix.run(file, line, 'invalid stop date blanked');
  if (stop && stop < base.date) {
    fix.run(file, line, 'stop date before start blanked');
    stop = null;
  }
  return [base.pid, base.date, stop, row.CODE, row.DESCRIPTION];
}

await load('patients', ['Id', 'BIRTHDATE', 'DEATHDATE', 'GENDER'], (row) => {
  if (!row.Id) return 'missing patient id';
  if (patients.has(row.Id)) return 'repeated patient id';
  const birth = toDate(row.BIRTHDATE);
  if (!birth) return 'missing or invalid birth date';
  const death = row.DEATHDATE ? toDate(row.DEATHDATE) : null;
  if (row.DEATHDATE && (!death || death < birth)) return 'invalid death date';
  const pid = 'P' + createHmac('sha256', key).update(row.Id).digest('hex').slice(0, 16);
  patients.set(row.Id, { pid, birth });
  return [pid, birth, death, row.GENDER];
});

await load('conditions', ['START', 'STOP', 'PATIENT', 'CODE', 'DESCRIPTION'], (row, line) =>
  period('conditions.csv', row, line),
);

await load('medications', ['START', 'STOP', 'PATIENT', 'CODE', 'DESCRIPTION'], (row, line) => {
  const result = period('medications.csv', row, line);
  if (typeof result === 'string') return result;
  const generic = genericName(row.DESCRIPTION);
  if (generic !== row.DESCRIPTION.toLowerCase()) tally('medications.csv', 'description reduced to generic name');
  return [...result, generic];
});

await load('observations', ['DATE', 'PATIENT', 'CODE', 'DESCRIPTION', 'VALUE', 'UNITS'], (row, line) => {
  const base = check(row, 'DATE');
  if (typeof base === 'string') return base;
  if (!row.VALUE) return 'blank value';
  const units = UNIT_LABELS[row.CODE]?.[row.UNITS] ?? row.UNITS;
  if (units !== row.UNITS) fix.run('observations.csv', line, `unit label ${row.UNITS} changed to ${units}`);
  if (row.CODE === '4548-4') {
    const n = Number(row.VALUE);
    if (units !== '%') return 'HbA1c not in %';
    if (!(n >= 2 && n <= 20)) return 'implausible HbA1c value';
  }
  return [base.pid, base.date, row.CODE, row.DESCRIPTION, row.VALUE, units];
});

// One unit per lab test: reject rows that differ from the code's most common unit.
db.exec(`
  BEGIN;
  CREATE TEMP TABLE main_unit AS
    SELECT code, units FROM (
      SELECT code, units, ROW_NUMBER() OVER (PARTITION BY code ORDER BY COUNT(*) DESC, units) AS rank
      FROM observations GROUP BY code, units
    ) WHERE rank = 1;
  CREATE INDEX temp.main_unit_code ON main_unit (code);
  INSERT INTO rejections
    SELECT 'observations.csv', NULL, 'unexpected unit for code ' || o.code
    FROM observations o JOIN main_unit m ON m.code = o.code WHERE o.units <> m.units;
  DELETE FROM observations
    WHERE units <> (SELECT units FROM main_unit m WHERE m.code = observations.code);
  COMMIT;
`);

const saveCount = db.prepare('INSERT INTO rule_counts VALUES (?, ?, ?)');
for (const [id, rows] of counts) {
  const [file, rule] = id.split('|');
  saveCount.run(file, rule, rows);
}

console.log('Rejected rows:');
console.table(db.prepare('SELECT file, reason, COUNT(*) AS rows FROM rejections GROUP BY file, reason').all());
console.log('Fixed rows:');
console.table(db.prepare('SELECT file, rule, COUNT(*) AS rows FROM fixes GROUP BY file, rule').all());
console.log('Normalised rows:');
console.table(db.prepare('SELECT file, rule, rows FROM rule_counts').all());
db.close();
