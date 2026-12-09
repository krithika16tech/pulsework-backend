const fs = require('fs');
const path = require('path');
const Task = require('../Models/Task');
const Activity = require('../Models/Activity');
const { uploadsDir } = require('../Middleware/uploadMiddleware');

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const recordActivity = async (userId, taskId, taskTitle, action) => {
  try {
    await Activity.create({
      userId,
      taskId,
      taskTitle,
      action,
      timestamp: new Date(),
    });
  } catch (err) {
    console.error('Failed to record activity:', err.message);
  }
};

const removeFileFromDisk = (storedName) => {
  if (!storedName) return;
  const safePath = path.join(uploadsDir, path.basename(storedName));
  if (fs.existsSync(safePath)) {
    fs.unlink(safePath, (err) => {
      if (err) {
        console.error(`Failed to delete file ${safePath}:`, err.message);
      }
    });
  }
};

const getTasks = async (req, res, next) => {
  try {
    const { status, search } = req.query;
    const query = { createdBy: req.user._id };

    if (status && status !== 'All') {
      if (!['To do', 'Doing', 'Done'].includes(status)) {
        return res.status(400).json({ message: 'Invalid status filter.' });
      }
      query.status = status;
    }

    if (search && search.trim()) {
      query.title = { $regex: escapeRegex(search.trim()), $options: 'i' };
    }

    const tasks = await Task.find(query).sort({ createdAt: -1 });
    res.status(200).json({ tasks });
  } catch (error) {
    next(error);
  }
};

const createTask = async (req, res, next) => {
  try {
    const { title, description, status, priority, dueDate } = req.body;

    const trimmedTitle = typeof title === 'string' ? title.trim() : '';
    if (trimmedTitle.length < 3 || trimmedTitle.length > 120) {
      return res.status(400).json({ message: 'Title must be 3-120 characters' });
    }

    if (!dueDate) {
      return res.status(400).json({ message: 'Due date is required' });
    }

    const parsedDate = new Date(dueDate);
    if (Number.isNaN(parsedDate.getTime())) {
      return res.status(400).json({ message: 'Please provide a valid due date' });
    }

    const task = await Task.create({
      title: trimmedTitle,
      description: typeof description === 'string' ? description.trim() : '',
      status: status || 'To do',
      priority: priority || 'Medium',
      dueDate: parsedDate,
      createdBy: req.user._id,
    });

    await recordActivity(req.user._id, task._id, task.title, 'Created task');

    res.status(201).json({ task });
  } catch (error) {
    next(error);
  }
};

const getTaskById = async (req, res, next) => {
  try {
    const task = await Task.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!task) {
      return res.status(404).json({ message: 'Task not found.' });
    }
    res.status(200).json({ task });
  } catch (error) {
    next(error);
  }
};

const updateTask = async (req, res, next) => {
  try {
    const task = await Task.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!task) {
      return res.status(404).json({ message: 'Task not found.' });
    }

    const { title, description, status, priority, dueDate } = req.body;
    const previousStatus = task.status;

    if (title !== undefined) {
      const trimmedTitle = typeof title === 'string' ? title.trim() : '';
      if (trimmedTitle.length < 3 || trimmedTitle.length > 120) {
        return res.status(400).json({ message: 'Title must be 3-120 characters' });
      }
      task.title = trimmedTitle;
    }

    if (description !== undefined) {
      task.description = typeof description === 'string' ? description.trim() : '';
    }

    if (status !== undefined) {
      task.status = status;
    }

    if (priority !== undefined) {
      task.priority = priority;
    }

    if (dueDate !== undefined) {
      const parsedDate = new Date(dueDate);
      if (Number.isNaN(parsedDate.getTime())) {
        return res.status(400).json({ message: 'Please provide a valid due date' });
      }
      task.dueDate = parsedDate;
    }

    await task.save();

    const actionText =
      status && status !== previousStatus ? `Moved task to ${status}` : 'Updated task';
    await recordActivity(req.user._id, task._id, task.title, actionText);

    res.status(200).json({ task });
  } catch (error) {
    next(error);
  }
};

