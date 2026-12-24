# Phase 6 — Dedicated workbook parsing and reconciliation

## Parser module
`services/accountingWorkbookParser.js` parses the named worksheets from the Exclusive Account Rep workbook without rewriting the source rows.

Supported worksheets:
- `DAILY WORK FORCE`: finds each date block and reads Barbing, Spa and Stylist by branch. It emits gross work and staff commission as separate monetary components. BALANCE is emitted as a reconciliation-only informational component, never as an additional revenue entry.
- `WEEKLY BRANCH PRO&LOST`: detects Week One/Two/Three/Four P&L blocks and extracts branch work, commission, optional tips, balance, transaction received and summary expense.
- `Staff  dedution`: extracts branch, staff name, the two period headings and numeric deductions. These are classified as staff deductions, not company income.
- Customer-inflow worksheets are explicitly excluded from the monetary ledger.

## Traceability
Every parsed record includes source_sheet, source_row and source_cell. The parser preserves the original source-row coordinates (1-based row number) and does not mutate source arrays.

## Reconciliation controls
- Missing TIP columns are reported as unknown, not zero.
- Blank values are omitted, not converted to zero.
- BALANCE is marked reconciliation_only because it is derived from work less commission and must not be added again.
- Weekly summary EXP is flagged as requiring comparison with the detailed expense schedule.
- Empty weekly blocks are reported.
- Customer counts never become monetary ledger entries.

## Current limitations
- This module is a parser foundation and is not wired to a commit endpoint in this phase.
- Period headings are retained as labels; no dates are invented from week labels.
- Staff names are retained as source text; no automatic staff-ID matching is attempted.
- Detailed weekly expense schedules and shared/personal expenses remain separate reconciliation work.
- The daily parser reads the repeating date/department/branch/work/commission/balance block layout. It does not import transaction-to-company-account rows or free-form EXC adjustments.
- Parsed records must be reviewed and mapped to actual accounting periods/branches before draft ledger creation.
