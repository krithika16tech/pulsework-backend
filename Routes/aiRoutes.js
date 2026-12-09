const express = require('express');
const { summarizeTask, askTask } = require('../Controllers/aiController');
const { protect } = require('../Middleware/authMiddleware');

const router = express.Router();

router.use(protect);

router.post('/summarize/:id', summarizeTask);
router.post('/ask/:id', askTask);

module.exports = router;
