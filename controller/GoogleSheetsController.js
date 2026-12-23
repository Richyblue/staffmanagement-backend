require("dotenv").config();
const jwt = require("jsonwebtoken");
const {
    GoogleIntegration,
    GoogleSpreadsheetConnection,
    GoogleSheetMapping,
    GoogleSyncJob,
    GoogleSyncLog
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
            scope: "openid email https://www.googleapis.com/auth/spreadsheets.readonly",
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
            scopes: tokenData.scope || existing?.scopes || null,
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

        const employeeCodeMapping = mappings.find((mapping) =>
            String(mapping.targetField || "").trim() === "employee_code" && mapping.isEnabled !== false
        );
        if (!employeeCodeMapping) {
            await transaction.rollback();
            return res.status(400).json({ message: "Map a spreadsheet column to Employee ID (employee_code). This is required to match existing staff safely." });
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
