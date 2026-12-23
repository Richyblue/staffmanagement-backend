require("dotenv").config();

const sequelize = require("../config/db");
const Staff = require("../models/Staff");
const {
    GoogleIntegration,
    GoogleSpreadsheetConnection,
    GoogleSheetMapping,
    GoogleSyncJob,
    GoogleSyncLog
} = require("../models/GoogleSheets");

const requiredEnvironment = [
    "DB_NAME",
    "DB_USERNAME",
    "DB_HOST",
    "DIALECT",
    "JWT_SECRET",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REDIRECT_URI",
    "GOOGLE_TOKEN_ENCRYPTION_KEY"
];

function validateEnvironment() {
    const missing = requiredEnvironment.filter((key) => !String(process.env[key] || "").trim());
    if (missing.length) {
        throw new Error("Missing required environment variable(s): " + missing.join(", "));
    }

    let redirect;
    try {
        redirect = new URL(process.env.GOOGLE_REDIRECT_URI);
    } catch {
        throw new Error("GOOGLE_REDIRECT_URI must be a valid absolute URL.");
    }
    if (!["http:", "https:"].includes(redirect.protocol)) {
        throw new Error("GOOGLE_REDIRECT_URI must use HTTP or HTTPS.");
    }

    let encryptionKey;
    try {
        encryptionKey = Buffer.from(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY, "base64");
    } catch {
        throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must be base64-encoded.");
    }
    if (encryptionKey.length !== 32) {
        throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes.");
    }

    const pollInterval = Number(process.env.GOOGLE_SHEETS_WORKER_POLL_MS || 5000);
    if (!Number.isInteger(pollInterval) || pollInterval < 1000 || pollInterval > 60000) {
        throw new Error("GOOGLE_SHEETS_WORKER_POLL_MS must be an integer between 1000 and 60000.");
    }
}

async function main() {
    validateEnvironment();
    console.log("Google Sheets worker environment variables: OK");

    await sequelize.authenticate();
    console.log("Database connection: OK");

    const requiredTables = [
        Staff,
        GoogleIntegration,
        GoogleSpreadsheetConnection,
        GoogleSheetMapping,
        GoogleSyncJob,
        GoogleSyncLog
    ].map((model) => {
        const table = model.getTableName();
        return typeof table === "string" ? table : table.tableName;
    });

    const existingTables = await sequelize.getQueryInterface().showAllTables();
    const existing = new Set(existingTables.map((table) =>
        String(typeof table === "string" ? table : table.tableName).toLowerCase()
    ));
    const missingTables = requiredTables.filter((table) => !existing.has(String(table).toLowerCase()));

    if (missingTables.length) {
        throw new Error(
            "Required database table(s) are missing: " + missingTables.join(", ") +
            ". Deploy the backend schema changes after taking a database backup, then run this check again."
        );
    }

    console.log("Required staff and Google Sheets tables: OK");
    console.log("Preflight passed. The worker is ready to start; this check did not modify the database.");
}

main()
    .catch((error) => {
        console.error("Google Sheets worker preflight failed:", error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await sequelize.close();
    });
