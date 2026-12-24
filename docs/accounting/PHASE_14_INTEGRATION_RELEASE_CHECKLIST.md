# Phase 14 — Accounting Integration and Release Checklist

Branch: `development/security-foundation`

Repositories:
- Backend: `Richyblue/staffmanagement-backend`
- Frontend: `Richyblue/staffManagement`

## Source-level integration review

Reviewed the accounting route registration, API mount, staff directory response, staff-tip request payloads, frontend route declarations, and accounting migration/model definitions.

A malformed literal backslash-n separator was found in the frontend `src/App.js` between the spreadsheet route and accounting routes. It was corrected in commit `392a848676782b944222df356b136e62141ed429`.

The updated frontend file was fetched back from GitHub. The five accounting routes are present:
- `/accounting`
- `/accounting/import`
- `/accounting/workbook-review`
- `/accounting/staff-tips`
- `/accounting/audit-trail`

The staff directory endpoint returns `id`, `name`, and `employee_code`, matching the staff tips selector. The staff tip allocation and payout form sends `staff_id`, `branch_id`, `entry_date`, `amount`, and `description`, matching the backend controller contract. Draft entries are not included in posted staff tip balances.

## Release blockers / required verification

This phase is a source-level review only. The following have NOT been performed and must not be treated as passed:

1. Frontend dependency installation or CRA production build.
2. Backend dependency installation, server boot, or live API tests.
3. Database migration execution or schema verification.
4. Browser-based role/permission and workflow testing.
5. Production deployment or live smoke tests.

## Safe rollout sequence

1. Take and verify a restorable backup of the production MySQL database.
2. Review and apply `migrations/accounting/002_accounting_foundation.sql` manually in the intended database. Do not rely on `sequelize.sync()` to create accounting tables.
3. Verify the four accounting tables and branch seed rows exist, and verify the `allstaff(id)` foreign key is compatible with the live schema.
4. Run the frontend production build and backend startup checks in the project environments; resolve all errors before deployment.
5. Deploy backend and frontend to staging or a controlled environment.
6. Test administrator access and non-admin denial for all accounting endpoints.
7. Test period creation/closure, draft creation, posting, voiding, workbook preview/import, audit history, tip allocation, payout approval, and rejection of over-allocation/over-payment.
8. Reconcile a small, known sample against source records. Confirm tips remain staff entitlements, commission is deducted only once, collections are not treated as profit, and staff deductions are separately classified.
9. Deploy to production only after the above checks pass; then perform read-only smoke tests and reconcile opening balances.

## Accounting policy controls to preserve

- Company share = gross service work less staff commission.
- Tips are staff entitlements, not company revenue.
- Collections are verified receipts; collection variance is a reconciliation difference, not automatically profit.
- Branch contribution = company share less direct branch expenses.
- Shared overheads are allocated separately.
- Draft and void entries are excluded from posted financial summaries.
- Never deduct commission twice.

## Current status

Source-level route and payload review: completed, with one frontend syntax issue fixed.

Build, database migration, runtime/API, browser, staging, and production verification: pending.
