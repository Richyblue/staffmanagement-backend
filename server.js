require('dotenv').config();
const express = require("express");
const app = express();
const cors = require("cors");
const bodyParser = require("body-parser");
const passport = require("passport");
const path = require("path");
const sequelize = require('./config/db');

const StaffRouter = require("./router/Staffrouter");
const BankRouter = require("./router/bankrouter");
const Userrouter = require("./router/userRouter");
const EducationRouter = require("./router/educationRouter");
const LeaveRouter = require("./router/LeaveRouter");
const SuspendedRouter = require("./router/SuspendedRouter");
const TerminationRouter = require("./router/TerminationRouter");
const InventoryRoute = require("./router/inventryRouter");
const ExpensisRouter = require("./router/ExpensisRouter");
const CustomerRouter = require("./router/CustomerRouter");
const FileRouter = require("./router/FileRouter");
const GoogleSheetsRouter = require("./router/GoogleSheetsRouter");
const AccountingRouter = require("./router/AccountingRouter");
const { runWorker: runGoogleSheetsWorker } = require("./workers/googleSheetsWorker");

const appOrigins = (process.env.CORS_ORIGINS ||
    "https://staff-management-ebon.vercel.app,http://localhost:3000")
    .split(",")
    .map(origin => origin.trim())
    .filter(Boolean);

const isAllowedStaffManagementVercelDeployment = (origin) => {
    if (!origin) return false;
    try {
        const url = new URL(origin);
        if (url.protocol !== "https:") return false;
        // Allow immutable deployment/preview URLs belonging to this Vercel project.
        // The project slug and team domain are fixed; arbitrary Vercel sites are not allowed.
        return /^staff-management-[a-z0-9-]+-richard-jimmys-projects\.vercel\.app$/i.test(url.hostname);
    } catch {
        return false;
    }
};

app.use(cors({
    origin(origin, callback) {
        // Permit server-to-server and command-line requests without an Origin header.
        if (!origin || appOrigins.includes(origin) || isAllowedStaffManagementVercelDeployment(origin)) {
            return callback(null, true);
        }
        return callback(new Error("Origin not allowed by CORS"));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    optionsSuccessStatus: 204
}));

app.use(bodyParser.json());
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

const port = process.env.PORT || 8000;

app.use('/uploads/images', express.static('uploads', { maxAge: '7d' }));
app.use('/uploads/videos', express.static('uploads', { maxAge: '7d' }));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

app.use(passport.initialize());

app.use('/api/v1/', StaffRouter);
app.use('/api/v1/', BankRouter);
app.use('/api/v1/', Userrouter);
app.use('/api/v1/', EducationRouter);
app.use('/api/v1/', LeaveRouter);
app.use('/api/v1/', SuspendedRouter);
app.use('/api/v1/', TerminationRouter);
app.use('/api/v1/', InventoryRoute);
app.use('/api/v1/', ExpensisRouter);
app.use('/api/v1/', CustomerRouter);
app.use('/api/v1/', FileRouter);
app.use('/api/v1/', GoogleSheetsRouter);
app.use('/api/v1/', AccountingRouter);

sequelize.sync()
    .then(() => {
        console.log('Database synced');
        app.listen(port, () => {
            console.log(`Server is running on port ${port}`);

            // Optional embedded worker for Render Free Web Services.
            // It shares this process and database connection; it is not an always-on service.
            if (String(process.env.ENABLE_GOOGLE_SHEETS_WORKER || "").toLowerCase() === "true") {
                runGoogleSheetsWorker({ handleSignals: false, closeConnection: false })
                    .catch((error) => {
                        console.error("Embedded Google Sheets worker could not start:", error);
                    });
            }
        });
    })
    .catch(error => {
        console.error('Database connection/synchronization failed:', error);
        process.exit(1);
    });
