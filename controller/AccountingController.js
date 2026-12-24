const { Op, fn, col, literal } = require("sequelize");
const sequelize = require("../config/db");
const Staff = require("../models/Staff");
const {
  AccountingBranch, AccountingPeriod, AccountingEntry, AccountingAuditLog
} = require("../models/Accounting");

const ENTRY_TYPES = new Set([
  "service_work", "staff_commission", "staff_tip", "collection",
  "branch_expense", "shared_overhead", "staff_deduction",
  "staff_tip_payout", "adjustment"
]);
const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const actorId = req => Number.isInteger(Number(req.user && req.user.id)) ? Number(req.user.id) : null;

async function audit(transaction, req, entityType, entityId, action, beforeData, afterData, note) {
  await AccountingAuditLog.create({
    entity_type: entityType, entity_id: entityId, action,
    actor_user_id: actorId(req), before_data: beforeData || null,
    after_data: afterData || null, note: note || null
  }, { transaction });
}

async function findOpenPeriodForDate(date, transaction) {
  return AccountingPeriod.findOne({
    where: { period_start: { [Op.lte]: date }, period_end: { [Op.gte]: date }, status: "open" },
    transaction
  });
}

exports.listBranches = async (req, res) => {
  try {
    const branches = await AccountingBranch.findAll({ where: { is_active: true }, order: [["name", "ASC"]] });
    return res.json({ success: true, data: branches });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to load accounting branches.", error: error.message });
  }
};

exports.listPeriods = async (req, res) => {
  try {
    const where = {};
    if (req.query.status && ["open", "closed"].includes(req.query.status)) where.status = req.query.status;
    const periods = await AccountingPeriod.findAll({ where, order: [["period_start", "DESC"]] });
    return res.json({ success: true, data: periods });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to load accounting periods.", error: error.message });
  }
};

exports.createPeriod = async (req, res) => {
  const { period_start, period_end, notes } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(period_start || "") ||
      !/^\d{4}-\d{2}-\d{2}$/.test(period_end || "") || period_end < period_start) {
    return res.status(400).json({ success: false, message: "Provide valid period_start and period_end dates; end must not precede start." });
  }
  try {
    const overlap = await AccountingPeriod.findOne({
      where: { period_start: { [Op.lte]: period_end }, period_end: { [Op.gte]: period_start } }
    });
    if (overlap) return res.status(409).json({ success: false, message: "This period overlaps an existing accounting period.", period: overlap });
    const period = await sequelize.transaction(async transaction => {
      const created = await AccountingPeriod.create({
        period_start, period_end, notes: notes || null, created_by: actorId(req), status: "open"
      }, { transaction });
      await audit(transaction, req, "accounting_period", created.id, "created", null, created.toJSON());
      return created;
    });
    return res.status(201).json({ success: true, message: "Accounting period created.", data: period });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to create accounting period.", error: error.message });
  }
};

exports.closePeriod = async (req, res) => {
  try {
    const period = await sequelize.transaction(async transaction => {
      const current = await AccountingPeriod.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!current) return null;
      if (current.status === "closed") throw Object.assign(new Error("Accounting period is already closed."), { statusCode: 409 });
      const before = current.toJSON();
      await current.update({ status: "closed", closed_by: actorId(req), closed_at: new Date() }, { transaction });
      await audit(transaction, req, "accounting_period", current.id, "closed", before, current.toJSON());
      return current;
    });
    if (!period) return res.status(404).json({ success: false, message: "Accounting period not found." });
    return res.json({ success: true, message: "Accounting period closed.", data: period });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to close accounting period." });
  }
};

exports.createEntry = async (req, res) => {
  const body = req.body || {};
  const { entry_date, branch_id, staff_id, entry_type, amount, payment_method, description,
    source_system, source_sheet, source_row, source_key } = body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry_date || "") ||
      !Number.isInteger(Number(branch_id)) || Number(branch_id) <= 0 ||
      !ENTRY_TYPES.has(entry_type) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    return res.status(400).json({ success: false, message: "entry_date, valid branch_id, entry_type and a positive amount are required." });
  }
  if (staff_id !== undefined && staff_id !== null && (!Number.isInteger(Number(staff_id)) || Number(staff_id) <= 0)) {
    return res.status(400).json({ success: false, message: "staff_id must be a positive integer." });
  }
  try {
    const entry = await sequelize.transaction(async transaction => {
      const [branch, period] = await Promise.all([
        AccountingBranch.findOne({ where: { id: Number(branch_id), is_active: true }, transaction }),
        findOpenPeriodForDate(entry_date, transaction)
      ]);
      if (!branch) throw Object.assign(new Error("Accounting branch not found or inactive."), { statusCode: 404 });
      if (!period) throw Object.assign(new Error("No open accounting period covers this entry date."), { statusCode: 409 });
      const created = await AccountingEntry.create({
        entry_date, period_id: period.id, branch_id: branch.id,
        staff_id: staff_id ? Number(staff_id) : null, entry_type, amount: money(amount),
        payment_method: payment_method || null, description: description || null,
        status: "draft", source_system: source_system || null,
        source_sheet: source_sheet || null, source_row: source_row || null,
        source_key: source_key || null, recorded_by: actorId(req)
      }, { transaction });
      await audit(transaction, req, "accounting_entry", created.id, "created", null, created.toJSON());
      return created;
    });
    return res.status(201).json({ success: true, message: "Accounting entry saved as draft.", data: entry });
  } catch (error) {
    return res.status(error.statusCode || (error.name === "SequelizeUniqueConstraintError" ? 409 : 500)).json({
      success: false, message: error.name === "SequelizeUniqueConstraintError" ? "This source row has already been imported." : error.message
    });
  }
};

