import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('out/clinical.db', { readOnly: true });

// Age is counted in completed years on the first metformin date.
const row = db
  .prepare(`
    WITH first_met AS (
      SELECT pid, MIN(start) AS first_date
      FROM medications
      WHERE generic_name LIKE '%metformin%'
      GROUP BY pid
    )
    SELECT COUNT(*) AS patients
    FROM first_met f
    JOIN patients p ON p.pid = f.pid
    WHERE CAST(substr(f.first_date, 1, 4) AS INTEGER)
          - CAST(substr(p.birth_date, 1, 4) AS INTEGER)
          - (substr(f.first_date, 6) < substr(p.birth_date, 6)) >= 18
      AND p.pid IN (SELECT pid FROM conditions WHERE code = '44054006')
      AND p.pid IN (
        SELECT o.pid
        FROM observations o
        JOIN first_met m ON m.pid = o.pid
        WHERE o.code = '4548-4'
          AND o.date > m.first_date
          AND CAST(o.value AS REAL) > 5.7
      )
  `)
  .get() as { patients: number };

// Same privacy rule as the query API: never release counts under 10.
console.log(row.patients < 10 ? 'Suppressed: fewer than 10 patients' : `Answer: ${row.patients} patients`);
db.close();
