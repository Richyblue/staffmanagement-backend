require("dotenv").config();
const jwt = require("jsonwebtoken");
const {
    GoogleIntegration,
    GoogleSpreadsheetConnection,
    GoogleSheetMapping,
    GoogleSyncJob,
    GoogleSyncLog,
    GoogleSheetImport
} = require("../models/GoogleSheets");
const { encryptToken, decryptToken } = require("../services/googleTokenCrypto");
const sequelize = require("../config/db");

const ALLOWED_TARGET_FIELDS = new Set([
    "first_name", "last_name", "email", "phone", "country", "state",
    "employee_code", "city", "address", "gender", "marital_status", "language", "dob"
]);

const getGoogleConfig = () => {
    const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = process.env;
    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI || !process.env.JWT_SECRET) {
        throw new Error("Google OAuth environment configuration is incomplete.");
    }
    return { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI };
};

const getAllowedFrontendOrigins = () => {
    const configured = [
        ...(process.env.CORS_ORIGINS || "").split(","),
        process.env.FRONTEND_URL || "https://staff-management-ebon.vercel.app"
    ];
    return Array.from(new Set(configured.map((value) => {
        try {
            return new URL(value.trim()).origin;
        } catch {
            return null;
        }
    }).filter(Boolean)));
};

const resolveFrontendOrigin = (candidate) => {
    const allowedOrigins = getAllowedFrontendOrigins();
    try {
        const requestedOrigin = new URL(candidate).origin;
        if (allowedOrigins.includes(requestedOrigin)) return requestedOrigin;
    } catch {
        // Use the configured frontend fallback when the OAuth state has no valid origin.
    }
    try {
        return new URL(process.env.FRONTEND_URL || "https://staff-management-ebon.vercel.app").origin;
    } catch {
        return "https://staff-management-ebon.vercel.app";
    }
};

const frontendRedirect = (status, origin) => {
    const base = resolveFrontendOrigin(origin);
    return `${base}/integrations?google=${encodeURIComponent(status)}`;
};

const findOwnedConnection = async (connectionId, userId) => {
    const connection = await GoogleSpreadsheetConnection.findByPk(connectionId);
    if (!connection) return null;
    const integration = await GoogleIntegration.findOne({
        where: { id: connection.integrationId, userId, status: "connected" }
    });
    return integration ? connection : null;
};

exports.getStatus = async (req, res) => {
    try {
        const integration = await GoogleIntegration.findOne({
            where: { userId: req.user.id },
            attributes: ["id", "googleEmail", "status", "connectedAt", "createdAt", "updatedAt"]
        });
        const spreadsheets = integration ? await GoogleSpreadsheetConnection.findAll({
            where: { integrationId: integration.id },
            attributes: ["id", "spreadsheetId", "spreadsheetName", "worksheetName", "headerRow", "status", "createdAt"]
        }) : [];
        return res.json({ connected: Boolean(integration && integration.status === "connected"), integration, spreadsheets });
    } catch (error) {
        return res.status(500).json({ message: "Unable to load Google integration status." });
    }
};