exports.listEntries = async (req, res) => {
  try {
    const where = {};
    for (const key of ["period_id", "branch_id", "staff_id"]) {
      if (req.query[key] !== undefined) {
        if (!/^\d+$/.test(String(req.query[key]))) return res.status(400).json({ success: false, message: key + " must be numeric." });
        where[key] = Number(req.query[key]);
      }
    }
    if (req.query.entry_type) {
      if (!ENTRY_TYPES.has(req.query.entry_type)) return res.status(400).json({ success: false, message: "Invalid entry_type." });
      where.entry_type = req.query.entry_type;
    }
    if (req.query.status && ["draft", "posted", "void"].includes(req.query.status)) where.status = req.query.status;
    if (req.query.from || req.query.to) {
      where.entry_date = {};
      if (req.query.from) where.entry_date[Op.gte] = req.query.from;
      if (req.query.to) where.entry_date[Op.lte] = req.query.to;
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const result = await AccountingEntry.findAndCountAll({
      where, include: [
        { model: AccountingBranch, as: "branch", attributes: ["id", "code", "name"] },
        { model: AccountingPeriod, as: "period", attributes: ["id", "period_start", "period_end", "status"] }
      ],
      order: [["entry_date", "DESC"], ["id", "DESC"]], limit, offset
    });
    return res.json({ success: true, total: result.count, limit, offset, data: result.rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to load accounting entries.", error: error.message });
  }
};

exports.postEntry = async (req, res) => {
  try {
    const entry = await sequelize.transaction(async transaction => {
      const current = await AccountingEntry.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!current) return null;
      if (current.status !== "draft") throw Object.assign(new Error("Only draft entries can be posted."), { statusCode: 409 });
      const period = await AccountingPeriod.findByPk(current.period_id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!period || period.status !== "open") throw Object.assign(new Error("Entries can only be posted in an open accounting period."), { statusCode: 409 });
      if (current.entry_type === "staff_tip_payout") {
        if (!current.staff_id) throw Object.assign(new Error("A staff tip payout must be linked to a staff member."), { statusCode: 409 });
        // Lock the staff row as a per-staff mutex so concurrent payout approvals serialize.
        const staff = await Staff.findByPk(current.staff_id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!staff) throw Object.assign(new Error("The staff member linked to this payout no longer exists."), { statusCode: 409 });
        const balances = await AccountingEntry.findAll({
          where: {
            staff_id: current.staff_id,
            branch_id: current.branch_id,
            status: "posted",
            entry_type: { [Op.in]: ["staff_tip", "staff_tip_payout"] }
          },
          attributes: ["entry_type", [fn("SUM", col("amount")), "total"]],
          group: ["entry_type"],
          raw: true,
          transaction
        });
        const totalsByType = {};
        balances.forEach(row => { totalsByType[row.entry_type] = Number(row.total || 0); });
        const available = money((totalsByType.staff_tip || 0) - (totalsByType.staff_tip_payout || 0));
        if (Number(current.amount) > available) {
          throw Object.assign(new Error(`Payout exceeds available tip balance. Available: ${available.toFixed(2)}.`), { statusCode: 409 });
        }
      }
      const before = current.toJSON();
      await current.update({ status: "posted", approved_by: actorId(req), approved_at: new Date() }, { transaction });
      await audit(transaction, req, "accounting_entry", current.id, "posted", before, current.toJSON());
      return current;
    });
    if (!entry) return res.status(404).json({ success: false, message: "Accounting entry not found." });
    return res.json({ success: true, message: "Accounting entry posted.", data: entry });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

exports.voidEntry = async (req, res) => {
  const reason = String((req.body || {}).reason || "").trim();
  if (reason.length < 5) return res.status(400).json({ success: false, message: "A void reason of at least five characters is required." });
  try {
    const entry = await sequelize.transaction(async transaction => {
      const current = await AccountingEntry.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!current) return null;
      if (current.status !== "posted") throw Object.assign(new Error("Only posted entries can be voided."), { statusCode: 409 });
      const before = current.toJSON();
      await current.update({ status: "void", voided_by: actorId(req), voided_at: new Date(), void_reason: reason }, { transaction });
      await audit(transaction, req, "accounting_entry", current.id, "voided", before, current.toJSON(), reason);
      return current;
    });
    if (!entry) return res.status(404).json({ success: false, message: "Accounting entry not found." });
    return res.json({ success: true, message: "Accounting entry voided; the original record remains in the audit trail.", data: entry });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};


exports.listAuditLogs = async (req, res) => {
  try {
    const where = {};
    for (const key of ["entity_type", "action"]) {
      if (req.query[key]) where[key] = String(req.query[key]).trim().slice(0, 60);
    }
    for (const key of ["entity_id", "actor_user_id"]) {
      if (req.query[key] !== undefined && req.query[key] !== "") {
        if (!/^\\d+$/.test(String(req.query[key]))) {
          return res.status(400).json({ success: false, message: key + " must be a positive integer." });
        }
        where[key] = Number(req.query[key]);
      }
    }
    if (req.query.from || req.query.to) {
      where.createdAt = {};
      if (req.query.from) {
        if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(req.query.from)) return res.status(400).json({ success: false, message: "from must be YYYY-MM-DD." });
        where.createdAt[Op.gte] = new Date(req.query.from + "T00:00:00.000Z");
      }
      if (req.query.to) {
        if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(req.query.to)) return res.status(400).json({ success: false, message: "to must be YYYY-MM-DD." });
        where.createdAt[Op.lt] = new Date(new Date(req.query.to + "T00:00:00.000Z").getTime() + 86400000);
      }
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const result = await AccountingAuditLog.findAndCountAll({
      where,
      attributes: ["id", "entity_type", "entity_id", "action", "actor_user_id", "before_data", "after_data", "note", "createdAt"],
      order: [["createdAt", "DESC"], ["id", "DESC"]],
      limit, offset
    });
    return res.json({ success: true, total: result.count, limit, offset, data: result.rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to load accounting audit history.", error: error.message });
  }
};

exports.getSummary = async (req, res) => {
  try {
    const where = { status: "posted" };
    for (const key of ["period_id", "branch_id"]) {
      if (req.query[key] !== undefined) {
        if (!/^\d+$/.test(String(req.query[key]))) return res.status(400).json({ success: false, message: key + " must be numeric." });
        where[key] = Number(req.query[key]);
      }
    }
    if (req.query.from || req.query.to) {
      where.entry_date = {};
      if (req.query.from) where.entry_date[Op.gte] = req.query.from;
      if (req.query.to) where.entry_date[Op.lte] = req.query.to;
    }
    const rows = await AccountingEntry.findAll({
      where,
      attributes: ["branch_id", "entry_type", [fn("SUM", col("amount")), "total"]],
      include: [{ model: AccountingBranch, as: "branch", attributes: ["id", "code", "name"] }],
      group: ["branch_id", "branch.id", "branch.code", "branch.name", "entry_type"],
      raw: true, nest: true
    });
    const byBranch = {};
    const totals = {};
    rows.forEach(row => {
      const branchId = row.branch_id;
      if (!byBranch[branchId]) byBranch[branchId] = {
        branch: row.branch, gross_work: 0, staff_commission: 0, company_share: 0,
        staff_tips: 0, collections: 0, branch_expenses: 0, shared_overhead: 0,
        staff_deductions: 0, staff_tip_payouts: 0, operating_contribution_before_overhead: 0
      };
      const amount = money(row.total);
      byBranch[branchId][row.entry_type] = amount;
      totals[row.entry_type] = money((totals[row.entry_type] || 0) + amount);
    });
    const branches = Object.values(byBranch).map(item => {
      item.gross_work = money(item.service_work || 0);
      item.staff_commission = money(item.staff_commission || 0);
      item.company_share = money(item.gross_work - item.staff_commission);
      item.staff_tips = money(item.staff_tip || 0);
      item.collections = money(item.collection || 0);
      item.branch_expenses = money(item.branch_expense || 0);
      item.shared_overhead = money(item.shared_overhead || 0);
      item.staff_deductions = money(item.staff_deduction || 0);
      item.staff_tip_payouts = money(item.staff_tip_payout || 0);
      item.operating_contribution_before_overhead = money(item.company_share - item.branch_expenses);
      ["service_work", "staff_commission", "staff_tip", "collection", "branch_expense", "staff_tip_payout", "staff_deduction"].forEach(k => delete item[k]);
      return item;
    });
    const gross = money(totals.service_work || 0);
    const commission = money(totals.staff_commission || 0);
    const share = money(gross - commission);
    const expenses = money(totals.branch_expense || 0);
    const overhead = money(totals.shared_overhead || 0);
    return res.json({
      success: true,
      basis: "Posted entries only. Tips, collections and staff deductions are reported separately and are not included in company share.",
      totals: {
        gross_work: gross, staff_commission: commission, company_share: share,
        staff_tips: money(totals.staff_tip || 0), collections: money(totals.collection || 0),
        collection_variance: money((totals.collection || 0) - share),
        branch_expenses: expenses, shared_overhead: overhead,
        operating_profit: money(share - expenses - overhead),
        staff_deductions: money(totals.staff_deduction || 0),
        staff_tip_payouts: money(totals.staff_tip_payout || 0)
      },
      branches
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to calculate accounting summary.", error: error.message });
  }
};
