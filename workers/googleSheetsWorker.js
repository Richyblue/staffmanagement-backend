require("dotenv").config();

const { Op } = require("sequelize");
const sequelize = require("../config/db");
const Staff = require("../models/Staff");
const { GoogleIntegration, GoogleSpreadsheetConnection, GoogleSheetMapping, GoogleSyncJob, GoogleSyncLog } = require("../models/GoogleSheets");
const { decryptToken } = require("../services/googleTokenCrypto");

const MAX_DATA_ROWS = 5000;
const configuredPollInterval = Number(process.env.GOOGLE_SHEETS_WORKER_POLL_MS || 5000);
const POLL_INTERVAL_MS = Number.isInteger(configuredPollInterval) && configuredPollInterval >= 1000 && configuredPollInterval <= 60000
    ? configuredPollInterval
    : 5000;
const STALE_JOB_MINUTES = 15;
const ALLOWED_FIELDS = new Set([
    "first_name", "last_name", "email", "phone", "country", "state",
    "city", "address", "gender", "marital_status", "language", "dob"
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalizeHeader = (value) => String(value === undefined || value === null ? "" : value).trim().toLocaleLowerCase();
const cellString = (value) => value === undefined || value === null ? "" : String(value).trim();

function parseDateValue(value) {
    if (typeof value === "number" && Number.isFinite(value)) {
        const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
        if (!Number.isFinite(date.getTime())) throw new Error("Date of birth is invalid.");
        return date;
    }
    const text = cellString(value);
    if (!text) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        throw new Error("Date of birth must use YYYY-MM-DD or a Google Sheets date value.");
    }
    const [year, month, day] = text.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        throw new Error("Date of birth is not a valid calendar date.");
    }
    return date;
}

function validateMappedValue(field, value) {
    const text = cellString(value);
    if (!text) return null;
    if (field === "dob") return parseDateValue(value);
    if (field === "email" && (text.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text))) {
        throw new Error("Email address is invalid.");
    }
    if (field === "phone" && text.length > 40) throw new Error("Phone number is too long.");
    if (["first_name", "last_name", "country", "state", "city", "gender", "marital_status", "language"].includes(field) && text.length > 255) {
        throw new Error(field.replace(/_/g, " ") + " is too long.");
    }
    if (field === "address" && text.length > 60000) throw new Error("Address is too long.");
    return text;
}

async function refreshGoogleAccessToken(integration) {
    if (!integration || integration.status !== "connected" || !integration.refreshTokenEncrypted) {
        throw new Error("The Google account connection is not active. Reconnect the account.");
    }
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new Error("Google OAuth client configuration is incomplete.");

    const refreshToken = decryptToken(integration.refreshTokenEncrypted);
    const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: "refresh_token"
        }),
        signal: AbortSignal.timeout(20000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
        if (data.error === "invalid_grant") await integration.update({ status: "error" });
        const error = new Error(data.error_description || "Google access token refresh failed.");
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
    }
    return data.access_token;
}

