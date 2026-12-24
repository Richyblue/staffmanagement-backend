const DataTypes = require("sequelize");
const sequelize = require("../config/db");

const GoogleIntegration = sequelize.define("google_integration", {
    userId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    googleEmail: { type: DataTypes.STRING, allowNull: true },
    refreshTokenEncrypted: { type: DataTypes.TEXT, allowNull: true },
    scopes: { type: DataTypes.TEXT, allowNull: true },
    status: { type: DataTypes.ENUM("connected", "disconnected", "error"), allowNull: false, defaultValue: "connected" },
    connectedAt: { type: DataTypes.DATE, allowNull: true }
});

const GoogleSpreadsheetConnection = sequelize.define("google_spreadsheet_connection", {
    integrationId: { type: DataTypes.INTEGER, allowNull: false },
    spreadsheetId: { type: DataTypes.STRING(180), allowNull: false, unique: true },
    spreadsheetName: { type: DataTypes.STRING, allowNull: true },
    worksheetName: { type: DataTypes.STRING, allowNull: false, defaultValue: "Sheet1" },
    headerRow: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.ENUM("active", "paused"), allowNull: false, defaultValue: "active" },
    createdBy: { type: DataTypes.INTEGER, allowNull: false }
});

const GoogleSheetMapping = sequelize.define("google_sheet_mapping", {
    connectionId: { type: DataTypes.INTEGER, allowNull: false },
    sourceColumn: { type: DataTypes.STRING(120), allowNull: false },
    targetField: { type: DataTypes.STRING(80), allowNull: false },
    isEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    isRequired: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
}, {
    indexes: [{ unique: true, fields: ["connectionId", "sourceColumn"] }]
});

const GoogleSyncJob = sequelize.define("google_sync_job", {
    connectionId: { type: DataTypes.INTEGER, allowNull: false },
    requestedBy: { type: DataTypes.INTEGER, allowNull: false },
    status: { type: DataTypes.ENUM("queued", "processing", "completed", "failed", "cancelled"), allowNull: false, defaultValue: "queued" },
    attemptCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    nextAttemptAt: { type: DataTypes.DATE, allowNull: true },
    rowsRead: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    rowsCreated: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    rowsUpdated: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    rowsSkipped: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    rowsFailed: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    errorMessage: { type: DataTypes.TEXT, allowNull: true },
    startedAt: { type: DataTypes.DATE, allowNull: true },
    completedAt: { type: DataTypes.DATE, allowNull: true }
});

const GoogleSheetImport = sequelize.define("google_sheet_import", {
    connectionId: { type: DataTypes.INTEGER, allowNull: false },
    worksheetName: { type: DataTypes.STRING(100), allowNull: false },
    spreadsheetName: { type: DataTypes.STRING(255), allowNull: true },
    headers: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    rows: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    rowCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    columnCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    importedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    indexes: [{ unique: true, fields: ["connectionId", "worksheetName"] }]
});

const GoogleSyncLog = sequelize.define("google_sync_log", {
    jobId: { type: DataTypes.INTEGER, allowNull: false },
    rowNumber: { type: DataTypes.INTEGER, allowNull: true },
    employeeCode: { type: DataTypes.STRING(32), allowNull: true },
    action: { type: DataTypes.ENUM("created", "updated", "skipped", "failed"), allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: false }
});

module.exports = {
    GoogleIntegration,
    GoogleSpreadsheetConnection,
    GoogleSheetMapping,
    GoogleSyncJob,
    GoogleSyncLog,
    GoogleSheetImport
};
