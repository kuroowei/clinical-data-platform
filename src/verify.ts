import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import path from 'node:path';
import { parse } from 'csv-parse';

const { values } = parseArgs({ options: { data: { type: 'string' } } });
if (!values.data) throw new Error('Usage: node src/verify.ts --data <folder>');
const dataDir: string = values.data;

const rows = (file: string): AsyncIterable<Record<string, string>> =>
  createReadStream(path.join(dataDir, file)).pipe(parse({ columns: true, bom: true }));

const birth = new Map<string, string>();
for await (const r of rows('patients.csv')) birth.set(r.Id, r.BIRTHDATE);

const diabetic = new Set<string>();
for await (const r of rows('conditions.csv')) if (r.CODE === '44054006') diabetic.add(r.PATIENT);

const firstMet = new Map<string, string>();
for await (const r of rows('medications.csv')) {
  if (!/metformin/i.test(r.DESCRIPTION)) continue;
  const day = r.START.slice(0, 10);
  const current = firstMet.get(r.PATIENT);
  if (!current || day < current) firstMet.set(r.PATIENT, day);
}

const matched = new Set<string>();
for await (const r of rows('observations.csv')) {
  const first = firstMet.get(r.PATIENT);
  const born = birth.get(r.PATIENT);
  if (!first || !born || !diabetic.has(r.PATIENT)) continue;
  const adultFrom = `${Number(born.slice(0, 4)) + 18}${born.slice(4)}`;
  if (first < adultFrom) continue;
  if (r.CODE === '4548-4' && r.DATE.slice(0, 10) > first && Number(r.VALUE) > 5.7) {
    matched.add(r.PATIENT);
  }
}

console.log(matched.size < 10 ? 'Suppressed: fewer than 10 patients' : `Raw CSV check: ${matched.size} patients`);