const deleteTask = async (req, res, next) => {
  try {
    const task = await Task.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!task) {
      return res.status(404).json({ message: 'Task not found.' });
    }

    for (const attachment of task.attachments) {
      removeFileFromDisk(attachment.storedName);
    }

    const deletedTitle = task.title;
    const deletedId = task._id;
    await task.deleteOne();

    await recordActivity(req.user._id, deletedId, deletedTitle, 'Deleted task');

    res.status(200).json({ message: 'Task deleted successfully.' });
  } catch (error) {
    next(error);
  }
};

const uploadAttachment = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'Please select a PNG or JPG file to upload.' });
    }

    const task = await Task.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!task) {
      removeFileFromDisk(req.file.filename);
      return res.status(404).json({ message: 'Task not found.' });
    }

    const newAttachment = {
      filename: req.file.originalname,
      storedName: req.file.filename,
      mimetype: req.file.mimetype,
      size: req.file.size,
      uploadedAt: new Date(),
    };

    task.attachments.push(newAttachment);
    await task.save();

    await recordActivity(
      req.user._id,
      task._id,
      task.title,
      `Uploaded ${req.file.originalname}`
    );

    const added = task.attachments[task.attachments.length - 1];
    res.status(201).json({ task, attachment: added });
  } catch (error) {
    if (req.file) {
      removeFileFromDisk(req.file.filename);
    }
    next(error);
  }
};

const deleteAttachment = async (req, res, next) => {
  try {
    const task = await Task.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!task) {
      return res.status(404).json({ message: 'Task not found.' });
    }

    const attachment = task.attachments.id(req.params.attachmentId);
    if (!attachment) {
      return res.status(404).json({ message: 'Attachment not found.' });
    }

    const removedName = attachment.filename;
    const storedName = attachment.storedName;
    attachment.deleteOne();
    await task.save();

    removeFileFromDisk(storedName);

    await recordActivity(req.user._id, task._id, task.title, `Removed ${removedName}`);

    res.status(200).json({ task });
  } catch (error) {
    next(error);
  }
};

const getAttachmentFile = async (req, res, next) => {
  try {
    const task = await Task.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!task) {
      return res.status(404).json({ message: 'Task not found.' });
    }

    const attachment = task.attachments.id(req.params.attachmentId);
    if (!attachment) {
      return res.status(404).json({ message: 'Attachment not found.' });
    }

    const filePath = path.join(uploadsDir, path.basename(attachment.storedName));
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Attachment file is missing on server.' });
    }

    res.setHeader('Content-Type', attachment.mimetype);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${attachment.filename.replace(/["\r\n]/g, '')}"`
    );
    res.sendFile(filePath);
  } catch (error) {
    next(error);
  }
};

const getActivities = async (req, res, next) => {
  try {
    const activities = await Activity.find({ userId: req.user._id })
      .sort({ timestamp: -1 })
      .limit(20)
      .populate('userId', 'name email');

    res.status(200).json({ activities });
  } catch (error) {
    next(error);
  }
};

const getAnalytics = async (req, res, next) => {
  try {
    const tasks = await Task.find({ createdBy: req.user._id });

    const now = new Date();
    const statusCounts = { 'To do': 0, Doing: 0, Done: 0 };
    const priorityCounts = { Low: 0, Medium: 0, High: 0 };
    let totalAttachments = 0;
    let overdueCount = 0;

    for (const task of tasks) {
      if (statusCounts[task.status] !== undefined) {
        statusCounts[task.status] += 1;
      }
      if (priorityCounts[task.priority] !== undefined) {
        priorityCounts[task.priority] += 1;
      }
      totalAttachments += task.attachments.length;
      if (task.status !== 'Done' && task.dueDate && new Date(task.dueDate) < now) {
        overdueCount += 1;
      }
    }

    const totalTasks = tasks.length;
    const completionRate =
      totalTasks > 0 ? Math.round((statusCounts.Done / totalTasks) * 100) : 0;

    res.status(200).json({
      analytics: {
        totalTasks,
        statusCounts,
        priorityCounts,
        totalAttachments,
        overdueCount,
        completionRate,
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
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
  recordActivity,
};