exports.startOAuth = async (req, res) => {
    try {
        const config = getGoogleConfig();
        const state = jwt.sign(
            {
                purpose: "google_sheets_oauth",
                userId: req.user.id,
                frontendOrigin: resolveFrontendOrigin(req.headers.origin)
            },
            process.env.JWT_SECRET,
            { expiresIn: "10m", issuer: "staff-management" }
        );
        const params = new URLSearchParams({
            client_id: config.GOOGLE_CLIENT_ID,
            redirect_uri: config.GOOGLE_REDIRECT_URI,
            response_type: "code",
            scope: "openid email https://www.googleapis.com/auth/spreadsheets",
            access_type: "offline",
            prompt: "consent",
            include_granted_scopes: "true",
            state
        });
        return res.json({ authorizationUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

exports.oauthCallback = async (req, res) => {
    let callbackFrontendOrigin = null;
    try {
        const { code, state } = req.query;
        if (!state) return res.redirect(frontendRedirect("invalid_state"));

        const decoded = jwt.verify(state, process.env.JWT_SECRET, { issuer: "staff-management" });
        if (decoded.purpose !== "google_sheets_oauth" || !decoded.userId) {
            return res.redirect(frontendRedirect("invalid_state"));
        }
        callbackFrontendOrigin = resolveFrontendOrigin(decoded.frontendOrigin);

        if (req.query.error) return res.redirect(frontendRedirect("cancelled", callbackFrontendOrigin));
        if (!code) return res.redirect(frontendRedirect("invalid_callback", callbackFrontendOrigin));

        const config = getGoogleConfig();
        const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                code,
                client_id: config.GOOGLE_CLIENT_ID,
                client_secret: config.GOOGLE_CLIENT_SECRET,
                redirect_uri: config.GOOGLE_REDIRECT_URI,
                grant_type: "authorization_code"
            })
        });
        const tokenData = await tokenResponse.json();
        if (!tokenResponse.ok || !tokenData.access_token) {
            console.error("Google OAuth token exchange failed:", tokenData.error || tokenResponse.status);
            return res.redirect(frontendRedirect("connection_failed", callbackFrontendOrigin));
        }

        const tokenInfoResponse = await fetch("https://oauth2.googleapis.com/tokeninfo?access_token=" + encodeURIComponent(tokenData.access_token));
        const tokenInfo = tokenInfoResponse.ok ? await tokenInfoResponse.json() : {};
        const grantedScopes = String(tokenInfo.scope || tokenData.scope || "").split(/\s+/).filter(Boolean);
        const requiredSheetsScope = "https://www.googleapis.com/auth/spreadsheets";
        if (!grantedScopes.includes(requiredSheetsScope)) {
            console.error("Google OAuth completed without the required Sheets scope.", {
                grantedScopes,
                tokenInfoError: tokenInfo.error || null
            });
            return res.redirect(frontendRedirect("insufficient_scope", callbackFrontendOrigin));
        }

        const profileResponse = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
            headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        const profile = profileResponse.ok ? await profileResponse.json() : {};

        const existing = await GoogleIntegration.findOne({ where: { userId: decoded.userId } });
        const refreshToken = tokenData.refresh_token
            ? encryptToken(tokenData.refresh_token)
            : existing?.refreshTokenEncrypted;

        if (!refreshToken) {
            return res.redirect(frontendRedirect("refresh_token_missing", callbackFrontendOrigin));
        }

        await GoogleIntegration.upsert({
            userId: decoded.userId,
            googleEmail: profile.email || existing?.googleEmail || null,
            refreshTokenEncrypted: refreshToken,
            scopes: grantedScopes.join(" "),
            status: "connected",
            connectedAt: new Date()
        });

        return res.redirect(frontendRedirect("connected", callbackFrontendOrigin));
    } catch (error) {
        console.error("Google OAuth callback failed:", error.message);
        return res.redirect(frontendRedirect("connection_failed", callbackFrontendOrigin));
    }
};

exports.disconnect = async (req, res) => {
    try {
        const integration = await GoogleIntegration.findOne({ where: { userId: req.user.id } });
        if (!integration) return res.status(404).json({ message: "No Google account is connected." });
        if (integration.refreshTokenEncrypted) {
            try {
                const refreshToken = decryptToken(integration.refreshTokenEncrypted);
                await fetch("https://oauth2.googleapis.com/revoke", {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({ token: refreshToken })
                });
            } catch (revokeError) {
                console.warn("Google token revocation could not be confirmed:", revokeError.message);
            }
        }
        await sequelize.transaction(async (transaction) => {
            await integration.update(
                { status: "disconnected", refreshTokenEncrypted: null },
                { transaction }
            );
            await GoogleSpreadsheetConnection.update(
                { status: "paused" },
                { where: { integrationId: integration.id }, transaction }
            );
        });
        return res.json({ message: "Google account disconnected and its spreadsheet connections paused." });
    } catch (error) {
        return res.status(500).json({ message: "Unable to disconnect Google account." });
    }
};

