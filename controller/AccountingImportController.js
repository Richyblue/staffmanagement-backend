const { Op } = require("sequelize");
const sequelize = require("../config/db");
const { GoogleSheetImport, GoogleSpreadsheetConnection, GoogleIntegration } = require("../models/GoogleSheets");
const { AccountingBranch, AccountingPeriod, AccountingEntry, AccountingAuditLog } = require("../models/Accounting");

const TYPES = new Set(["service_work","staff_commission","staff_tip","collection","branch_expense","shared_overhead","staff_deduction","staff_tip_payout","adjustment"]);
const clean = value => value === null || value === undefined ? "" : String(value).trim();
const parseAmount = value => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = clean(value).replace(/[₦$£€,\\s]/g, "");
  if (!raw || !/^-?\d+(\.\d+)?$/.test(raw)) return null;
  const n = Number(raw); return Number.isFinite(n) ? n : null;
};
const parseDate = value => {
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + value * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const raw = clean(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const m = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return m[3] + "-" + m[2].padStart(2,"0") + "-" + m[1].padStart(2,"0");
  const d = new Date(raw);
  return raw && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0,10) : null;
};
const branchKey = value => clean(value).toLowerCase().replace(/\s+/g," ");

async function buildPreview(req) {
  const body = req.body || {};
  const importId = Number(body.import_id);
  const mapping = body.mapping || {};
  if (!Number.isInteger(importId) || importId <= 0) throw Object.assign(new Error("A valid import_id is required."), { statusCode: 400 });
  if (!TYPES.has(mapping.entry_type)) throw Object.assign(new Error("Select a valid accounting entry type."), { statusCode: 400 });
  for (const key of ["date_column","branch_column","amount_column"]) {
    if (!Number.isInteger(Number(mapping[key])) || Number(mapping[key]) < 0) throw Object.assign(new Error(key + " must identify a source column."), { statusCode: 400 });
  }
  const source = await GoogleSheetImport.findByPk(importId);
  if (!source) throw Object.assign(new Error("Saved spreadsheet import was not found."), { statusCode: 404 });
  const connection = await GoogleSpreadsheetConnection.findByPk(source.connectionId);
  const integration = connection ? await GoogleIntegration.findOne({
    where: { id: connection.integrationId, userId: req.user.id, status: "connected" }
  }) : null;
  if (!integration) throw Object.assign(new Error("You do not have access to this saved worksheet."), { statusCode: 403 });
  const headers = Array.isArray(source.headers) ? source.headers : [];
  const rows = Array.isArray(source.rows) ? source.rows : [];
  const getIndex = key => Number(mapping[key]);
  const indexes = [getIndex("date_column"),getIndex("branch_column"),getIndex("amount_column")];
  if (indexes.some(index => index >= headers.length)) throw Object.assign(new Error("One or more mapped columns are outside the source sheet."), { statusCode: 400 });
  const [branches, periods] = await Promise.all([
    AccountingBranch.findAll({ where: { is_active: true } }),
    AccountingPeriod.findAll({ where: { status: "open" } })
  ]);
  const branchMap = new Map(branches.map(b => [branchKey(b.name), b]));
  const preview = [];
  let skippedBlank = 0;
  const headerRowIndex = Math.max(0, Number(connection.headerRow || 1) - 1);
  rows.forEach((row, index) => {
    if (index === headerRowIndex) return;
    if (!Array.isArray(row) || row.every(v => clean(v) === "")) { skippedBlank++; return; }
    const date = parseDate(row[indexes[0]]);
    const branchName = clean(row[indexes[1]]);
    const amount = parseAmount(row[indexes[2]]);
    const branch = branchMap.get(branchKey(branchName));
    const period = date && periods.find(p => p.period_start <= date && p.period_end >= date);
    const errors = [];
    if (!date) errors.push("Invalid or missing date");
    if (!branch) errors.push("Branch must match an active accounting branch (Lekki, Surulere or VGC)");
    if (amount === null || amount <= 0) errors.push("Amount must be a positive number");
    if (date && !period) errors.push("No open accounting period covers this date");
    const staffId = mapping.staff_column !== "" && mapping.staff_column !== undefined ? Number(row[Number(mapping.staff_column)]) : null;
    if (mapping.staff_column !== "" && mapping.staff_column !== undefined && clean(row[Number(mapping.staff_column)]) && (!Number.isInteger(staffId) || staffId <= 0)) errors.push("Staff ID is invalid");
    const method = mapping.payment_method_column !== "" && mapping.payment_method_column !== undefined ? clean(row[Number(mapping.payment_method_column)]) : "";
    const description = mapping.description_column !== "" && mapping.description_column !== undefined ? clean(row[Number(mapping.description_column)]) : "";
    preview.push({
      source_row: index + 1, entry_date: date, branch_id: branch?.id || null,
      branch_name: branchName, period_id: period?.id || null, entry_type: mapping.entry_type,
      amount, staff_id: Number.isInteger(staffId) && staffId > 0 ? staffId : null,
      payment_method: method || null, description: description || null,
      source_key: "google-sheet-import:" + source.id + ":" + (index + 1),
      errors, valid: errors.length === 0
    });
  });
  return { source, headers, preview, skippedBlank, validCount: preview.filter(x=>x.valid).length, invalidCount: preview.filter(x=>!x.valid).length };
}

