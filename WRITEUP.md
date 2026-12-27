# Design Write-up

## Design
TypeScript on Node.js 24 with built-in SQLite, so no database server is needed. CSVs are streamed, validated, pseudonymised and normalised. The research query and a count-only API read the clean database.

## Result
66 patients, confirmed by a second calculation from the raw CSVs.

## Data rules (rows affected)
| Rule | Why | Rows |
|---|---|---|
| Reject exact duplicates (observations) | Repeats add no information | 1,249 |
| Timestamps to calendar dates (medications) | One date format, date as written | 371,210 |
| Timestamps to calendar dates (observations) | Same | 1,479,160 |
| Drug description to generic name | Query by drug, not brand or dose | 369,919 |
| Keep blank stop date (conditions) | No end recorded | 22,007 |
| Keep blank stop date (medications) | No end recorded | 11,819 |
| Keep blank death date (patients) | No death recorded | 2,000 |
| Blank a stop date earlier than start (medications) | Start date is still usable | 70 |
| Relabel g/L as g/dL (globulin) | Values matched g/dL | 12,773 |
| Relabel mL/min as mL/min/{1.73_m2} (eGFR) | One unit per test | 14,640 |
| Relabel [iU]/L as U/L | Same unit, different label | 30 |

No rows in the provided data were rejected for an unknown patient, invalid date, date before birth, missing code, blank lab value or unexpected unit.

## Privacy
Patient IDs become keyed hashes, stable while the key file is kept. Names, addresses and ID numbers are dropped, not replaced, because no query needs them. The API returns counts only and refuses small groups.

## Bad-input tests
A wrong HbA1c unit, an impossible date and an unknown patient are rejected. A query matching one patient and a query with a patient ID are refused.

## Combined queries (not implemented)
Two allowed counts can be subtracted to reveal a small group, for example lab thresholds of 5.7 and 5.71. I would require authenticated users, log every query, allow only fixed threshold bands, refuse queries whose patient sets differ by fewer than 10 from earlier ones, and consider adding noise to counts (differential privacy).

## Limits and omissions
- Birth and death dates remain in the local database and could help identify someone.
- Date shifting was not implemented.
- Generic drug names are extracted by text rules, not an RxNorm lookup.
- Only exact duplicate rows are detected.
- The API has no authentication and runs on localhost only.

## Own feature
An independent raw-CSV cross-check of the research answer, suggested by the AI, to catch errors introduced during cleaning.

## AI log
- **Used for:** choosing the problem, design, code, tests, debugging and this write-up (Claude).
- **Got wrong:** the first ingestion rejected 70 valid medication rows because of bad stop dates. The API reported it was running when its port was busy, which caused a misleading test failure. The rules report left out date, drug-name and blank-date counts.
- **Changed:** those rows are now kept with the stop date blanked, a busy port now stops the API with an error, and the missing counts were added.