exports.registerSpreadsheet = async (req, res) => {
    try {
        const { spreadsheetId, spreadsheetName, worksheetName, headerRow } = req.body;
        if (!spreadsheetId || !/^[a-zA-Z0-9_-]{20,}$/.test(spreadsheetId)) {
            return res.status(400).json({ message: "A valid Google Spreadsheet ID is required." });
        }
        const integration = await GoogleIntegration.findOne({
            where: { userId: req.user.id, status: "connected" }
        });
        if (!integration) return res.status(409).json({ message: "Connect a Google account before adding a spreadsheet." });

        const rowNumber = Number(headerRow || 1);
        if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > 100) {
            return res.status(400).json({ message: "Header row must be between 1 and 100." });
        }

        const [connection, created] = await GoogleSpreadsheetConnection.findOrCreate({
            where: { spreadsheetId },
            defaults: {
                integrationId: integration.id,
                spreadsheetName: String(spreadsheetName || "").slice(0, 255) || null,
                worksheetName: String(worksheetName || "Sheet1").slice(0, 100),
                headerRow: rowNumber,
                createdBy: req.user.id
            }
        });
        if (!created && connection.integrationId !== integration.id) {
            return res.status(409).json({ message: "This spreadsheet is already registered to another connection." });
        }
        if (!created) {
            await connection.update({
                spreadsheetName: String(spreadsheetName || connection.spreadsheetName || "").slice(0, 255) || null,
                worksheetName: String(worksheetName || connection.worksheetName).slice(0, 100),
                headerRow: rowNumber,
                status: "active"
            });
        }
        return res.status(created ? 201 : 200).json({ message: created ? "Spreadsheet registered." : "Spreadsheet settings updated.", spreadsheet: connection });
    } catch (error) {
        console.error("Spreadsheet registration failed:", error.message);
        return res.status(500).json({ message: "Unable to register spreadsheet." });
    }
};

