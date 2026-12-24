const { GoogleSheetImport, GoogleSpreadsheetConnection, GoogleIntegration } = require("../models/GoogleSheets");
const { AccountingBranch, AccountingPeriod } = require("../models/Accounting");
const { parseWorkbook } = require("../services/accountingWorkbookParser");
const { reconcileWorkbook } = require("../services/accountingWorkbookReconciliation");

const clean = value => value === null || value === undefined ? "" : String(value).trim().toLowerCase();

const crypto = require("crypto");
const sequelize = require("../config/db");
const { AccountingEntry, AccountingAuditLog } = require("../models/Accounting");

exports.commitWorkbookDrafts = async (req, res) => {
  const connectionId = Number(req.body?.connection_id);
  const selectedKeys = Array.isArray(req.body?.source_keys) ? req.body.source_keys : [];
  if (!Number.isInteger(connectionId) || connectionId <= 0 || !selectedKeys.length ||
      selectedKeys.length > 500 || selectedKeys.some(k => typeof k !== "string" || !k.trim())) {
    return res.status(400).json({ success: false, message: "Provide a valid connection_id and between 1 and 500 source_keys." });
  }
  if (new Set(selectedKeys).size !== selectedKeys.length) {
    return res.status(400).json({ success: false, message: "Duplicate source keys were submitted." });
  }
  try {
    const connection = await GoogleSpreadsheetConnection.findByPk(connectionId);
    if (!connection) return res.status(404).json({ success: false, message: "Spreadsheet connection not found." });
    const integration = await GoogleIntegration.findOne({ where: { id: connection.integrationId, userId: req.user.id } });
    if (!integration) return res.status(403).json({ success: false, message: "You do not have access to this workbook." });
    const [imports, branches, periods] = await Promise.all([
      GoogleSheetImport.findAll({ where: { connectionId }, order: [["worksheetName", "ASC"]] }),
      AccountingBranch.findAll({ where: { is_active: true } }),
      AccountingPeriod.findAll({ where: { status: "open" } })
    ]);
    const parsed = parseWorkbook(imports.map(item => ({ worksheetName: item.worksheetName, rows: item.rows })));
    const branchMap = new Map(branches.map(branch => [clean(branch.name), branch]));
    const candidates = parsed.records.filter(row =>
      row.entry_date && ["service_work", "staff_commission"].includes(row.entry_type) &&
      !row.reconciliation_only && Number(row.amount) > 0 && row.branch_name
    ).map(row => {
      const branch = branchMap.get(clean(row.branch_name));
      const period = periods.find(p => p.period_start <= row.entry_date && p.period_end >= row.entry_date);
      const sourceKey = crypto.createHash("sha256").update([
        connectionId, row.source_sheet, row.source_row, row.source_cell, row.entry_type
      ].join("|")).digest("hex");
      return { ...row, branch, period, sourceKey };
    });
    const byKey = new Map(candidates.map(row => [row.sourceKey, row]));
    const chosen = selectedKeys.map(key => byKey.get(key));
    if (chosen.some(row => !row)) {
      return res.status(409).json({ success: false, message: "One or more selected rows are no longer eligible. Refresh the preview and select eligible daily work or commission rows only." });
    }
    const invalid = chosen.filter(row => !row.branch || !row.period);
    if (invalid.length) {
      return res.status(409).json({ success: false, message: "Selected rows require an active branch and an open accounting period covering their date.", invalid_count: invalid.length });
    }
    const result = await sequelize.transaction(async transaction => {
      const created = [];
      for (const row of chosen) {
        const entry = await AccountingEntry.create({
          entry_date: row.entry_date,
          period_id: row.period.id,
          branch_id: row.branch.id,
          staff_id: null,
          entry_type: row.entry_type,
          amount: Math.round(Number(row.amount) * 100) / 100,
          description: [row.description, row.department ? "Department: " + row.department : ""].filter(Boolean).join(" · "),
          status: "draft",
          source_system: "google_sheets_workbook",
          source_sheet: row.source_sheet,
          source_row: row.source_row,
          source_key: row.sourceKey,
          recorded_by: Number(req.user.id)
        }, { transaction });
        await AccountingAuditLog.create({
          entity_type: "accounting_entry",
          entity_id: entry.id,
          action: "workbook_imported_as_draft",
          actor_user_id: Number(req.user.id),
          after_data: entry.toJSON(),
          note: "Imported from source workbook; not posted. Source " + row.source_sheet + " row " + row.source_row + " cell " + row.source_cell
        }, { transaction });
        created.push(entry);
      }
      return created;
    });
    return res.status(201).json({
      success: true,
      message: result.length + " eligible records were imported as drafts. None were posted.",
      created_count: result.length,
      data: result
    });
  } catch (error) {
    console.error("Accounting workbook draft import failed:", error);
    const duplicate = error.name === "SequelizeUniqueConstraintError";
    return res.status(duplicate ? 409 : 500).json({
      success: false,
      message: duplicate ? "At least one selected source row has already been imported. No records from this batch were committed." : "Unable to import selected workbook rows as drafts."
    });
  }
};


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
          (record.entry_date && !period ? "no_open_period" :
          (record.entry_date && branch && period && ["service_work","staff_commission"].includes(record.entry_type) && Number(record.amount) > 0 ? "eligible_draft" : "review_required"))),
        source_key: record.entry_date && branch && period && ["service_work","staff_commission"].includes(record.entry_type) && Number(record.amount) > 0 && !record.reconciliation_only
          ? crypto.createHash("sha256").update([connectionId, record.source_sheet, record.source_row, record.source_cell, record.entry_type].join("|")).digest("hex") : null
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
      detections: parsed.detections || [],
      notice: "Automatic detection and reconciliation only. No accounting entries were created or posted. Low-confidence classifications, weekly periods, staff allocation, expense detail and collection variances require review before any ledger import."
    });
  } catch (error) {
    console.error("Accounting workbook preview failed:", error);
    return res.status(500).json({ success: false, message: "Unable to preview accounting workbook." });
  }
};


