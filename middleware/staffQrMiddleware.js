require("dotenv").config();
const jwt = require("jsonwebtoken");

module.exports = (req, res, next) => {
    const header = req.header("Authorization") || "";
    const parts = header.split(" ");
    if (parts.length !== 2 || parts[0] !== "Bearer" || !parts[1]) {
        return res.status(401).json({ message: "A valid staff registration token is required." });
    }
    if (!process.env.JWT_SECRET) {
        return res.status(500).json({ message: "Authentication service is not configured." });
    }
    try {
        const decoded = jwt.verify(parts[1], process.env.JWT_SECRET);
        if (decoded.purpose !== "staff_qr" || String(decoded.staffId) !== String(req.params.id || req.params.staffId)) {
            return res.status(403).json({ message: "This registration link is not valid for this staff record." });
        }
        req.staffQr = decoded;
        return next();
    } catch (error) {
        return res.status(401).json({ message: "Staff registration link is invalid or has expired." });
    }
};