exports.importSpreadsheetAsIs = async (req, res) => {
    try {
        const connection = await findOwnedConnection(req.params.connectionId, req.user.id);
        if (!connection) return res.status(404).json({ message: "Spreadsheet connection not found." });
        const integration = await GoogleIntegration.findOne({
            where: { id: connection.integrationId, userId: req.user.id, status: "connected" }
        });
        if (!integration) return res.status(409).json({ message: "Reconnect the Google account before importing this spreadsheet." });

        const refreshToken = decryptToken(integration.refreshTokenEncrypted);
        const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: process.env.GOOGLE_CLIENT_ID,
                client_secret: process.env.GOOGLE_CLIENT_SECRET,
                refresh_token: refreshToken,
                grant_type: "refresh_token"
            }),
            signal: AbortSignal.timeout(20000)
        });
        const tokenData = await tokenResponse.json().catch(() => ({}));
        if (!tokenResponse.ok || !tokenData.access_token) {
            return res.status(502).json({ message: tokenData.error_description || "Unable to refresh Google access." });
        }

        const authHeaders = { Authorization: "Bearer " + tokenData.access_token };
        const metadataUrl = new URL("https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(connection.spreadsheetId));
        metadataUrl.searchParams.set("fields", "properties.title,sheets(properties(sheetId,title,index,gridProperties(rowCount,columnCount)))");
        const metadataResponse = await fetch(metadataUrl, { headers: authHeaders, signal: AbortSignal.timeout(30000) });
        const metadata = await metadataResponse.json().catch(() => ({}));
        if (!metadataResponse.ok) {
            return res.status(502).json({ message: metadata.error?.message || "Unable to read spreadsheet worksheet tabs." });
        }

        const worksheets = (metadata.sheets || [])
            .map((sheet) => sheet.properties)
            .filter((properties) => properties && properties.title)
            .sort((a, b) => Number(a.index || 0) - Number(b.index || 0));
        if (!worksheets.length) return res.status(422).json({ message: "No worksheets were found in this spreadsheet." });

        const ranges = worksheets.map((sheet) => "'" + sheet.title.replace(/'/g, "''") + "'");
        const batchUrl = new URL("https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(connection.spreadsheetId) + "/values:batchGet");
        batchUrl.searchParams.set("majorDimension", "ROWS");
        batchUrl.searchParams.set("valueRenderOption", "FORMATTED_VALUE");
        ranges.forEach((range) => batchUrl.searchParams.append("ranges", range));
        const valuesResponse = await fetch(batchUrl, { headers: authHeaders, signal: AbortSignal.timeout(60000) });
        const valuesData = await valuesResponse.json().catch(() => ({}));
        if (!valuesResponse.ok) {
            return res.status(502).json({ message: valuesData.error?.message || "Google Sheets could not return worksheet values." });
        }

        const valueRanges = valuesData.valueRanges || [];
        const importedAt = new Date();
        const saved = [];
        for (let index = 0; index < worksheets.length; index += 1) {
            const worksheet = worksheets[index];
            const values = Array.isArray(valueRanges[index]?.values) ? valueRanges[index].values : [];
            const maxColumns = Math.max(
                Number(worksheet.gridProperties?.columnCount || 0),
                values.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), 0)
            );
            const headerIndex = Math.max(0, Math.min(Number(connection.headerRow || 1) - 1, Math.max(values.length - 1, 0)));
            const headers = values[headerIndex] || [];
            const [snapshot] = await GoogleSheetImport.findOrCreate({
                where: { connectionId: connection.id, worksheetName: worksheet.title },
                defaults: {
                    connectionId: connection.id,
                    worksheetName: worksheet.title,
                    spreadsheetName: metadata.properties?.title || connection.spreadsheetName,
                    headers,
                    rows: values,
                    rowCount: values.length,
                    columnCount: maxColumns,
                    importedAt
                }
            });
            await snapshot.update({
                spreadsheetName: metadata.properties?.title || connection.spreadsheetName,
                headers,
                rows: values,
                rowCount: values.length,
                columnCount: maxColumns,
                importedAt
            });
            saved.push(snapshot);
        }

        await connection.update({
            spreadsheetName: metadata.properties?.title || connection.spreadsheetName,
            worksheetName: worksheets[0].title,
            status: "active"
        });
        return res.json({
            message: "All " + saved.length + " worksheets were imported and saved without changing their original columns or row order.",
            spreadsheetName: metadata.properties?.title || connection.spreadsheetName,
            worksheetCount: saved.length,
            imports: saved
        });
    } catch (error) {
        console.error("Google Sheets full workbook import failed:", error.message);
        return res.status(500).json({ message: error.message || "Unable to import all spreadsheet worksheets." });
    }
};

exports.getAllSpreadsheetImports = async (req, res) => {
    try {
        const integration = await GoogleIntegration.findOne({
            where: { userId: req.user.id },
            attributes: ["id"]
        });
        if (!integration) return res.json({ imports: [] });
        const connections = await GoogleSpreadsheetConnection.findAll({
            where: { integrationId: integration.id },
            attributes: ["id", "spreadsheetId", "spreadsheetName", "worksheetName", "status"]
        });
        if (!connections.length) return res.json({ imports: [] });
        const connectionIds = connections.map((item) => item.id);
        const imports = await GoogleSheetImport.findAll({
            where: { connectionId: connectionIds },
            order: [["importedAt", "DESC"]],
            attributes: ["id", "connectionId", "worksheetName", "spreadsheetName", "headers", "rows", "rowCount", "columnCount", "importedAt"]
        });
        const connectionMap = new Map(connections.map((item) => [String(item.id), item]));
        return res.json({
            imports: imports.map((item) => ({
                ...item.toJSON(),
                spreadsheetId: connectionMap.get(String(item.connectionId))?.spreadsheetId || null,
                connectionStatus: connectionMap.get(String(item.connectionId))?.status || "paused"
            }))
        });
    } catch (error) {
        console.error("Loading all imported Google Sheets failed:", error.message);
        return res.status(500).json({ message: "Unable to load imported spreadsheets." });
    }
};

