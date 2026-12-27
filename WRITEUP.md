# Design Write-up

## Design
TypeScript on Node.js 24 with built-in SQLite, so no database server is needed. CSVs are streamed, validated, pseudonymised and normalised. The research query and a count-only API read the clean database.

## Result
66 patients, confirmed by a second calculation from the raw CSVs.

## Data handling
- 1,249 exact duplicate observations rejected.
- 70 medication stop dates earlier than the start date blanked, keeping the rows.
- Unit labels standardised: 30 to U/L, 12,773 globulin to g/dL (values matched g/dL), 14,640 eGFR to mL/min/{1.73_m2}.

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
- **Got wrong:** the first ingestion rejected 70 valid medication rows because of bad stop dates. The API reported it was running when its port was busy, which caused a misleading test failure.
- **Changed:** those rows are now kept with the stop date blanked, and a busy port now stops the API with an error.