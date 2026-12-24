const { Op, fn, col } = require("sequelize");
const sequelize = require("../config/db");
const Staff = require("../models/Staff");
const {
  AccountingEntry, AccountingBranch, AccountingPeriod, AccountingAuditLog
} = require("../models/Accounting");

const actorId = req => Number.isInteger(Number(req.user && req.user.id)) ? Number(req.user.id) : null;
const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "");
const writeAudit = async (transaction, req, entry, action, note) => {
  await AccountingAuditLog.create({
    entity_type: "accounting_entry", entity_id: entry.id, action,
    actor_user_id: actorId(req), before_data: null,
    after_data: entry.toJSON(), note: note || null
  }, { transaction });
};

async function createStaffTipEntry(req, res, entryType) {
  const body = req.body || {};
  const staffId = Number(body.staff_id);
  const branchId = Number(body.branch_id);
  const amount = Number(body.amount);
  const entryDate = body.entry_date;
  const description = String(body.description || "").trim();
  if (!Number.isInteger(staffId) || staffId <= 0 ||
      !Number.isInteger(branchId) || branchId <= 0 ||
      !validDate(entryDate) || !Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ success: false, message: "A valid staff_id, branch_id, entry_date and positive amount are required." });
  }
  if (entryType === "staff_tip_payout" && !description) {
    return res.status(400).json({ success: false, message: "Provide a payout reason or reference." });
  }
  try {
    const entry = await sequelize.transaction(async transaction => {
      const [staff, branch, period] = await Promise.all([
        Staff.findByPk(staffId, { transaction }),
        AccountingBranch.findOne({ where: { id: branchId, is_active: true }, transaction }),
        AccountingPeriod.findOne({
          where: { period_start: { [Op.lte]: entryDate }, period_end: { [Op.gte]: entryDate }, status: "open" },
          transaction
        })
      ]);
      if (!staff) throw Object.assign(new Error("Staff member not found."), { statusCode: 404 });
      if (!branch) throw Object.assign(new Error("Branch not found or inactive."), { statusCode: 404 });
      if (!period) throw Object.assign(new Error("No open accounting period covers this date."), { statusCode: 409 });

      if (entryType === "staff_tip") {
        // Lock the branch as a mutex so simultaneous allocations cannot over-allocate its pool.
        await AccountingBranch.findByPk(branch.id, { transaction, lock: transaction.LOCK.UPDATE });
        const poolRows = await AccountingEntry.findAll({
          where: { branch_id: branch.id, staff_id: null, entry_type: "staff_tip", status: "posted" },
          attributes: [[fn("SUM", col("amount")), "total"]], raw: true, transaction
        });
        const allocatedRows = await AccountingEntry.findAll({
          where: { branch_id: branch.id, staff_id: { [Op.ne]: null }, entry_type: "staff_tip", status: { [Op.in]: ["draft", "posted"] } },
          attributes: [[fn("SUM", col("amount")), "total"]], raw: true, transaction
        });
        const poolTotal = Number(poolRows[0] && poolRows[0].total || 0);
        const allocatedTotal = Number(allocatedRows[0] && allocatedRows[0].total || 0);
        const availablePool = money(poolTotal - allocatedTotal);
        if (amount > availablePool) {
          throw Object.assign(new Error(`Allocation exceeds the branch's available unallocated tip pool. Available: ${availablePool.toFixed(2)}.`), { statusCode: 409 });
        }
      }

      const created = await AccountingEntry.create({
        entry_date: entryDate, period_id: period.id, branch_id: branch.id,
        staff_id: staff.id, entry_type: entryType, amount: money(amount),
        description, status: "draft", recorded_by: actorId(req)
      }, { transaction });
      await writeAudit(transaction, req, created, entryType === "staff_tip" ? "tip_allocation_draft_created" : "tip_payout_draft_created", description);
      return created;
    });
    return res.status(201).json({
      success: true,
      message: entryType === "staff_tip" ? "Tip allocation saved as a draft for approval." : "Tip payout request saved as a draft for approval.",
      data: entry
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to save tip record." });
  }
}

exports.createTipAllocation = (req, res) => createStaffTipEntry(req, res, "staff_tip");
exports.requestTipPayout = (req, res) => createStaffTipEntry(req, res, "staff_tip_payout");

exports.getUnallocatedTipPool = async (req, res) => {
  try {
    const where = { status: "posted", entry_type: "staff_tip", staff_id: null };
    if (req.query.branch_id) {
      if (!/^\\d+$/.test(String(req.query.branch_id))) return res.status(400).json({ success: false, message: "branch_id must be numeric." });
      where.branch_id = Number(req.query.branch_id);
    }
    if (req.query.from || req.query.to) {
      where.entry_date = {};
      if (req.query.from) where.entry_date[Op.gte] = req.query.from;
      if (req.query.to) where.entry_date[Op.lte] = req.query.to;
    }

    // Aggregate entries separately from branch metadata. This avoids fragile
    // GROUP BY + eager-loaded association behavior across MySQL configurations.
    const rows = await AccountingEntry.findAll({
      where,
      attributes: ["branch_id", [fn("SUM", col("amount")), "amount"], [fn("COUNT", col("id")), "entry_count"]],
      group: ["branch_id"],
      raw: true
    });
    const branchIds = rows.map(row => Number(row.branch_id)).filter(Number.isInteger);
    const branches = branchIds.length
      ? await AccountingBranch.findAll({ where: { id: { [Op.in]: branchIds } }, attributes: ["id", "name"], raw: true })
      : [];
    const branchMap = new Map(branches.map(branch => [Number(branch.id), branch]));
    const data = rows.map(row => ({
      branch: branchMap.get(Number(row.branch_id)) || { id: Number(row.branch_id), name: "Unknown branch" },
      amount: money(row.amount),
      entry_count: Number(row.entry_count || 0)
    }));
    return res.json({
      success: true,
      basis: "Posted branch-level staff_tip entries without a staff_id. These amounts remain unallocated and are not company revenue.",
      data
    });
  } catch (error) {
    console.error("Accounting unallocated staff tip pool failed:", error);
    return res.status(500).json({ success: false, message: "Unable to load unallocated tip pool." });
  }
};
