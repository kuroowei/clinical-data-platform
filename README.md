# Mini Clinical Data Platform

Turns four raw synthetic patient CSVs into a clean, pseudonymised SQLite dataset that researchers can query for counts.

## Setup

Requires Node.js 24. Run all commands from the project root.

```
npm install
```

## Run

```
npm run pipeline -- --data <folder with the four CSV files>
npm run api
npm test
```

Cross-check the answer directly from the raw files:

```
node src/verify.ts --data <folder>
```

## Result

66 patients on the provided data. Age is counted in completed years at the first metformin date, and HbA1c must be taken after that day and be above 5.7%.

## Query API (http://127.0.0.1:3000)

- `/count/diagnosis?code=44054006`
- `/count/drug?name=metformin`
- `/count/lab?code=4548-4&above=5.7`

Only counts are returned. A query is refused if the group, or the rest of the patients, is under 10. Unexpected parameters are rejected.

## Data rules

- Exact duplicate rows are rejected and logged in the `rejections` table.
- A stop date that is invalid or before the start date is blanked and logged in `fixes`, keeping the start date.
- Known unit labels are standardised without changing values. Other unexpected units are rejected.
- Patient IDs are replaced using a keyed hash. Names, addresses and ID numbers are never loaded.
- Data, the database and the key are excluded from Git.