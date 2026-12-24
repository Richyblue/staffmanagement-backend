# Phase 8 — Workbook parsing and reconciliation

## Delivered
- Corrected the weekly P&L parser to match the source worksheet's actual layout: heading row, header row, then Lekki/Surulere/VGC rows.
- Recognizes the first weekly section as Week One even though its heading is "WEEKLY BRANCH WORK FORCE TO DETERMAINE PROFIT AND LOST".
- Keeps Week Three sections with blank numeric cells blank; they are not converted to zero.
- Preserves source sheet, row and cell references.
- Adds Excel serial-date handling to the daily parser.
- Adds a pure reconciliation service and includes its output in the workbook preview API.

## Reconciliation rules
- Expected company share = gross work − staff commission, exactly once.
- BALANCE is a cross-check only; it is not an additional income entry.
- Collection variance = transaction received − expected company share; it is a reconciliation difference, not profit.
- Tips remain separate from company share.
- Summary EXP is identified as summary-only and is not added to detailed expense schedules.
- Staff deductions remain outside company income and require staff/classification review.
- Customer inflow worksheets remain excluded from the monetary ledger.

## API
Existing admin-protected endpoint:
- `POST /api/v1/accounting/workbook/preview`

The response now includes `reconciliation.daily`, `reconciliation.weekly`, `reconciliation.issues`, and explicit control flags.

## Intentionally not enabled
No draft-import/commit endpoint is enabled in this phase. The source workbook has no explicit calendar dates for the weekly P&L blocks, staff tips are not allocated to individual staff, staff names are not mapped to Staff Management IDs, and detailed expense schedules contain unresolved classification/reconciliation questions. Creating ledger drafts from these aggregates without those mappings would create misleading accounting records.

## Validation status
The source XLSX structure was inspected directly. The parser changes and API/UI wiring were committed to the existing development branch. Automated Node tests, live Google Sheets preview, frontend build, database migration and deployment have not been run in this environment. Treat this as committed code, not verified production behavior.
