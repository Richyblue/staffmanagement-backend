const sequelize = require("../config/db");
const Staff = require("./Staff");
const Leave = require("./Leave");
const BankDetails = require("./BankDetails");
const GoogleSheets = require("./GoogleSheets");

// Models are defined and exported here only.
// Database synchronization is handled by server.js using sequelize.sync()
// without alter/force, so importing models cannot modify existing tables.

module.exports = { sequelize, Staff, Leave, BankDetails, ...GoogleSheets };
