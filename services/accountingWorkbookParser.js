const BRANCHES = ["LEKKI", "SURULERE", "VGC"];
const DEPARTMENTS = ["BARBING", "SPA", "STYLIST"];
const clean = v => v === null || v === undefined ? "" : String(v).trim();
const numberOrNull = v => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const s = clean(v).replace(/[₦$£€,\s]/g, "");
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const dateOnly = v => {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0,10);
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return d.toISOString().slice(0,10);
  }
  const s = clean(v);
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return m[3] + "-" + m[2].padStart(2,"0") + "-" + m[1].padStart(2,"0");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
};
const cell = (row, i) => Array.isArray(row) ? row[i] : null;
const source = (sheet, zeroRow, col) => ({ source_sheet: sheet, source_row: zeroRow + 1, source_cell: col });
const columnName = index => {
  let n = index + 1, out = "";
  while (n) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  return out;
};

function parseDailyWorkForce(rows, sheetName) {
  const records = [], issues = [];
  for (let i = 0; i < rows.length; i++) {
    const date = dateOnly(cell(rows[i], 0));
    if (!date) continue;
    const deptRow = rows[i] || [], branchRow = rows[i + 1] || [];
    const workRow = rows[i + 2] || [], commissionRow = rows[i + 3] || [], balanceRow = rows[i + 4] || [];
    let currentDept = "";
    const colMap = [];
    for (let c = 0; c < branchRow.length; c++) {
      const deptValue = clean(cell(deptRow, c)).toUpperCase();
      if (DEPARTMENTS.includes(deptValue)) currentDept = deptValue;
      const branch = clean(cell(branchRow, c)).toUpperCase();
      if (BRANCHES.includes(branch) && DEPARTMENTS.includes(currentDept)) colMap.push({ c, branch, dept: currentDept });
    }
    if (!colMap.length) continue;
    for (const item of colMap) {
      const work = numberOrNull(cell(workRow, item.c));
      const commission = numberOrNull(cell(commissionRow, item.c));
      const balance = numberOrNull(cell(balanceRow, item.c));
      if (work === null && commission === null && balance === null) continue;
      if (work !== null) records.push({ entry_date: date, branch_name: item.branch, department: item.dept, entry_type: "service_work", amount: work, description: item.dept + " gross work", ...source(sheetName, i + 2, columnName(item.c)) });
      if (commission !== null) records.push({ entry_date: date, branch_name: item.branch, department: item.dept, entry_type: "staff_commission", amount: commission, description: item.dept + " staff commission", ...source(sheetName, i + 3, columnName(item.c)) });
      if (balance !== null) records.push({ entry_date: date, branch_name: item.branch, department: item.dept, entry_type: "adjustment", amount: balance, description: item.dept + " company share (BALANCE); reconciliation-only", reconciliation_only: true, ...source(sheetName, i + 4, columnName(item.c)) });
      if (work !== null && commission !== null && balance !== null && Math.abs((work - commission) - balance) > 0.01) issues.push({ severity: "warning", message: "Daily BALANCE does not equal TOTAL WORK minus COMMISSION.", entry_date: date, branch_name: item.branch, ...source(sheetName, i + 5, columnName(item.c)) });
    }
    i += 4;
  }
  return { records, issues };
}

