const BRANCHES = ["LEKKI", "SURULERE", "VGC"];
const DEPARTMENTS = ["BARBING", "SPA", "STYLIST"];
const clean = v => v === null || v === undefined ? "" : String(v).trim();
const numberOrNull = v => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const s = clean(v).replace(/[₦$£€,\\s]/g, "");
  if (!s) return null;
  if (!/^-?\\d+(\\.\\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const dateOnly = v => {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0,10);
  const s = clean(v);
  let m = s.match(/^(\\d{1,2})[/-](\\d{1,2})[/-](\\d{4})$/);
  if (m) return m[3] + "-" + m[2].padStart(2,"0") + "-" + m[1].padStart(2,"0");
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) return s;
  return null;
};
const cell = (row, i) => Array.isArray(row) ? row[i] : null;
const source = (sheet, row, col) => ({ source_sheet: sheet, source_row: row + 1, source_cell: col });

function parseDailyWorkForce(rows, sheetName) {
  const records = [], issues = [];
  for (let i = 0; i < rows.length; i++) {
    const date = dateOnly(cell(rows[i], 0));
    if (!date) continue;
    const deptRow = rows[i + 1] || [];
    const branchRow = rows[i + 2] || [];
    const workRow = rows[i + 3] || [];
    const commissionRow = rows[i + 4] || [];
    const balanceRow = rows[i + 5] || [];
    if (!DEPARTMENTS.some(d => Array.from(deptRow).some(v => clean(v).toUpperCase() === d))) continue;
    const colMap = [];
    for (let c = 0; c < branchRow.length; c++) {
      const branch = clean(branchRow[c]).toUpperCase();
      const dept = clean(deptRow[c]).toUpperCase();
      if (BRANCHES.includes(branch) && DEPARTMENTS.includes(dept)) colMap.push({ c, branch, dept });
    }
    for (const item of colMap) {
      const work = numberOrNull(cell(workRow, item.c));
      const commission = numberOrNull(cell(commissionRow, item.c));
      const balance = numberOrNull(cell(balanceRow, item.c));
      if (work === null && commission === null && balance === null) continue;
      if (work !== null) records.push({ entry_date: date, branch_name: item.branch, entry_type: "service_work", amount: work, description: item.dept + " gross work", ...source(sheetName, i + 3, String.fromCharCode(65 + item.c)) });
      if (commission !== null) records.push({ entry_date: date, branch_name: item.branch, entry_type: "staff_commission", amount: commission, description: item.dept + " staff commission", ...source(sheetName, i + 4, String.fromCharCode(65 + item.c)) });
      if (balance !== null) records.push({ entry_date: date, branch_name: item.branch, entry_type: "adjustment", amount: balance, description: item.dept + " company share (BALANCE); informational component, do not add to gross/commission totals", reconciliation_only: true, ...source(sheetName, i + 5, String.fromCharCode(65 + item.c)) });
      if (work !== null && commission !== null && balance !== null && Math.abs((work - commission) - balance) > 0.01) {
        issues.push({ severity: "warning", message: "Daily BALANCE does not equal TOTAL WORK minus COMMISSION.", ...source(sheetName, i + 5, String.fromCharCode(65 + item.c)) });
      }
    }
  }
  return { records, issues };
}

