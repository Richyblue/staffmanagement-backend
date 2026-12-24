# Phase 11 — Tip allocation and payout controls

## Endpoints
- `GET /api/v1/accounting/staff-tips/unallocated?branch_id=&from=&to=`
- `POST /api/v1/accounting/staff-tips/allocations`
- `POST /api/v1/accounting/staff-tips/payout-requests`

Both POST endpoints require `staff_id`, `branch_id`, `entry_date` (YYYY-MM-DD), and a positive `amount`. Payout requests additionally require a reason/reference in `description`.

## Workflow
1. A posted branch-level `staff_tip` with no staff_id remains in the unallocated pool.
2. An administrator records an individual allocation as a draft `staff_tip` entry.
3. An administrator records a payout request as a draft `staff_tip_payout` entry.
4. Existing `POST /api/v1/accounting/entries/:id/post` is the approval action.
5. When approving a payout, the backend locks the staff record and checks posted tips less posted payouts for that staff member and branch. A payout above the available balance is rejected with HTTP 409.

## Accounting controls
- Tip allocations and payout requests do not affect company share or company revenue.
- Draft entries do not affect payable balances.
- Payouts become actual recorded payouts only after posting/approval.
- All creation and posting actions use the existing accounting audit log.
- Allocation is an explicit administrator action; no automatic equal split or guessed staff allocation is performed.

## Limitations / verification
- The unallocated pool reports posted branch-level tips; allocation is a manually entered staff entitlement, not an automatic transfer of the source row. The original source entry remains unchanged for traceability.
- This phase does not provide a dedicated frontend page or a separate approver role; it uses the existing administrator-only posting control.
- No schema migration was needed because `staff_tip`, `staff_tip_payout`, `staff_id`, draft/post status and audit columns already exist.
- No runtime/database integration tests or deployment were performed in this phase.
