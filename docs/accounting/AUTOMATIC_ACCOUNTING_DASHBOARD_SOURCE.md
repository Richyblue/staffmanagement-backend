# Automatic Accounting Dashboard Source Integration

Branch: `development/security-foundation`

## Behaviour

When an administrator opens the Accounting Dashboard, the frontend requests:
`GET /api/v1/accounting/workbook/auto-analysis`

The backend:
1. Finds Google integrations belonging to the authenticated administrator.
2. Finds spreadsheet connections belonging to those integrations.
3. Loads their saved worksheet imports.
4. Parses each workbook using the dedicated accounting layouts and generic header-alias detector.
5. Aggregates detected records and runs the workbook reconciliation checks.
6. Returns workbook/worksheet counts, detection metadata, issues, ignored worksheets and daily/weekly reconciliation.

The endpoint is read-only. It does not create, post, or modify accounting ledger entries.

## Dashboard presentation

The Accounting Dashboard now shows:
- Imported workbooks and their latest saved import timestamps.
- Worksheet count and detected record count.
- Worksheet detection method and confidence label.
- Weekly source-workbook reconciliation with gross work, commission, expected company share and collection variance.
- Reconciliation issue count and warnings.

The existing official accounting KPIs continue to use posted ledger entries only. Source workbook figures are displayed in a separate section to avoid double-counting source records and posted ledger entries.

## Access control

The endpoint is mounted under the existing Accounting router, which applies authentication and administrator authorization. Data selection is scoped through the authenticated user's GoogleIntegration records and their spreadsheet connections.

## Important limits

- This reads saved imports; it does not silently refresh Google Sheets from Google's servers.
- To analyse the newest spreadsheet values, the Google Sheets import/sync process must first save the latest worksheet copies.
- If no imports exist, the dashboard provides a link to Google Sheets Integrations.
- Parser confidence is heuristic, not a statistical accuracy guarantee.
- Unknown worksheets and ambiguous values remain excluded or flagged.
- This feature does not automatically post entries. Draft import and approval remain separate controls.
- The weekly source analysis may overlap with daily totals in the same workbook; do not add daily and weekly figures together.
- Source workbook totals are not official ledger balances and are not represented as audited profit.

## Verification status

Backend controller, route and frontend dashboard changes are committed and fetched back from GitHub. No production build, runtime/API integration test, database migration, or live deployment test has been performed yet.