function parseWeeklyProfitLoss(rows, sheetName) {
  const records = [], issues = [];
  for (let i = 0; i < rows.length; i++) {
    const heading = clean(cell(rows[i], 1)).toUpperCase();
    if (!/^WEEK\\s+(ONE|TWO|THREE|FOUR|\\d+)/.test(heading) || !heading.includes("PROFIT")) continue;
    const header = rows[i + 1] || [];
    const labels = Array.from(header).map(v => clean(v).toUpperCase());
    const idx = name => labels.indexOf(name);
    const cWork = idx("TOTAL WORK"), cCommission = idx("COMMISSION"), cTip = idx("TIP"), cBalance = idx("BALANCE"), cReceived = idx("TRANSACTION RECEIVED"), cExpense = idx("EXP");
    if ([cWork,cCommission,cBalance,cReceived].some(n => n < 0)) {
      issues.push({ severity: "error", message: "Weekly P&L header is incomplete.", ...source(sheetName, i + 1, "A") });
      continue;
    }
    let branchCount = 0;
    for (let r = i + 2; r < Math.min(rows.length, i + 6); r++) {
      const branch = clean(cell(rows[r], 1)).toUpperCase();
      if (!BRANCHES.includes(branch)) continue;
      branchCount++;
      const fields = [
        ["service_work", cWork, "Gross work"],
        ["staff_commission", cCommission, "Staff commission"],
        ...(cTip >= 0 ? [["staff_tip", cTip, "Staff tips"]] : []),
        ["adjustment", cBalance, "Company share (BALANCE); reconciliation-only"],
        ["collection", cReceived, "Transaction received"]
      ];
      for (const [type, col, label] of fields) {
        const amount = numberOrNull(cell(rows[r], col));
        if (amount === null) continue;
        records.push({ period_label: heading, branch_name: branch, entry_type: type, amount, description: label, reconciliation_only: type === "adjustment", ...source(sheetName, r, String.fromCharCode(65 + col)) });
      }
      if (cExpense >= 0) {
        const amount = numberOrNull(cell(rows[r], cExpense));
        if (amount !== null) records.push({ period_label: heading, branch_name: branch, entry_type: "branch_expense", amount, description: "Summary EXP; detail schedule requires reconciliation", ...source(sheetName, r, String.fromCharCode(65 + cExpense)) });
      }
    }
    if (!branchCount) issues.push({ severity: "warning", message: heading + " has no populated branch rows.", ...source(sheetName, i, "B") });
    if (cTip < 0) issues.push({ severity: "info", message: heading + " has no TIP column; tips are unknown, not zero.", ...source(sheetName, i + 1, "A") });
  }
  return { records, issues };
}

function parseStaffDeductions(rows, sheetName) {
  const records = [], issues = [];
  const periods = [1,2].map(c => ({ col: c, label: clean(cell(rows[0], c)) })).filter(p => p.label);
  let branch = null;
  for (let r = 1; r < rows.length; r++) {
    const name = clean(cell(rows[r], 0));
    if (BRANCHES.includes(name.toUpperCase())) { branch = name.toUpperCase(); continue; }
    if (!name || name.toUpperCase() === "TOTAL") continue;
    for (const period of periods) {
      const amount = numberOrNull(cell(rows[r], period.col));
      if (amount === null) continue;
      records.push({ branch_name: branch, staff_name: name, period_label: period.label, entry_type: "staff_deduction", amount, description: "Staff deduction; liability/classification review required, not company income", ...source(sheetName, r, String.fromCharCode(65 + period.col)) });
    }
  }
  if (!periods.length) issues.push({ severity: "error", message: "No deduction period headings found.", ...source(sheetName, 0, "A") });
  return { records, issues };
}

function parseWorkbook(sheets) {
  const result = { records: [], issues: [], ignored_sheets: [] };
  for (const sheet of sheets || []) {
    const name = clean(sheet.worksheetName || sheet.name);
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    let parsed = null;
    if (name.toUpperCase() === "DAILY WORK FORCE") parsed = parseDailyWorkForce(rows, name);
    else if (name.toUpperCase() === "WEEKLY BRANCH PRO&LOST") parsed = parseWeeklyProfitLoss(rows, name);
    else if (name.toLowerCase().includes("dedution") || name.toLowerCase().includes("deduction")) parsed = parseStaffDeductions(rows, name);
    else if (name.toUpperCase().includes("CUST. INFLOW")) result.ignored_sheets.push({ worksheet: name, reason: "Customer counts only; excluded from monetary ledger." });
    else result.ignored_sheets.push({ worksheet: name, reason: "No dedicated parser is configured for this worksheet." });
    if (parsed) { result.records.push(...parsed.records); result.issues.push(...parsed.issues); }
  }
  return result;
}
module.exports = { parseWorkbook, parseDailyWorkForce, parseWeeklyProfitLoss, parseStaffDeductions, numberOrNull, dateOnly };
