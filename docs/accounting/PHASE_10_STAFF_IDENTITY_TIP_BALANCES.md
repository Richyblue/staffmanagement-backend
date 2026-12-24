# Phase 10 — Staff identity foundation and tip balances

## Implemented
- Admin-only staff directory endpoint backed by the existing `allstaff` model.
- Search supports first name, last name and employee code.
- Responses expose only staff ID, employee code, display name, role and operational status fields. Sensitive identity and bank fields are not returned.
- Staff tip balance report groups posted `staff_tip` and `staff_tip_payout` entries by staff and branch.
- Payable = posted staff tips − posted staff tip payouts. Draft entries are excluded.

## Endpoints
- `GET /api/v1/accounting/staff?search=&limit=100`
- `GET /api/v1/accounting/staff-tips/balances?branch_id=&from=&to=`

## Controls and limitations
- Both endpoints inherit the accounting router's existing authentication and administrator middleware.
- A staff name alone is not a reliable identity key. Future source-name mapping must resolve to a stable staff ID and remain manual when ambiguous.
- Existing daily workbook commission figures are department/branch aggregates, not employee-level commissions; this phase does not allocate them to individuals.
- Weekly workbook tips are branch-level aggregates. They are not automatically assigned to staff and do not appear in this per-staff balance report until explicitly allocated as staff-linked ledger entries.
- This phase adds no database tables or migrations. It does not create, post, or pay tip entries.
- Runtime API, database, and frontend verification remain outstanding.
