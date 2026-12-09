const express = require('express');
const {
  getTasks,
  createTask,
  getTaskById,
  updateTask,
  deleteTask,
  uploadAttachment,
  deleteAttachment,
  getAttachmentFile,
  getActivities,
  getAnalytics,
} = require('../Controllers/taskController');
const { protect } = require('../Middleware/authMiddleware');
const { handleAttachmentUpload } = require('../Middleware/uploadMiddleware');

const router = express.Router();

router.use(protect);

router.get('/activities', getActivities);
router.get('/analytics', getAnalytics);

router.route('/').get(getTasks).post(createTask);

router.route('/:id').get(getTaskById).put(updateTask).delete(deleteTask);

router.post('/:id/upload', handleAttachmentUpload, uploadAttachment);
router.delete('/:id/attachments/:attachmentId', deleteAttachment);
router.get('/:id/attachments/:attachmentId/file', getAttachmentFile);

module.exports = router;