async function fetchSpreadsheetRows(connection, accessToken) {
    const sheetName = String(connection.worksheetName || "Sheet1");
    const escapedSheetName = "'" + sheetName.replace(/'/g, "''") + "'";
    const startRow = Number(connection.headerRow);
    const endRow = startRow + MAX_DATA_ROWS + 1;
    const range = escapedSheetName + "!A" + startRow + ":ZZ" + endRow;
    const url = new URL("https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(connection.spreadsheetId) + "/values/" + encodeURIComponent(range));
    url.searchParams.set("majorDimension", "ROWS");
    url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
    const response = await fetch(url, {
        headers: { Authorization: "Bearer " + accessToken },
        signal: AbortSignal.timeout(30000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.error && data.error.message ? data.error.message : "Google Sheets API request failed.");
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
    }
    const values = Array.isArray(data.values) ? data.values : [];
    const headers = (values[0] || []).map((value) => String(value === null || value === undefined ? "" : value).trim());
    if (!headers.length || headers.every((header) => !header)) {
        throw new Error("The configured header row is empty. Check the worksheet and header row settings.");
    }
    const normalizedHeaders = headers.map(normalizeHeader);
    if (normalizedHeaders.some((header) => !header)) {
        throw new Error("The header row contains an empty column name. Give every used column a unique header.");
    }
    if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
        throw new Error("The header row contains duplicate column names. Rename duplicates before syncing.");
    }
    if (values.length > MAX_DATA_ROWS + 1) {
        throw new Error("This sync exceeds the " + MAX_DATA_ROWS + " data-row safety limit. Split the spreadsheet into smaller batches.");
    }
    return { headers, normalizedHeaders, rows: values.slice(1) };
}

async function writeRowLog(jobId, rowNumber, employeeCode, action, message, transaction) {
    await GoogleSyncLog.create({
        jobId,
        rowNumber,
        employeeCode: employeeCode ? String(employeeCode).slice(0, 32) : null,
        action,
        message: String(message || "").slice(0, 6000)
    }, transaction ? { transaction } : undefined);
}

async function processDataRow({ job, row, rowNumber, headerIndexes, mappings, seenEmployeeCodes }) {
    const mapped = {};
    for (const mapping of mappings) {
        const index = headerIndexes.get(normalizeHeader(mapping.sourceColumn));
        if (index === undefined) {
            if (mapping.isRequired) throw new Error("Required spreadsheet column \"" + mapping.sourceColumn + "\" was not found.");
            continue;
        }
        const value = validateMappedValue(mapping.targetField, row[index]);
        if (value !== null && value !== "") mapped[mapping.targetField] = value;
        else if (mapping.isRequired) throw new Error("Required value \"" + mapping.sourceColumn + "\" is blank.");
    }

    const employeeCode = cellString(mapped.employee_code).toUpperCase();
    if (!employeeCode) {
        await writeRowLog(job.id, rowNumber, null, "skipped", "Employee ID is blank; no staff record was changed.");
        return "skipped";
    }
    if (employeeCode.length > 32) throw new Error("Employee ID exceeds the 32-character limit.");
    if (seenEmployeeCodes.has(employeeCode)) {
        await writeRowLog(job.id, rowNumber, employeeCode, "skipped", "Duplicate Employee ID in this spreadsheet; the later row was ignored.");
        return "skipped";
    }
    seenEmployeeCodes.add(employeeCode);

    const staff = await Staff.findOne({ where: { employee_code: employeeCode } });
    if (!staff) {
        await writeRowLog(job.id, rowNumber, employeeCode, "skipped", "No existing staff record matches this Employee ID. Automatic staff creation is disabled.");
        return "skipped";
    }

    const changes = {};
    for (const [field, value] of Object.entries(mapped)) {
        if (field === "employee_code" || !ALLOWED_FIELDS.has(field)) continue;
        if (value !== null && value !== "") changes[field] = value;
    }
    if (!Object.keys(changes).length) {
        await writeRowLog(job.id, rowNumber, employeeCode, "skipped", "No non-empty mapped staff fields were available to update.");
        return "skipped";
    }

    await sequelize.transaction(async (transaction) => {
        await staff.update(changes, { transaction, fields: Object.keys(changes), hooks: false });
        await writeRowLog(job.id, rowNumber, employeeCode, "updated", "Updated " + Object.keys(changes).length + " mapped staff field(s).", transaction);
    });
    return "updated";
}

async function processJob(job) {
    let rowsRead = 0;
    let rowsUpdated = 0;
    let rowsSkipped = 0;
    let rowsFailed = 0;

    try {
        const connection = await GoogleSpreadsheetConnection.findByPk(job.connectionId);
        if (!connection || connection.status !== "active") throw new Error("The spreadsheet connection is missing or paused.");
        const integration = await GoogleIntegration.findByPk(connection.integrationId);
        const accessToken = await refreshGoogleAccessToken(integration);
        const mappings = await GoogleSheetMapping.findAll({
            where: { connectionId: connection.id, isEnabled: true },
            order: [["id", "ASC"]]
        });
        const employeeCodeMapping = mappings.find((mapping) => mapping.targetField === "employee_code");
        if (!employeeCodeMapping) throw new Error("An enabled Employee ID mapping is required before synchronization.");

        const sheet = await fetchSpreadsheetRows(connection, accessToken);
        const headerIndexes = new Map(sheet.normalizedHeaders.map((header, index) => [header, index]));
        const missingRequiredHeaders = mappings.filter((mapping) => mapping.isRequired && !headerIndexes.has(normalizeHeader(mapping.sourceColumn)));
        if (missingRequiredHeaders.length) {
            throw new Error("Missing required spreadsheet column(s): " + missingRequiredHeaders.map((item) => item.sourceColumn).join(", "));
        }

        const employeeCodeHeader = normalizeHeader(employeeCodeMapping.sourceColumn);
        if (!headerIndexes.has(employeeCodeHeader)) {
            throw new Error("The mapped Employee ID column " + employeeCodeMapping.sourceColumn + " was not found in the configured header row.");
        }
        const dataRows = sheet.rows;
        rowsRead = dataRows.filter((row) => Array.isArray(row) && row.some((cell) => cellString(cell) !== "")).length;
        await job.update({ rowsRead });
        const seenEmployeeCodes = new Set();

        for (let index = 0; index < dataRows.length; index += 1) {
            const row = dataRows[index];
            const actualRowNumber = Number(connection.headerRow) + index + 1;
            if (!Array.isArray(row) || !row.some((cell) => cellString(cell) !== "")) continue;
            try {
                const action = await processDataRow({ job, row, rowNumber: actualRowNumber, headerIndexes, mappings, seenEmployeeCodes });
                if (action === "updated") rowsUpdated += 1;
                else rowsSkipped += 1;
            } catch (rowError) {
                rowsFailed += 1;
                const codeIndex = headerIndexes.get(normalizeHeader(employeeCodeMapping.sourceColumn));
                const code = codeIndex === undefined ? null : cellString(row[codeIndex]).toUpperCase();
                await writeRowLog(job.id, actualRowNumber, code, "failed", rowError.message);
            }
            await job.update({ rowsRead, rowsUpdated, rowsSkipped, rowsFailed });
        }

        await job.update({
            status: "completed",
            rowsRead,
            rowsUpdated,
            rowsSkipped,
            rowsFailed,
            errorMessage: rowsFailed ? "Completed with " + rowsFailed + " row error(s). Review the row-level sync log." : null,
            completedAt: new Date()
        });
    } catch (error) {
        console.error("Google Sheets sync job " + job.id + " failed:", error.message);
        const attemptCount = Number(job.attemptCount || 1);
        const retryableNetworkError = error.retryable === true ||
            error.name === "TypeError" ||
            error.name === "TimeoutError" ||
            error.name === "AbortError";
        const safeToRetry = rowsUpdated === 0 && rowsSkipped === 0 && rowsFailed === 0;
        if (retryableNetworkError && safeToRetry && attemptCount < 3) {
            const delayMs = Math.min(120000, 30000 * Math.pow(2, attemptCount - 1));
            await job.update({
                status: "queued",
                rowsRead,
                rowsUpdated,
                rowsSkipped,
                rowsFailed,
                errorMessage: "Temporary Google API/network issue. Retry " + (attemptCount + 1) + " scheduled.",
                nextAttemptAt: new Date(Date.now() + delayMs),
                completedAt: null
            });
            return;
        }
        await job.update({
            status: "failed",
            rowsRead,
            rowsUpdated,
            rowsSkipped,
            rowsFailed,
            errorMessage: String(error.message || "Google Sheets synchronization failed.").slice(0, 6000),
            nextAttemptAt: null,
            completedAt: new Date()
        });
    }
}

async function claimNextJob() {
    const candidate = await GoogleSyncJob.findOne({
        where: {
            status: "queued",
            [Op.or]: [
                { nextAttemptAt: null },
                { nextAttemptAt: { [Op.lte]: new Date() } }
            ]
        },
        order: [["createdAt", "ASC"], ["id", "ASC"]]
    });
    if (!candidate) return null;
    const [claimed] = await GoogleSyncJob.update(
        {
            status: "processing",
            attemptCount: Number(candidate.attemptCount || 0) + 1,
            nextAttemptAt: null,
            startedAt: new Date(),
            completedAt: null,
            errorMessage: null
        },
        { where: { id: candidate.id, status: "queued" } }
    );
    if (!claimed) return null;
    return GoogleSyncJob.findByPk(candidate.id);
}

let stopping = false;

function registerShutdownHandlers() {
    const stop = (signal) => {
        stopping = true;
        console.log("Google Sheets worker received " + signal + "; finishing the current job before shutdown.");
    };
    process.once("SIGTERM", () => stop("SIGTERM"));
    process.once("SIGINT", () => stop("SIGINT"));
}

async function failStaleJobs() {
    const staleBefore = new Date(Date.now() - STALE_JOB_MINUTES * 60 * 1000);
    const [failedCount] = await GoogleSyncJob.update(
        {
            status: "failed",
            errorMessage: "The background worker stopped updating this job. Request a new sync after checking the worker service.",
            nextAttemptAt: null,
            completedAt: new Date()
        },
        {
            where: {
                status: "processing",
                updatedAt: { [Op.lte]: staleBefore }
            }
        }
    );
    if (failedCount > 0) {
        console.warn("Marked " + failedCount + " stale Google Sheets sync job(s) as failed.");
    }
}

async function runWorker(options = {}) {
    const handleSignals = options.handleSignals !== false;
    const closeConnection = options.closeConnection !== false;
    stopping = false;
    if (handleSignals) registerShutdownHandlers();
    console.log("Google Sheets sync worker started.");
    await sequelize.authenticate();
    await failStaleJobs();
    while (!stopping) {
        try {
            await failStaleJobs();
            const job = await claimNextJob();
            if (job) {
                console.log("Processing Google Sheets sync job " + job.id + ".");
                await processJob(job);
            } else {
                await sleep(POLL_INTERVAL_MS);
            }
        } catch (error) {
            console.error("Google Sheets worker loop error:", error.message);
            await sleep(POLL_INTERVAL_MS);
        }
    }
    if (closeConnection) await sequelize.close();
    console.log("Google Sheets sync worker stopped.");
}

if (require.main === module) {
    runWorker().catch((error) => {
        console.error("Google Sheets worker could not start:", error);
        process.exit(1);
    });
}

module.exports = { runWorker, processJob, fetchSpreadsheetRows, validateMappedValue };
