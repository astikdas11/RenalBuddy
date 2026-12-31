const express = require('express');
const planController = require('./plan.controller');
const validate = require('../../middleware/validate.middleware');
const { listPlansSchema, getPlanSchema } = require('./plan.validator');

const router = express.Router();

router.get('/', validate(listPlansSchema), planController.listPlans);
router.get('/:planId', validate(getPlanSchema), planController.getPlanById);

module.exports = router;
