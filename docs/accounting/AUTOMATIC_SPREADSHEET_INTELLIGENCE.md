# Automatic Spreadsheet Intelligence — Implementation Note

Branch: `development/security-foundation`

## What changed

The accounting workbook parser now has a conservative header-alias detection path for worksheets that do not match the existing dedicated layouts.

It scans the first 30 rows for recognisable headings such as:
- Date / transaction date / work date
- Branch / outlet / location
- Department and staff
- Gross work / sales
- Commission
- Tips
- Company share / BALANCE
- Collections / amount received
- Expenses
- Amount and transaction type

When a suitable header row is found, it reads the identified columns regardless of their positions, preserves worksheet/row/cell references, carries branch labels down through blank grouped rows, and reports the detection method, recognised fields, record count and confidence level.

The workbook review page now automatically analyses the initially selected saved Google Sheets workbook and re-runs analysis when another workbook is selected. It displays per-worksheet detection metadata. The Accounting dashboard labels this workflow as Automatic spreadsheet analysis.

## Safety and accounting treatment

- Detection is analysis only; it does not create or post ledger entries.
- Existing dedicated parsers remain in place for known source workbook layouts.
- Company share / BALANCE is marked reconciliation-only.
- Expense summary rows remain reconciliation-only.
- Tips, collections and deductions are not converted into company revenue.
- Generic transaction-type classification is limited to recognised labels.
- Rows without reliable dates or branches receive warnings and are not eligible for automatic daily ledger import.
- Draft import remains separately controlled by administrator selection and existing backend validation.

## Limitations

This is deterministic header recognition, not an unrestricted AI model. It recognises common aliases and tabular layouts; it does not reliably interpret merged cells, arbitrary prose, complex pivot tables, scanned images, or every multi-level cross-tab format. Unrecognised sheets remain visible as excluded with an explanation. Confidence labels are heuristic and must not be treated as a statistical accuracy guarantee.

The current saved Google Sheets import is still the source acquisition path. Direct Excel file upload and automatic background ingestion of every new workbook have not been added in this change.

## Verification status

Changes are committed to the existing repositories. A frontend production build, backend runtime tests, API integration tests and live Vercel/Render deployment verification have not yet been run. Do not treat this feature as production-validated until those checks pass.
