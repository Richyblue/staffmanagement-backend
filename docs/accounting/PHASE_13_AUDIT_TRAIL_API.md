# Phase 13 — Accounting Audit Trail API

Adds a read-only, administrator-protected audit history endpoint backed by the existing accounting_audit_logs table.

GET /api/v1/accounting/audit-logs supports entity_type, entity_id, action, actor_user_id, from, to, limit (1–200) and offset. Results are newest first and include actor ID, action, entity, note, before_data, after_data and createdAt. The endpoint does not permit mutation or deletion of audit records.

Existing write operations already record creation, posting, voiding, tip allocation/payout request and period closure actions. Historical actions predating audit instrumentation are not reconstructed.