exports.getSpreadsheetImport = async (req, res) => {
    try {
        const connection = await findOwnedConnection(req.params.connectionId, req.user.id);
        if (!connection) return res.status(404).json({ message: "Spreadsheet connection not found." });
        const worksheetName = String(req.query.worksheetName || connection.worksheetName);
        const imported = await GoogleSheetImport.findOne({
            where: { connectionId: connection.id, worksheetName },
            attributes: ["id", "connectionId", "worksheetName", "spreadsheetName", "headers", "rows", "rowCount", "columnCount", "importedAt"]
        });
        if (!imported) return res.status(404).json({ message: "This worksheet has not been imported yet." });
        return res.json({ import: imported });
    } catch (error) {
        return res.status(500).json({ message: "Unable to load imported spreadsheet data." });
    }
};

exports.getMappings = async (req, res) => {
    try {
        const connection = await findOwnedConnection(req.params.connectionId, req.user.id);
        if (!connection) return res.status(404).json({ message: "Spreadsheet connection not found." });
        const mappings = await GoogleSheetMapping.findAll({ where: { connectionId: connection.id }, order: [["id", "ASC"]] });
        return res.json({ allowedFields: Array.from(ALLOWED_TARGET_FIELDS), mappings });
    } catch (error) {
        return res.status(500).json({ message: "Unable to load column mappings." });
    }
};

exports.saveMappings = async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
        const connection = await findOwnedConnection(req.params.connectionId, req.user.id);
        if (!connection) {
            await transaction.rollback();
            return res.status(404).json({ message: "Spreadsheet connection not found." });
        }
        const mappings = req.body.mappings;
        if (!Array.isArray(mappings) || mappings.length === 0 || mappings.length > 40) {
            await transaction.rollback();
            return res.status(400).json({ message: "Provide between 1 and 40 column mappings." });
        }

        const sourceColumns = new Set();
        const targetFields = new Set();
        for (const mapping of mappings) {
            const source = String(mapping.sourceColumn || "").trim();
            const target = String(mapping.targetField || "").trim();
            if (!source || source.length > 120 || !ALLOWED_TARGET_FIELDS.has(target)) {
                await transaction.rollback();
                return res.status(400).json({ message: "A mapping contains an unsupported source column or target field." });
            }
            if (sourceColumns.has(source) || targetFields.has(target)) {
                await transaction.rollback();
                return res.status(400).json({ message: "Each source column and target field can only be mapped once." });
            }
            sourceColumns.add(source);
            targetFields.add(target);
        }

        await GoogleSheetMapping.destroy({ where: { connectionId: connection.id }, transaction });
        const rows = mappings.map((mapping) => ({
            connectionId: connection.id,
            sourceColumn: String(mapping.sourceColumn).trim(),
            targetField: String(mapping.targetField).trim(),
            isEnabled: mapping.isEnabled !== false,
            isRequired: mapping.isRequired === true
        }));
        await GoogleSheetMapping.bulkCreate(rows, { transaction });
        await transaction.commit();
        return res.json({ message: "Column mappings saved.", count: rows.length });
    } catch (error) {
        if (!transaction.finished) await transaction.rollback();
        console.error("Saving Google Sheet mappings failed:", error.message);
        return res.status(500).json({ message: "Unable to save column mappings." });
    }
};

exports.requestSync = async (req, res) => {
    try {
        const connection = await findOwnedConnection(req.params.connectionId, req.user.id);
        if (!connection) return res.status(404).json({ message: "Spreadsheet connection not found." });
        if (connection.status !== "active") return res.status(409).json({ message: "This spreadsheet connection is paused. Activate it before requesting a sync." });
        const employeeCodeMapping = await GoogleSheetMapping.findOne({
            where: { connectionId: connection.id, targetField: "employee_code", isEnabled: true }
        });
        if (!employeeCodeMapping) return res.status(409).json({ message: "An enabled Employee ID mapping is required before requesting a sync." });
        const job = await GoogleSyncJob.create({
            connectionId: connection.id,
            requestedBy: req.user.id,
            status: "queued"
        });
        return res.status(202).json({ message: "Sync request queued. The background worker will process it shortly.", job });
    } catch (error) {
        return res.status(500).json({ message: "Unable to queue sync request." });
    }
};

