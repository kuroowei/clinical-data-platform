import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';

const work = mkdtempSync(path.join(tmpdir(), 'bad-inputs-'));
const csv = (name: string, lines: string[]) => writeFileSync(path.join(work, name), lines.join('\n'));
let failed = 0;
const report = (name: string, expected: string, actual: string) => {
  const ok = expected === actual;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} -> ${actual}`);
};

csv('patients.csv', ['Id,BIRTHDATE,DEATHDATE,GENDER', 'test-1,1970-01-01,,F']);
csv('conditions.csv', ['START,STOP,PATIENT,CODE,DESCRIPTION', '2000-01-01,,test-1,44054006,Diabetes']);
csv('medications.csv', ['START,STOP,PATIENT,CODE,DESCRIPTION']);
csv('observations.csv', [
  'DATE,PATIENT,CODE,DESCRIPTION,VALUE,UNITS',
  '2020-01-01,test-1,4548-4,HbA1c,6.1,%',
  '2020-01-02,test-1,4548-4,HbA1c,43,mmol/mol',
  '2020-02-30,test-1,4548-4,HbA1c,6.0,%',
  '2020-01-03,nobody,4548-4,HbA1c,6.0,%',
]);

execFileSync(process.execPath, [path.resolve('src/ingest.ts'), '--data', work], { cwd: work, stdio: 'ignore' });

const db = new DatabaseSync(path.join(work, 'out/clinical.db'), { readOnly: true });
const reason = (line: number) =>
  (db.prepare("SELECT reason FROM rejections WHERE file = 'observations.csv' AND line = ?").get(line)
    ?.reason as string) ?? 'accepted';
report('wrong lab unit', 'HbA1c not in %', reason(3));
report('impossible date', 'missing or invalid date', reason(4));
report('unknown patient', 'unknown patient', reason(5));
db.close();

const api = spawn(process.execPath, [path.resolve('src/api.ts')], { cwd: work });
try {
  await once(api.stdout, 'data');
  const status = async (url: string) => String((await fetch(`http://127.0.0.1:3000${url}`)).status);
  report('query for one patient', '403', await status('/count/diagnosis?code=44054006'));
  report('query by patient id', '400', await status('/count/diagnosis?code=44054006&pid=P1'));
} finally {
  api.kill();
  await once(api, 'exit');
  rmSync(work, { recursive: true, force: true });
}

console.log(failed ? `${failed} test(s) failed` : 'All bad-input tests passed');
process.exitCode = failed ? 1 : 0;