function parseWeeklyProfitLoss(rows, sheetName) {
  const records = [], issues = [];
  const headings = [
    { re: /WEEKLY BRANCH WORK FORCE/i, label: "WEEK ONE", headerRow: 2, work: 2, commission: 3, tip: null, balance: 4, received: 5, expense: 6 },
    { re: /WEEK TWO PROFIT/i, label: "WEEK TWO", headerRow: 34, work: 2, commission: 3, tip: 4, balance: 5, received: 6, expense: 7 },
    { re: /WEEK THREE PROFIT/i, label: "WEEK THREE", headerRow: null, work: 2, commission: 3, tip: 4, balance: 5, received: 6, expense: 7 },
    { re: /WEEK FOUR PROFIT/i, label: "WEEK FOUR", headerRow: 156, work: 2, commission: 3, tip: 4, balance: 5, received: 6, expense: 7 }
  ];
  const seenWeekThree = new Set();
  for (let i = 0; i < rows.length; i++) {
    const heading = clean(cell(rows[i], 1)).toUpperCase();
    const cfg = headings.find(h => h.re.test(heading));
    if (!cfg) continue;
    const labels = rows[i + 1] || [];
    const find = label => labels.findIndex(v => clean(v).toUpperCase() === label);
    const workCol = find("TOTAL WORK");
    const commissionCol = find("COMMISSION");
    const balanceCol = find("BALANCE");
    const receivedCol = find("TRANSACTION RECEIVED");
    const tipCol = find("TIP");
    const expenseCol = find("EXP");
    if ([workCol, commissionCol, balanceCol, receivedCol].some(v => v < 0)) {
      issues.push({ severity: "error", message: "Weekly P&L header is incomplete.", ...source(sheetName, i + 1, "A") });
      continue;
    }
    const weekLabel = cfg.label === "WEEK THREE" ? "WEEK THREE (" + (i + 1) + ")" : cfg.label;
    if (cfg.label === "WEEK THREE") seenWeekThree.add(i);
    let branchCount = 0;
    for (let r = i + 2; r < Math.min(rows.length, i + 8); r++) {
      const branch = clean(cell(rows[r], 1)).toUpperCase();
      if (!BRANCHES.includes(branch)) {
        if (branchCount) break;
        continue;
      }
      branchCount++;
      const fields = [
        ["service_work", workCol, "Gross work", false],
        ["staff_commission", commissionCol, "Staff commission", false],
        ...(tipCol >= 0 ? [["staff_tip", tipCol, "Staff tips", true]] : []),
        ["adjustment", balanceCol, "Company share (BALANCE); reconciliation-only", true],
        ["collection", receivedCol, "Transaction received", false]
      ];
      for (const [type, col, label, only] of fields) {
        const amount = numberOrNull(cell(rows[r], col));
        if (amount !== null) records.push({ period_label: weekLabel, branch_name: branch, entry_type: type, amount, description: label, reconciliation_only: only, ...source(sheetName, r, columnName(col)) });
      }
      if (expenseCol >= 0) {
        const amount = numberOrNull(cell(rows[r], expenseCol));
        if (amount !== null) records.push({ period_label: weekLabel, branch_name: branch, entry_type: "branch_expense", amount, description: "Summary EXP; do not import until detailed expense schedule is reconciled", reconciliation_only: true, ...source(sheetName, r, columnName(expenseCol)) });
      }
    }
    if (!branchCount) issues.push({ severity: "warning", message: weekLabel + " has no populated branch rows.", ...source(sheetName, i, "B") });
    if (tipCol < 0) issues.push({ severity: "info", message: weekLabel + " has no TIP column; tips are unknown, not zero.", ...source(sheetName, i + 1, "A") });
    if (cfg.label === "WEEK THREE" && branchCount === 0) issues.push({ severity: "warning", message: "This Week Three section is blank or incomplete and was not treated as zero.", ...source(sheetName, i, "B") });
    i += 1;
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
      if (amount !== null) records.push({ branch_name: branch, staff_name: name, period_label: period.label, entry_type: "staff_deduction", amount, description: "Staff deduction; classification and staff identity review required, not company income", reconciliation_only: true, ...source(sheetName, r, columnName(period.col)) });
    }
  }
  if (!periods.length) issues.push({ severity: "error", message: "No deduction period headings found.", ...source(sheetName, 0, "A") });
  return { records, issues };
}



