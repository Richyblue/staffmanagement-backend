# Phase 5 — Spreadsheet-to-ledger import

## What was added
- `controller/AccountingImportController.js`
- `router/AccountingRouter.js` additions:
  - `POST /api/v1/accounting/import/preview`
  - `POST /api/v1/accounting/import/commit`

Frontend:
- `src/pages/AccountingImport.js`
- `src/App.js` protected route `/accounting/import`
- `src/pages/Accounting.js` link to spreadsheet import.

## Workflow
1. Select a previously saved Google Sheets worksheet.
2. Map the date, branch and amount columns; select the accounting entry type. Staff ID, payment method and description are optional.
3. Preview validates each row against active branches, positive amounts, date parsing and an open accounting period.
4. Commit is blocked if any nonblank row is invalid.
5. Successful imports create draft ledger entries only. An administrator must separately review and post them.

## Controls
- The original Google Sheets snapshot is read only and is not modified.
- The header row configured on the Google Sheets connection is excluded from ledger rows.
- Source sheet and original row number are retained.
- Source keys make repeat imports idempotency-protected; duplicate source rows are rejected.
- The API verifies that the requesting administrator owns the Google Sheets connection.
- Every imported draft creates an audit-log record.
- Tips, commissions, collections and expenses are not auto-derived from one another. The administrator explicitly selects the entry type and amount column.

## Current limitations
- This importer maps one worksheet to one accounting entry type per import operation. Complex daily-workforce layouts with repeated department/branch blocks, weekly P&L blocks with multiple financial measures, and staff deduction schedules require dedicated worksheet-specific parsers and reconciliation rules.
- Date strings in day/month/year format are interpreted as DD/MM/YYYY. ISO dates and Google Sheets numeric date serials are supported.
- The optional staff column expects the numeric Staff Management database ID, not a staff name.
- The preview endpoint returns at most 500 displayed rows; all validated rows are considered during commit.
- No production import was run, no financial records were posted, and no live DB migration/deployment was performed.
- The Phase 2 accounting SQL migration and Phase 3 API deployment remain prerequisites.
