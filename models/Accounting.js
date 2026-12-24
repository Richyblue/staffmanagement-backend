const DataTypes = require("sequelize");
const sequelize = require("../config/db");

// Phase 2 accounting models. These are deliberately not imported by models/index.js
// yet: server.js currently runs sequelize.sync(), and accounting schema rollout
// must happen only through the reviewed additive SQL migration.
const AccountingBranch = sequelize.define("AccountingBranch", {
  code: { type: DataTypes.STRING(32), allowNull: false, unique: true },
  name: { type: DataTypes.STRING(120), allowNull: false, unique: true },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }
}, { tableName: "accounting_branches" });

const AccountingPeriod = sequelize.define("AccountingPeriod", {
  period_start: { type: DataTypes.DATEONLY, allowNull: false },
  period_end: { type: DataTypes.DATEONLY, allowNull: false },
  status: { type: DataTypes.ENUM("open", "closed"), allowNull: false, defaultValue: "open" },
  notes: { type: DataTypes.TEXT, allowNull: true },
  created_by: { type: DataTypes.INTEGER, allowNull: true },
  closed_by: { type: DataTypes.INTEGER, allowNull: true },
  closed_at: { type: DataTypes.DATE, allowNull: true }
}, {
  tableName: "accounting_periods",
  validate: {
    validPeriodRange() {
      if (this.period_start && this.period_end && this.period_end < this.period_start) {
        throw new Error("Accounting period end date cannot be before its start date.");
      }
    }
  }
});

const AccountingEntry = sequelize.define("AccountingEntry", {
  entry_date: { type: DataTypes.DATEONLY, allowNull: false },
  period_id: { type: DataTypes.INTEGER, allowNull: false },
  branch_id: { type: DataTypes.INTEGER, allowNull: false },
  staff_id: { type: DataTypes.INTEGER, allowNull: true },
  entry_type: {
    type: DataTypes.ENUM(
      "service_work", "staff_commission", "staff_tip", "collection",
      "branch_expense", "shared_overhead", "staff_deduction",
      "staff_tip_payout", "adjustment"
    ),
    allowNull: false
  },
  amount: {
    type: DataTypes.DECIMAL(15, 2),
    allowNull: false,
    validate: { min: 0 }
  },
  payment_method: { type: DataTypes.STRING(40), allowNull: true },
  description: { type: DataTypes.TEXT, allowNull: true },
  status: {
    type: DataTypes.ENUM("draft", "posted", "void"),
    allowNull: false,
    defaultValue: "draft"
  },
  source_system: { type: DataTypes.STRING(40), allowNull: true },
  source_sheet: { type: DataTypes.STRING(120), allowNull: true },
  source_row: { type: DataTypes.INTEGER, allowNull: true },
  source_key: { type: DataTypes.STRING(190), allowNull: true },
  recorded_by: { type: DataTypes.INTEGER, allowNull: true },
  approved_by: { type: DataTypes.INTEGER, allowNull: true },
  approved_at: { type: DataTypes.DATE, allowNull: true },
  voided_by: { type: DataTypes.INTEGER, allowNull: true },
  voided_at: { type: DataTypes.DATE, allowNull: true },
  void_reason: { type: DataTypes.TEXT, allowNull: true }
}, {
  tableName: "accounting_entries",
  indexes: [
    { unique: true, fields: ["source_system", "source_key"] },
    { fields: ["entry_date", "branch_id"] },
    { fields: ["period_id", "entry_type", "status"] },
    { fields: ["staff_id", "entry_date"] }
  ],
  validate: {
    nonNegativeAmount() {
      if (this.amount !== undefined && Number(this.amount) < 0) {
        throw new Error("Accounting entry amount cannot be negative.");
      }
    }
  }
});

const AccountingAuditLog = sequelize.define("AccountingAuditLog", {
  entity_type: { type: DataTypes.STRING(60), allowNull: false },
  entity_id: { type: DataTypes.BIGINT, allowNull: false },
  action: { type: DataTypes.STRING(40), allowNull: false },
  actor_user_id: { type: DataTypes.INTEGER, allowNull: true },
  before_data: { type: DataTypes.JSON, allowNull: true },
  after_data: { type: DataTypes.JSON, allowNull: true },
  note: { type: DataTypes.TEXT, allowNull: true }
}, {
  tableName: "accounting_audit_logs",
  updatedAt: false
});

AccountingBranch.hasMany(AccountingEntry, { foreignKey: "branch_id", as: "entries" });
AccountingEntry.belongsTo(AccountingBranch, { foreignKey: "branch_id", as: "branch" });
AccountingPeriod.hasMany(AccountingEntry, { foreignKey: "period_id", as: "entries" });
AccountingEntry.belongsTo(AccountingPeriod, { foreignKey: "period_id", as: "period" });

module.exports = {
  AccountingBranch,
  AccountingPeriod,
  AccountingEntry,
  AccountingAuditLog
};