const HEADER_ALIASES = {
  date: ["date","transaction date","work date","service date","business date"],
  branch: ["branch","branch name","outlet","location","shop"],
  department: ["department","dept","service department"],
  staff: ["staff","staff name","employee","employee name","service provider","barber"],
  work: ["total work","gross work","gross sales","service sales","service work","total sales","sales amount"],
  commission: ["commission","staff commission","commission amount"],
  tips: ["tip","tips","staff tips","gratuity"],
  balance: ["balance","company share","net to company"],
  collection: ["transaction received","amount received","actual collection","collections","received","payment received"],
  expense: ["expense","expenses","branch expense","total expense"],
  amount: ["amount","value","total amount","₦ amount","naira"],
  type: ["type","entry type","category","transaction type","description","particulars","details"]
};
const normHeader = value => clean(value).toLowerCase().replace(/[\r\n_]+/g," ").replace(/[^\p{L}\p{N} ]/gu," ").replace(/\s+/g," ").trim();
function detectHeader(rows) {
  let best = null;
  for (let r=0;r<Math.min(rows.length,30);r++) {
    const values = (rows[r] || []).map(normHeader);
    const found = {};
    for (const [field,aliases] of Object.entries(HEADER_ALIASES)) {
      const index = values.findIndex(v => aliases.includes(v));
      if (index >= 0) found[field] = index;
    }
    const score = Object.keys(found).length;
    if (score >= 2 && (!best || score > best.score)) best = { row:r, columns:found, score };
  }
  return best;
}
function classifyType(value) {
  const v=normHeader(value);
  if (/commission/.test(v)) return "staff_commission";
  if (/tip|gratuity/.test(v)) return "staff_tip";
  if (/collection|received|payment/.test(v)) return "collection";
  if (/expense|expenditure/.test(v)) return "branch_expense";
  if (/deduction/.test(v)) return "staff_deduction";
  if (/gross|work|sales|service/.test(v)) return "service_work";
  return null;
}
function parseDetectedTable(rows, sheetName) {
  const header=detectHeader(rows);
  if (!header) return null;
  const {columns,row:headerRow}=header;
  const hasDate=columns.date !== undefined;
  const hasBranch=columns.branch !== undefined;
  const typeColumn=columns.type;
  const amountColumn=columns.amount;
  const measureColumns=["work","commission","tips","balance","collection","expense"].filter(k=>columns[k]!==undefined);
  if ((!hasDate && !hasBranch) || (!measureColumns.length && !(typeColumn!==undefined && amountColumn!==undefined))) return null;
  const records=[],issues=[];
  let currentBranch="",currentDepartment="";
  const detectedFields=[];
  for(const key of Object.keys(columns)) detectedFields.push(key);
  for(let r=headerRow+1;r<rows.length;r++){
    const row=rows[r]||[];
    const branchValue=columns.branch===undefined?"":clean(cell(row,columns.branch));
    if(branchValue) currentBranch=branchValue.toUpperCase();
    const deptValue=columns.department===undefined?"":clean(cell(row,columns.department));
    if(deptValue) currentDepartment=deptValue;
    const date=columns.date===undefined?null:dateOnly(cell(row,columns.date));
    const branch=currentBranch;
    if(!date && !branchValue && !measureColumns.some(k=>numberOrNull(cell(row,columns[k]))!==null) && !(typeColumn!==undefined && amountColumn!==undefined && numberOrNull(cell(row,amountColumn))!==null)) continue;
    const staff=columns.staff===undefined?"":clean(cell(row,columns.staff));
    let emitted=0;
    for(const key of measureColumns){
      const amount=numberOrNull(cell(row,columns[key]));
      if(amount===null) continue;
      const map={work:"service_work",commission:"staff_commission",tips:"staff_tip",balance:"adjustment",collection:"collection",expense:"branch_expense"};
      records.push({entry_date:date,branch_name:branch||null,department:currentDepartment||null,staff_name:staff||null,entry_type:map[key],amount,description:"Automatically detected "+key+(key==="balance"?" (reconciliation-only)":""),reconciliation_only:key==="balance"||key==="expense",...source(sheetName,r,columnName(columns[key]))});
      emitted++;
    }
    if(!measureColumns.length && typeColumn!==undefined && amountColumn!==undefined){
      const amount=numberOrNull(cell(row,amountColumn));
      const type=classifyType(cell(row,typeColumn));
      if(amount!==null && type){
        records.push({entry_date:date,branch_name:branch||null,staff_name:staff||null,entry_type:type,amount,description:"Automatically classified from "+clean(cell(row,typeColumn)),reconciliation_only:["adjustment","staff_deduction","branch_expense"].includes(type),...source(sheetName,r,columnName(amountColumn))});
        emitted++;
      }
    }
    if(emitted && !date) issues.push({severity:"warning",message:"Financial values detected but no valid date was identified; excluded from automatic ledger eligibility.",...source(sheetName,r,"A")});
    if(emitted && !branch) issues.push({severity:"warning",message:"Financial values detected but no branch was identified.",...source(sheetName,r,"A")});
  }
  if(!records.length) return null;
  const confidence = hasDate && hasBranch && (measureColumns.length>0 || (typeColumn!==undefined && amountColumn!==undefined)) ? "high" : "review";
  return {records,issues,detection:{worksheet:sheetName,method:"header_aliases",header_row:headerRow+1,confidence,detected_fields:detectedFields,records_detected:records.length}};
}

function parseWorkbook(sheets) {
  const result = { records: [], issues: [], ignored_sheets: [], detections: [] };
  for (const sheet of sheets || []) {
    const name = clean(sheet.worksheetName || sheet.name), rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    let parsed = null;
    if (name.toUpperCase() === "DAILY WORK FORCE") parsed = parseDailyWorkForce(rows, name);
    else if (name.toUpperCase() === "WEEKLY BRANCH PRO&LOST") parsed = parseWeeklyProfitLoss(rows, name);
    else if (name.toLowerCase().includes("dedution") || name.toLowerCase().includes("deduction")) parsed = parseStaffDeductions(rows, name);
    else if (name.toUpperCase().includes("CUST. INFLOW")) result.ignored_sheets.push({ worksheet: name, reason: "Customer counts only; excluded from monetary ledger." });
    else {
      parsed = parseDetectedTable(rows, name);
      if (!parsed) result.ignored_sheets.push({ worksheet: name, reason: "No reliable date/branch/financial header combination was detected. Manual review required." });
    }
    if (parsed) {
      result.records.push(...parsed.records);
      result.issues.push(...parsed.issues);
      if (parsed.detection) result.detections.push(parsed.detection);
      else result.detections.push({ worksheet:name, method:"dedicated_layout", confidence:"known_layout", records_detected:parsed.records.length });
    }
  }
  return result;
}
module.exports = { parseWorkbook, parseDailyWorkForce, parseWeeklyProfitLoss, parseStaffDeductions, numberOrNull, dateOnly };
