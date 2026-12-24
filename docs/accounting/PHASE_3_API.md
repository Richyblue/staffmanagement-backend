# Accounting API — Phase 3

All routes are mounted under `/api/v1` and require the existing JWT Bearer authentication plus the existing `Admin` role.

## Endpoints
- `GET /accounting/branches`
- `GET /accounting/periods?status=open|closed`
- `POST /accounting/periods` body: `{ "period_start":"YYYY-MM-DD", "period_end":"YYYY-MM-DD", "notes":"optional" }`
- `POST /accounting/periods/:id/close`
- `GET /accounting/entries` filters: `period_id, branch_id, staff_id, entry_type, status, from, to, limit, offset`
- `POST /accounting/entries` body: `entry_date, branch_id, entry_type, amount` plus optional `staff_id, payment_method, description, source_system, source_sheet, source_row, source_key`
- `POST /accounting/entries/:id/post`
- `POST /accounting/entries/:id/void` body: `{ "reason":"..." }`
- `GET /accounting/reports/summary` filters: `period_id, branch_id, from, to`

## Workflow and controls
1. Create a date-bounded accounting period. Overlapping periods are rejected.
2. Create entries only against an open period and active branch. New entries are drafts.
3. Admin posts a draft. Posted entries are included in reports.
4. Admin voids a posted entry with a mandatory reason. The original row remains; audit log records before/after values.
5. Closed periods reject new entries and posting.

## Report calculation
- Gross work = posted `service_work`.
- Staff commission = posted `staff_commission`.
- Company share = gross work less commission.
- Tips and tip payouts are shown separately and excluded from company share.
- Collections are shown separately. Collection variance = collections less company share.
- Operating profit = company share less branch expenses less shared overhead.
- Staff deductions are separately reported and do not inflate company share.

All monetary inputs must be positive; amounts are stored as DECIMAL. The API reports posted entries only. This is a foundational API and does not yet include bulk spreadsheet import or staff-level commission/payroll statements.
