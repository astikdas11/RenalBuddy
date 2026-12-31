const express = require('express');
const userController = require('./user.controller');
const { authenticateJwt } = require('../../middleware/auth.middleware');

const router = express.Router();

router.get('/me', authenticateJwt, userController.getMe);

module.exports = router;
