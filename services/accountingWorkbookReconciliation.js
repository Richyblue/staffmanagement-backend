const money = n => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const key = (...parts) => parts.join("|");
function reconcileWorkbook(records) {
  const weekly = new Map(), daily = new Map(), issues = [];
  for (const row of records || []) {
    if (row.entry_type === "adjustment" && row.reconciliation_only) {
      if (row.entry_date) {
        const k = key(row.entry_date, row.branch_name, row.department || "");
        const item = daily.get(k) || { date: row.entry_date, branch: row.branch_name, department: row.department || "", balance: null };
        item.balance = row.amount; daily.set(k, item);
      }
      continue;
    }
    if (row.entry_date && ["service_work","staff_commission"].includes(row.entry_type)) {
      const k = key(row.entry_date, row.branch_name, row.department || "");
      const item = daily.get(k) || { date: row.entry_date, branch: row.branch_name, department: row.department || "", work: 0, commission: 0, balance: null };
      item[row.entry_type === "service_work" ? "work" : "commission"] += Number(row.amount || 0);
      daily.set(k, item);
    }
    if (row.period_label && row.branch_name) {
      const k = key(row.source_sheet || "Unknown worksheet", row.period_label, row.branch_name);
      const item = weekly.get(k) || { source_sheet: row.source_sheet || "Unknown worksheet", period_label: row.period_label, branch: row.branch_name, work: 0, commission: 0, balance: null, collections: 0, tips: null, expenses: null };
      if (row.entry_type === "service_work") item.work += Number(row.amount || 0);
      if (row.entry_type === "staff_commission") item.commission += Number(row.amount || 0);
      if (row.entry_type === "adjustment" && row.reconciliation_only) item.balance = Number(row.amount || 0);
      if (row.entry_type === "collection") item.collections += Number(row.amount || 0);
      if (row.entry_type === "staff_tip") item.tips = (item.tips || 0) + Number(row.amount || 0);
      if (row.entry_type === "branch_expense") item.expenses = Number(row.amount || 0);
      weekly.set(k, item);
    }
  }
  const dailyChecks = Array.from(daily.values()).map(x => {
    const expected = money(x.work - x.commission);
    const variance = x.balance === null ? null : money(x.balance - expected);
    if (variance !== null && Math.abs(variance) > 0.01) issues.push({ severity: "warning", scope: "daily_balance", date: x.date, branch: x.branch, department: x.department, variance });
    return { ...x, expected_company_share: expected, balance_variance: variance };
  });
  const weeklyChecks = Array.from(weekly.values()).map(x => {
    const expected = money(x.work - x.commission);
    const balanceVariance = x.balance === null ? null : money(x.balance - expected);
    const collectionVariance = money(x.collections - expected);
    if (balanceVariance !== null && Math.abs(balanceVariance) > 0.01) issues.push({ severity: "warning", scope: "weekly_balance", period_label: x.period_label, branch: x.branch, variance: balanceVariance });
    if (Math.abs(collectionVariance) > 0.01) issues.push({ severity: "review", scope: "collection_variance", period_label: x.period_label, branch: x.branch, variance: collectionVariance, note: "Collection variance is a reconciliation difference, not profit." });
    return { ...x, expected_company_share: expected, balance_variance: balanceVariance, collection_variance: collectionVariance, expense_treatment: x.expenses === null ? "not recorded" : "summary only; detailed schedule must be reconciled before posting" };
  });
  return {
    daily: dailyChecks,
    weekly: weeklyChecks,
    issues,
    controls: {
      balance_is_check_only: true,
      commission_deducted_once: true,
      tips_excluded_from_company_share: true,
      collections_variance_is_not_profit: true,
      expense_summary_not_added_to_detail: true,
      staff_deductions_not_company_income: true
    }
  };
}
module.exports = { reconcileWorkbook };