exports.getAutomaticWorkbookAnalysis = async (req, res) => {
  try {
    const integrations = await GoogleIntegration.findAll({
      where: { userId: req.user.id },
      attributes: ["id", "status", "googleEmail"]
    });
    const integrationIds = integrations.map(item => item.id);
    if (!integrationIds.length) {
      return res.json({ success:true, has_data:false, workbooks:[], worksheet_count:0, parsed_count:0, detections:[], reconciliation:{daily:[],weekly:[],issues:[],controls:{}}, notice:"No Google Sheets connection is linked to this administrator account yet." });
    }
    const connections = await GoogleSpreadsheetConnection.findAll({
      where: { integrationId: integrationIds },
      attributes: ["id","integrationId","spreadsheetId","spreadsheetName","status","createdAt"]
    });
    const connectionIds = connections.map(item => item.id);
    if (!connectionIds.length) {
      return res.json({ success:true, has_data:false, workbooks:[], worksheet_count:0, parsed_count:0, detections:[], reconciliation:{daily:[],weekly:[],issues:[],controls:{}}, notice:"No spreadsheets have been registered yet. Add a workbook in Google Sheets Integrations." });
    }
    const imports = await GoogleSheetImport.findAll({
      where: { connectionId: connectionIds },
      order: [["importedAt","DESC"],["worksheetName","ASC"]],
      attributes: ["id","connectionId","worksheetName","spreadsheetName","rows","rowCount","columnCount","importedAt"]
    });
    const connectionMap = new Map(connections.map(item => [item.id,item]));
    const grouped = new Map();
    for (const item of imports) {
      if (!grouped.has(item.connectionId)) grouped.set(item.connectionId,[]);
      grouped.get(item.connectionId).push(item);
    }
    const workbooks = [];
    const allRecords = [];
    const detections = [];
    const issues = [];
    const ignoredSheets = [];
    for (const [connectionId, sheets] of grouped.entries()) {
      const parsed = parseWorkbook(sheets.map(item => ({worksheetName:item.worksheetName,rows:item.rows})));
      const connection = connectionMap.get(connectionId);
      allRecords.push(...parsed.records);
      issues.push(...parsed.issues);
      ignoredSheets.push(...parsed.ignored_sheets);
      detections.push(...(parsed.detections || []));
      workbooks.push({
        connection_id: connectionId,
        spreadsheet_name: connection?.spreadsheetName || sheets[0]?.spreadsheetName || "Imported workbook",
        connection_status: connection?.status || "unknown",
        worksheet_count: sheets.length,
        imported_at: sheets.reduce((latest,item) => !latest || new Date(item.importedAt)>new Date(latest) ? item.importedAt : latest,null),
        parsed_count: parsed.records.length,
        issue_count: parsed.issues.length
      });
    }
    const reconciliation = reconcileWorkbook(allRecords);
    return res.json({
      success:true,
      has_data:imports.length>0,
      workbooks,
      worksheet_count:imports.length,
      worksheet_names:[...new Set(imports.map(item => item.worksheetName).filter(Boolean))].sort((a,b)=>a.localeCompare(b)),
      parsed_count:allRecords.length,
      detections,
      reconciliation,
      issues,
      ignored_sheets:ignoredSheets,
      notice:"Automatically loaded from saved Google Sheets imports belonging to your administrator account. These figures are source analysis only; they do not alter posted accounting entries."
    });
  } catch (error) {
    console.error("Automatic accounting workbook analysis failed:",error);
    return res.status(500).json({success:false,message:"Unable to automatically load imported spreadsheet analysis."});
  }
};
