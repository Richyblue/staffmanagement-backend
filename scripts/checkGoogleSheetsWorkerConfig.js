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
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_TOKEN_ENCRYPTION_KEY"
];

function validateEnvironment() {
    const missing = requiredEnvironment.filter((key) => !String(process.env[key] || "").trim());
    if (missing.length) {
        throw new Error("Missing required environment variable(s): " + missing.join(", "));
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

function getTableName(model) {
    const table = model.getTableName();
    return typeof table === "string" ? table : table.tableName;
}

async function validateDatabaseSchema(models) {
    const queryInterface = sequelize.getQueryInterface();
    const existingTables = await queryInterface.showAllTables();
    const existing = new Set(existingTables.map((table) =>
        String(typeof table === "string" ? table : table.tableName).toLowerCase()
    ));

    const missingTables = models
        .map(getTableName)
        .filter((table) => !existing.has(String(table).toLowerCase()));

    if (missingTables.length) {
        throw new Error(
            "Required database table(s) are missing: " + missingTables.join(", ") +
            ". Apply the reviewed database schema changes after taking a backup, then run this check again."
        );
    }

    const schemaProblems = [];
    for (const model of models) {
        const tableName = getTableName(model);
        const actualColumns = await queryInterface.describeTable(tableName);
        const actual = new Set(Object.keys(actualColumns).map((column) => column.toLowerCase()));
        const expected = Object.values(model.rawAttributes)
            .map((attribute) => String(attribute.field || attribute.fieldName).toLowerCase());
        const missingColumns = expected.filter((column) => !actual.has(column));
        if (missingColumns.length) {
            schemaProblems.push(tableName + ": " + missingColumns.join(", "));
        }
    }

    if (schemaProblems.length) {
        throw new Error("Database table(s) are missing model columns: " + schemaProblems.join(" | "));
    }
}

async function main() {
    validateEnvironment();
    console.log("Google Sheets worker environment variables: OK");

    await sequelize.authenticate();
    console.log("Database connection: OK");

    const models = [
        Staff,
        GoogleIntegration,
        GoogleSpreadsheetConnection,
        GoogleSheetMapping,
        GoogleSyncJob,
        GoogleSyncLog
    ];

    await validateDatabaseSchema(models);
    console.log("Required staff and Google Sheets tables and columns: OK");
    console.log("Preflight passed. This check did not modify the database.");
}

main()
    .catch((error) => {
        console.error("Google Sheets worker preflight failed:", error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await sequelize.close();
    });
