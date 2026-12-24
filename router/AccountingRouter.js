const express = require("express");
const router = express.Router();
const Accounting = require("../controller/AccountingController");
const AccountingImport = require("../controller/AccountingImportController");
const AccountingWorkbookImport = require("../controller/AccountingWorkbookImportController");
const AccountingStaff = require("../controller/AccountingStaffController");
const AccountingTip = require("../controller/AccountingTipController");
const authMiddleware = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/requireAdmin");

// Accounting operations are administrator-only in this initial release.
router.use("/accounting", authMiddleware, requireAdmin);
router.get("/accounting/branches", Accounting.listBranches);
router.get("/accounting/staff", AccountingStaff.listAccountingStaff);
router.get("/accounting/staff-tips/balances", AccountingStaff.getStaffTipBalances);
router.get("/accounting/staff-tips/unallocated", AccountingTip.getUnallocatedTipPool);
router.post("/accounting/staff-tips/allocations", AccountingTip.createTipAllocation);
router.post("/accounting/staff-tips/payout-requests", AccountingTip.requestTipPayout);
router.post("/accounting/import/preview", AccountingImport.preview);
router.get("/accounting/workbook/auto-analysis", AccountingWorkbookImport.getAutomaticWorkbookAnalysis);
router.post("/accounting/workbook/preview", AccountingWorkbookImport.previewWorkbook);
router.post("/accounting/workbook/commit-drafts", AccountingWorkbookImport.commitWorkbookDrafts);
router.post("/accounting/import/commit", AccountingImport.commit);
router.get("/accounting/periods", Accounting.listPeriods);
router.post("/accounting/periods", Accounting.createPeriod);
router.post("/accounting/periods/:id/close", Accounting.closePeriod);
router.get("/accounting/entries", Accounting.listEntries);
router.post("/accounting/entries", Accounting.createEntry);
router.post("/accounting/entries/:id/post", Accounting.postEntry);
router.post("/accounting/entries/:id/void", Accounting.voidEntry);
router.get("/accounting/audit-logs", Accounting.listAuditLogs);
router.get("/accounting/reports/summary", Accounting.getSummary);

module.exports = router;