exports.getSyncJobs = async (req, res) => {
    try {
        const connection = await findOwnedConnection(req.params.connectionId, req.user.id);
        if (!connection) return res.status(404).json({ message: "Spreadsheet connection not found." });
        const jobs = await GoogleSyncJob.findAll({
            where: { connectionId: connection.id },
            order: [["createdAt", "DESC"]],
            limit: 50
        });
        return res.json({ jobs });
    } catch (error) {
        return res.status(500).json({ message: "Unable to load sync history." });
    }
};


exports.getSyncJobLogs = async (req, res) => {
    try {
        const connection = await findOwnedConnection(req.params.connectionId, req.user.id);
        if (!connection) return res.status(404).json({ message: "Spreadsheet connection not found." });
        const job = await GoogleSyncJob.findOne({
            where: { id: req.params.jobId, connectionId: connection.id }
        });
        if (!job) return res.status(404).json({ message: "Sync job not found." });
        const logs = await GoogleSyncLog.findAll({
            where: { jobId: job.id },
            order: [["rowNumber", "ASC"], ["id", "ASC"]],
            limit: 500
        });
        return res.json({ job, logs, truncated: logs.length === 500 });
    } catch (error) {
        return res.status(500).json({ message: "Unable to load sync row details." });
    }
};


const AUTO_FIELD_ALIASES = {
    employee_code: ["employee id", "employee code", "staff id", "staff code", "employee no", "staff no", "id"],
    first_name: ["first name", "firstname", "given name"],
    last_name: ["last name", "lastname", "surname", "family name"],
    email: ["email", "email address", "e-mail"],
    phone: ["phone", "phone number", "mobile", "mobile number", "telephone"],
    country: ["country"],
    state: ["state", "state of residence"],
    city: ["city", "town"],
    address: ["address", "residential address", "home address"],
    gender: ["gender", "sex"],
    marital_status: ["marital status", "marital"],
    language: ["language", "preferred language"],
    dob: ["dob", "date of birth", "birth date"]
};

const normalizeSheetHeader = (value) => String(value == null ? "" : value)
    .trim().toLowerCase().replace(/[\\s_./-]+/g, " ");

const detectHeaderRow = (rows) => {
    let best = { rowIndex: -1, headers: [], score: -1, mappings: [] };
    rows.slice(0, 20).forEach((row, rowIndex) => {
        const headers = (Array.isArray(row) ? row : []).map((cell) => String(cell == null ? "" : cell).trim());
        const nonEmpty = headers.filter(Boolean);
        if (nonEmpty.length < 2) return;
        const normalized = nonEmpty.map(normalizeSheetHeader);
        if (new Set(normalized).size !== normalized.length) return;
        const mappings = [];
        headers.forEach((header) => {
            const key = normalizeSheetHeader(header);
            const match = Object.entries(AUTO_FIELD_ALIASES).find(([, aliases]) => aliases.includes(key));
            if (header && match && ALLOWED_TARGET_FIELDS.has(match[0]) && !mappings.some((item) => item.targetField === match[0])) {
                mappings.push({ sourceColumn: header, targetField: match[0], isEnabled: true, isRequired: match[0] === "employee_code" });
            }
        });
        const hasEmployeeId = mappings.some((item) => item.targetField === "employee_code");
        const score = mappings.length * 10 + nonEmpty.length + (hasEmployeeId ? 100 : 0);
        if (score > best.score) best = { rowIndex, headers, score, mappings };
    });
    return best.rowIndex < 0 ? null : best;
};