exports.preview = async (req,res) => {
  try {
    const result = await buildPreview(req);
    return res.json({ success:true, source:{ id:result.source.id, spreadsheet_name:result.source.spreadsheetName, worksheet_name:result.source.worksheetName, imported_at:result.source.importedAt }, headers:result.headers, total_rows:result.preview.length, skipped_blank_rows:result.skippedBlank, valid_count:result.validCount, invalid_count:result.invalidCount, rows:result.preview.slice(0,500) });
  } catch(error) { return res.status(error.statusCode || 500).json({ success:false, message:error.message || "Unable to preview accounting import." }); }
};

exports.commit = async (req,res) => {
  try {
    const result = await buildPreview(req);
    if (result.invalidCount) return res.status(422).json({ success:false, message:"Import blocked: correct or exclude every invalid row before committing.", valid_count:result.validCount, invalid_count:result.invalidCount, rows:result.preview.filter(x=>!x.valid).slice(0,100) });
    const actor = Number.isInteger(Number(req.user?.id)) ? Number(req.user.id) : null;
    const created = await sequelize.transaction(async transaction => {
      const inserted = [];
      for (const row of result.preview) {
        const exists = await AccountingEntry.findOne({ where:{ source_system:"google_sheets", source_key:row.source_key }, transaction, lock:transaction.LOCK.UPDATE });
        if (exists) throw Object.assign(new Error("This worksheet row has already been imported (source row " + row.source_row + ")."), { statusCode:409 });
        const entry = await AccountingEntry.create({
          entry_date:row.entry_date, period_id:row.period_id, branch_id:row.branch_id,
          staff_id:row.staff_id, entry_type:row.entry_type, amount:Math.round(row.amount*100)/100,
          payment_method:row.payment_method, description:row.description,
          status:"draft", source_system:"google_sheets",
          source_sheet:result.source.worksheetName, source_row:row.source_row,
          source_key:row.source_key, recorded_by:actor
        },{transaction});
        await AccountingAuditLog.create({
          entity_type:"accounting_entry", entity_id:entry.id, action:"imported_as_draft",
          actor_user_id:actor, after_data:entry.toJSON(),
          note:"Imported from saved Google Sheets worksheet " + result.source.worksheetName + ", source row " + row.source_row
        },{transaction});
        inserted.push(entry.id);
      }
      return inserted;
    });
    return res.status(201).json({ success:true, message:"Spreadsheet rows imported as draft entries. Review and post them separately.", imported_count:created.length, entry_ids:created, source:{import_id:result.source.id, worksheet_name:result.source.worksheetName} });
  } catch(error) {
    return res.status(error.statusCode || (error.name==="SequelizeUniqueConstraintError"?409:500)).json({ success:false, message:error.message || "Unable to commit accounting import." });
  }
};
