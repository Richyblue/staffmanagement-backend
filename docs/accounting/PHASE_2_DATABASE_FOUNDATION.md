# Accounting module — Phase 2 database foundation

Target branch: `development/security-foundation`

## What this phase adds
- Canonical branch records, initially seeded with Lekki, Surulere and VGC.
- Open/closed accounting periods.
- Traceable accounting entries linked to a period, branch and (where applicable) an existing `allstaff.id`.
- Audit-log storage for later approval, posting and reversal workflows.
- Sequelize model definitions for the new tables.

## Deliberate rollout safety
The current backend starts with `sequelize.sync()`. The accounting models are therefore **not imported by `models/index.js`** in this phase. This prevents a deployment from silently creating accounting tables before the database has been backed up and the migration reviewed. The SQL migration is manual and additive; it does not alter or delete existing staff, expense, Google Sheets or other application tables.

## Apply migration
1. Take a verified MySQL backup.
2. Confirm the existing staff table is named `allstaff` and its primary key is an integer `id` (the current Sequelize Staff model uses the default integer primary key).
3. Review `migrations/accounting/002_accounting_foundation.sql` against the live MySQL version and schema.
4. Run the SQL once against the intended database.
5. Verify the four tables exist and the three branch seed rows are present.
6. Do not import the models into the live sync path until a later phase introduces a controlled migration/deployment gate.

## Accounting rules represented by this schema
- `service_work` is gross recorded work.
- `staff_commission` is staff commission; company share is derived as service work less commission.
- `staff_tip` is a staff entitlement and is excluded from company share/revenue.
- `staff_tip_payout` records settlement of a tip entitlement, not a second expense against company share.
- `collection` is actual verified receipts and is reconciled separately against company share.
- `branch_expense` and `shared_overhead` are separate cost classes.
- `staff_deduction` is separately classified and is not automatically company income.
- BALANCE/company share is a calculation, not a stored transaction. Commission must not be deducted twice.
- Entries are stored as non-negative amounts; direction/meaning comes from `entry_type`.
- Source sheet, row and source key preserve traceability and support idempotent imports.

## Not included in Phase 2
No existing spreadsheet rows are imported, no accounting totals are asserted, no live API routes are mounted, and no frontend screens are changed. Those belong to later phases after the schema is deployed and validated.
