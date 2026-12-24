const { Op, fn, col } = require("sequelize");
const Staff = require("../models/Staff");
const { AccountingEntry, AccountingBranch } = require("../models/Accounting");

const clean = value => String(value || "").trim();
const staffName = staff => [staff.first_name, staff.last_name].filter(Boolean).join(" ").trim();

exports.listAccountingStaff = async (req, res) => {
  try {
    const search = clean(req.query.search);
    const where = {};
    if (search) {
      where[Op.or] = [
        { first_name: { [Op.like]: `%${search}%` } },
        { last_name: { [Op.like]: `%${search}%` } },
        { employee_code: { [Op.like]: `%${search}%` } }
      ];
    }
    const rows = await Staff.findAll({
      where,
      attributes: ["id", "employee_code", "first_name", "last_name", "role", "status", "is_terminated", "is_suspended"],
      order: [["first_name", "ASC"], ["last_name", "ASC"]],
      limit: Math.min(Math.max(Number(req.query.limit) || 100, 1), 250)
    });
    return res.json({
      success: true,
      data: rows.map(staff => ({
        id: staff.id,
        employee_code: staff.employee_code || null,
        name: staffName(staff),
        role: staff.role || null,
        status: staff.status,
        is_terminated: staff.is_terminated,
        is_suspended: staff.is_suspended
      }))
    });
  } catch (error) {
    console.error("Accounting staff lookup failed:", error);
    return res.status(500).json({ success: false, message: "Unable to load staff directory." });
  }
};

exports.getStaffTipBalances = async (req, res) => {
  try {
    const where = { status: "posted", entry_type: { [Op.in]: ["staff_tip", "staff_tip_payout"] }, staff_id: { [Op.ne]: null } };
    if (req.query.branch_id) {
      if (!/^\d+$/.test(String(req.query.branch_id))) return res.status(400).json({ success: false, message: "branch_id must be numeric." });
      where.branch_id = Number(req.query.branch_id);
    }
    if (req.query.from || req.query.to) {
      where.entry_date = {};
      if (req.query.from) where.entry_date[Op.gte] = req.query.from;
      if (req.query.to) where.entry_date[Op.lte] = req.query.to;
    }
    const rows = await AccountingEntry.findAll({
      where,
      attributes: ["staff_id", "branch_id", "entry_type", [fn("SUM", col("amount")), "amount"]],
      include: [{ model: AccountingBranch, as: "branch", attributes: ["id", "name"] }],
      group: ["staff_id", "branch_id", "entry_type", "branch.id", "branch.name"],
      raw: true,
      nest: true
    });
    const staffIds = [...new Set(rows.map(row => row.staff_id))];
    const staff = await Staff.findAll({
      where: { id: { [Op.in]: staffIds.length ? staffIds : [0] } },
      attributes: ["id", "employee_code", "first_name", "last_name"]
    });
    const names = new Map(staff.map(person => [person.id, {
      name: staffName(person), employee_code: person.employee_code || null
    }]));
    const balances = new Map();
    for (const row of rows) {
      const key = String(row.staff_id) + ":" + String(row.branch_id);
      if (!balances.has(key)) balances.set(key, {
        staff_id: row.staff_id, ...(names.get(row.staff_id) || { name: "Unknown staff" }),
        branch: row.branch, tips_posted: 0, tips_paid: 0, tip_payable: 0
      });
      const item = balances.get(key);
      const amount = Number(row.amount || 0);
      if (row.entry_type === "staff_tip") item.tips_posted += amount;
      if (row.entry_type === "staff_tip_payout") item.tips_paid += amount;
    }
    const data = [...balances.values()].map(item => ({
      ...item,
      tips_posted: Number(item.tips_posted.toFixed(2)),
      tips_paid: Number(item.tips_paid.toFixed(2)),
      tip_payable: Number((item.tips_posted - item.tips_paid).toFixed(2))
    }));
    return res.json({
      success: true,
      basis: "Posted staff_tip entries less posted staff_tip_payout entries. Draft entries are excluded. Branch-level unallocated tips are not assigned to staff.",
      data
    });
  } catch (error) {
    console.error("Accounting staff tip balance failed:", error);
    return res.status(500).json({ success: false, message: "Unable to calculate staff tip balances." });
  }
};
