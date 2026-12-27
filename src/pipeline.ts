import { execFileSync } from 'node:child_process';
import path from 'node:path';

// Ingests the folder given with --data, then answers the research question.
const run = (script: string, args: string[] = []) =>
  execFileSync(process.execPath, [path.join(import.meta.dirname, script), ...args], { stdio: 'inherit' });

run('ingest.ts', process.argv.slice(2));
run('research.ts');