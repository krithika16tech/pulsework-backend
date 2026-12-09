const Task = require('../Models/Task');
const { uploadsDir } = require('../Middleware/uploadMiddleware');
const { summarizeTaskDocuments, askTaskDocuments } = require('../Config/gemini');
const { recordActivity } = require('./taskController');

const summarizeTask = async (req, res, next) => {
  try {
    const task = await Task.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!task) {
      return res.status(404).json({ message: 'Task not found.' });
    }

    const summary = await summarizeTaskDocuments(task, uploadsDir);
    task.aiSummary = summary;
    await task.save();

    await recordActivity(req.user._id, task._id, task.title, 'Generated AI summary');

    res.status(200).json({ summary, task });
  } catch (error) {
    next(error);
  }
};

const askTask = async (req, res, next) => {
  try {
    const { question } = req.body;
    const trimmedQuestion = typeof question === 'string' ? question.trim() : '';

    if (!trimmedQuestion) {
      return res.status(400).json({ message: 'Please enter a question about your documents.' });
    }

    if (trimmedQuestion.length > 500) {
      return res.status(400).json({ message: 'Question cannot exceed 500 characters.' });
    }

    const task = await Task.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!task) {
      return res.status(404).json({ message: 'Task not found.' });
    }

    const result = await askTaskDocuments(task, trimmedQuestion, uploadsDir);

    await recordActivity(req.user._id, task._id, task.title, 'Asked AI documents');

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

module.exports = {
  summarizeTask,
  askTask,
};
