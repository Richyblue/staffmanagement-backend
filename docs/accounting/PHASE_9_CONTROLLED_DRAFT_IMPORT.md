# Phase 9 — Controlled daily workbook draft import

## Delivered
- Admin-only endpoint: `POST /api/v1/accounting/workbook/commit-drafts`.
- Preview now marks eligible records as `eligible_draft` and returns a deterministic SHA-256 source key.
- Admin selects individual source rows in the Workbook Reconciliation UI.
- Backend re-parses the saved workbook at commit time and independently verifies each submitted source key.
- Selected rows are inserted atomically as draft entries, with audit records and original sheet/row/cell traceability.
- Unique source-system/source-key constraint provides duplicate protection.

## Eligible rows
Only positive, dated daily `service_work` and `staff_commission` rows are eligible, and only when:
- The source branch matches an active accounting branch.
- The entry date is covered by an open accounting period.
- The record is not reconciliation-only.

Daily commission is imported as a branch/department aggregate with no staff_id. It is not falsely attributed to an individual staff member.

## Excluded
Weekly P&L aggregates have no reliable explicit calendar dates in the source workbook. Tips are not individually allocated. Collections are not cash-verified. Expense schedules and personal expense classification remain unresolved. BALANCE is reconciliation-only. Staff deductions are not company income. These records cannot be selected for draft import.

## Safety
- Route inherits the accounting router's authentication and administrator middleware.
- Batch size is limited to 500 source keys.
- Duplicate submitted keys are rejected.
- All selected rows are revalidated on the server.
- All inserts and audit records share one database transaction.
- Entries are created with status `draft`; this endpoint never posts entries.

## Source parser correction
The daily workforce parser now reads the date and department labels from the same row, branch labels from the next row, followed by work, commission and balance rows. This matches the original workbook layout (e.g. 5 January 2026 starts on Excel row 2).

## Prerequisites and verification
The Phase 2 SQL migration must already be applied to the target database, and the Google Sheets integration must have saved worksheet snapshots. No migration or deployment was run. GitHub files were re-fetched after commits. No live DB/API test, automated test suite, frontend build or production deployment has been executed in this phase.
