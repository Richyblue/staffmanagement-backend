const express = require("express");
const router = express.Router();
const GoogleSheets = require("../controller/GoogleSheetsController");
const authMiddleware = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/requireAdmin");

// OAuth callback is public but protected by a signed, short-lived state token.
router.get("/google-sheets/oauth/callback", GoogleSheets.oauthCallback);

router.use("/google-sheets", authMiddleware, requireAdmin);
router.get("/google-sheets/status", GoogleSheets.getStatus);
router.get("/google-sheets/oauth/start", GoogleSheets.startOAuth);
router.delete("/google-sheets/connection", GoogleSheets.disconnect);
router.post("/google-sheets/spreadsheets", GoogleSheets.registerSpreadsheet);
router.get("/google-sheets/spreadsheets/:connectionId/inspect", GoogleSheets.inspectSpreadsheet);
router.post("/google-sheets/spreadsheets/:connectionId/import-as-is", GoogleSheets.importSpreadsheetAsIs);
router.get("/google-sheets/spreadsheets/:connectionId/imported-data", GoogleSheets.getSpreadsheetImport);
router.get("/google-sheets/imported-data", GoogleSheets.getAllSpreadsheetImports);
router.get("/google-sheets/spreadsheets/:connectionId/mappings", GoogleSheets.getMappings);
router.put("/google-sheets/spreadsheets/:connectionId/mappings", GoogleSheets.saveMappings);
router.post("/google-sheets/spreadsheets/:connectionId/sync", GoogleSheets.requestSync);
router.get("/google-sheets/spreadsheets/:connectionId/sync-jobs", GoogleSheets.getSyncJobs);
router.get("/google-sheets/spreadsheets/:connectionId/sync-jobs/:jobId/logs", GoogleSheets.getSyncJobLogs);

module.exports = router;
