const { GoogleSheetImport, GoogleSpreadsheetConnection, GoogleIntegration } = require("../models/GoogleSheets");
const { AccountingBranch, AccountingPeriod } = require("../models/Accounting");
const { parseWorkbook } = require("../services/accountingWorkbookParser");
const { reconcileWorkbook } = require("../services/accountingWorkbookReconciliation");

const clean = value => value === null || value === undefined ? "" : String(value).trim().toLowerCase();

exports.previewWorkbook = async (req, res) => {
  try {
    const connectionId = Number(req.body?.connection_id);
    if (!Number.isInteger(connectionId) || connectionId <= 0) {
      return res.status(400).json({ success: false, message: "A valid connection_id is required." });
    }
    const connection = await GoogleSpreadsheetConnection.findByPk(connectionId);
    if (!connection) return res.status(404).json({ success: false, message: "Spreadsheet connection not found." });
    const integration = await GoogleIntegration.findOne({
      where: { id: connection.integrationId, userId: req.user.id }
    });
    if (!integration) return res.status(403).json({ success: false, message: "You do not have access to this workbook." });

    const [imports, branches, periods] = await Promise.all([
      GoogleSheetImport.findAll({ where: { connectionId }, order: [["worksheetName", "ASC"]] }),
      AccountingBranch.findAll({ where: { is_active: true } }),
      AccountingPeriod.findAll({ where: { status: "open" } })
    ]);
    const parsed = parseWorkbook(imports.map(item => ({
      worksheetName: item.worksheetName,
      rows: item.rows
    })));
    const branchMap = new Map(branches.map(branch => [clean(branch.name), branch]));
    const rows = parsed.records.map(record => {
      const branch = record.branch_name ? branchMap.get(clean(record.branch_name)) : null;
      const period = record.entry_date ? periods.find(p => p.period_start <= record.entry_date && p.period_end >= record.entry_date) : null;
      return {
        ...record,
        branch_id: branch?.id || null,
        period_id: period?.id || null,
        review_status: record.reconciliation_only ? "reconciliation_only" :
          (!branch && record.branch_name ? "branch_unmatched" :
          (record.entry_date && !period ? "no_open_period" : "review_required"))
      };
    });
    return res.json({
      success: true,
      workbook: { connection_id: connection.id, spreadsheet_name: connection.spreadsheetName },
      worksheet_count: imports.length,
      parsed_count: rows.length,
      issue_count: parsed.issues.length,
      reconciliation: reconcileWorkbook(rows),
      rows: rows.slice(0, 1000),
      issues: parsed.issues,
      ignored_sheets: parsed.ignored_sheets,
      notice: "Preview and reconciliation only. No accounting entries were created or posted. Weekly periods, staff allocation, expense detail and collection variances require review before any ledger import."
    });
  } catch (error) {
    console.error("Accounting workbook preview failed:", error);
    return res.status(500).json({ success: false, message: "Unable to preview accounting workbook." });
  }
};
