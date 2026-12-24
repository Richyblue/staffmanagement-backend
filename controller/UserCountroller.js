require('dotenv').config();
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const User = require('../models/User');

exports.login = async (req, res) => {
    try {
        const { username, password } = req.body;

        // Check if the user exists
        const user = await User.findOne({ where: { username } });
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Validate the password
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        // Generate JWT token
        const token = jwt.sign(
            { id: user.id, role: user.role },
            process.env.JWT_SECRET,
            { expiresIn: '1d' } // Token validity (optional)
        );

        // Determine redirection based on role
        let redirectTo = '';
        if (user.role === 'Admin') {
            redirectTo = '/admin/dashboard';
        } else if (user.role === 'editor') {
            redirectTo = '/cashier/dashboard';
        } else {
            return res.status(403).json({ message: 'Unauthorized role' });
        }

        // Send response with the token and redirection URL
        res.status(200).json({
            message: 'Login successful',
            token,
            role: user.role,
            redirectTo,
        });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({
            message: 'Login failed',
            error: err.message,
        });
    }
};

exports.register = async (req, res) => {
    try {
        const fullname = String(req.body.fullname || "").trim();
        const username = String(req.body.username || "").trim();
        const password = String(req.body.password || "");
        const role = String(req.body.role || "editor").trim();

        if (!fullname || !username || !password) {
            return res.status(400).json({ message: "Full name, username and password are required." });
        }
        if (fullname.length > 120) {
            return res.status(400).json({ message: "Full name must be 120 characters or fewer." });
        }
        if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
            return res.status(400).json({ message: "Username must be 3–40 characters and may contain letters, numbers, dots, underscores or hyphens." });
        }
        if (password.length < 10 || password.length > 128) {
            return res.status(400).json({ message: "Password must be between 10 and 128 characters." });
        }
        if (!["Admin", "editor"].includes(role)) {
            return res.status(400).json({ message: "Invalid role specified." });
        }

        const existingUser = await User.findOne({ where: { username } });
        if (existingUser) {
            return res.status(409).json({ message: "That username is already in use. Choose another username." });
        }

        const hashedPassword = await bcrypt.hash(password, 12);
        const newUser = await User.create({
            username,
            password: hashedPassword,
            fullname,
            role,
        });

        return res.status(201).json({
            message: "User account created successfully.",
            user: {
                id: newUser.id,
                fullname: newUser.fullname,
                username: newUser.username,
                role: newUser.role,
            },
        });
    } catch (error) {
        if (error.name === "SequelizeUniqueConstraintError") {
            return res.status(409).json({ message: "That username is already in use. Choose another username." });
        }
        console.error("Registration error:", error);
        return res.status(500).json({ message: "Registration failed. Please try again." });
    }
};
