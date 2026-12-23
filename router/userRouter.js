const express = require("express");
const router = express.Router();
const User = require("../controller/UserCountroller");
const authMiddleware = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/requireAdmin");

router.post('/login', User.login);

// Account creation is restricted to authenticated administrators.
// Initial administrator provisioning must be performed securely outside this public route.
router.post('/register', authMiddleware, requireAdmin, User.register);

module.exports = router;