exports.inspectSpreadsheet = async (req, res) => {
    try {
        const connection = await findOwnedConnection(req.params.connectionId, req.user.id);
        if (!connection) return res.status(404).json({ message: "Spreadsheet connection not found." });
        const integration = await GoogleIntegration.findOne({
            where: { id: connection.integrationId, userId: req.user.id, status: "connected" }
        });
        if (!integration) return res.status(409).json({ message: "Reconnect the Google account before inspecting this spreadsheet." });

        const refreshToken = decryptToken(integration.refreshTokenEncrypted);
        const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: process.env.GOOGLE_CLIENT_ID,
                client_secret: process.env.GOOGLE_CLIENT_SECRET,
                refresh_token: refreshToken,
                grant_type: "refresh_token"
            }),
            signal: AbortSignal.timeout(20000)
        });
        const tokenData = await tokenResponse.json().catch(() => ({}));
        if (!tokenResponse.ok || !tokenData.access_token) {
            if (tokenData.error === "invalid_grant") await integration.update({ status: "error" });
            return res.status(502).json({ message: tokenData.error_description || "Unable to refresh Google access. Reconnect the Google account." });
        }

        const metadataUrl = new URL("https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(connection.spreadsheetId));
        metadataUrl.searchParams.set("fields", "properties(title),sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))");
        const metadataResponse = await fetch(metadataUrl, {
            headers: { Authorization: "Bearer " + tokenData.access_token },
            signal: AbortSignal.timeout(20000)
        });
        const metadata = await metadataResponse.json().catch(() => ({}));
        if (!metadataResponse.ok) {
            const googleError = metadata.error || {};
            const reason = googleError.errors?.[0]?.reason || googleError.status || "UNKNOWN";
            console.error("Google Sheets metadata request failed:", {
                httpStatus: metadataResponse.status,
                reason,
                message: googleError.message || "No Google error message",
                grantedScopes: integration.scopes || null
            });
            return res.status(502).json({
                message: googleError.message || "Google rejected spreadsheet access.",
                googleStatus: metadataResponse.status,
                googleReason: reason,
                grantedScopes: integration.scopes || null,
                requiredScope: "https://www.googleapis.com/auth/spreadsheets"
            });
        }

        const worksheets = [];
        for (const item of (metadata.sheets || []).slice(0, 20)) {
            const title = item.properties?.title;
            if (!title) continue;
            const range = "'" + title.replace(/'/g, "''") + "'!A1:ZZ20";
            const valuesUrl = new URL("https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(connection.spreadsheetId) + "/values/" + encodeURIComponent(range));
            valuesUrl.searchParams.set("majorDimension", "ROWS");
            valuesUrl.searchParams.set("valueRenderOption", "FORMATTED_VALUE");
            const valuesResponse = await fetch(valuesUrl, {
                headers: { Authorization: "Bearer " + tokenData.access_token },
                signal: AbortSignal.timeout(20000)
            });
            const valuesData = await valuesResponse.json().catch(() => ({}));
            if (!valuesResponse.ok) {
                worksheets.push({ title, error: valuesData.error?.message || "Unable to read this worksheet." });
                continue;
            }
            const rows = Array.isArray(valuesData.values) ? valuesData.values : [];
            const detected = detectHeaderRow(rows);
            const headerIndex = detected?.rowIndex ?? -1;
            worksheets.push({
                title,
                sheetId: item.properties.sheetId,
                rowCount: item.properties.gridProperties?.rowCount || null,
                columnCount: item.properties.gridProperties?.columnCount || null,
                detected: Boolean(detected),
                headerRow: detected ? headerIndex + 1 : null,
                headers: detected?.headers || [],
                mappings: detected?.mappings || [],
                employeeIdFound: Boolean(detected?.mappings.some((mapping) => mapping.targetField === "employee_code")),
                sampleRows: detected ? rows.slice(headerIndex + 1, headerIndex + 4) : rows.slice(0, 3)
            });
        }
        return res.json({
            spreadsheetName: metadata.properties?.title || connection.spreadsheetName,
            worksheets,
            message: "Spreadsheet inspected. Review the detected worksheet and columns before saving."
        });
    } catch (error) {
        console.error("Google spreadsheet inspection failed:", error.message);
        return res.status(500).json({ message: error.message || "Unable to inspect this spreadsheet." });
    }
};
