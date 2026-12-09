const notFound = (req, res) => {
  res.status(404).json({ message: `Route not found: ${req.originalUrl}` });
};

const errorHandler = (err, _req, res, _next) => {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';

  if (err.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid resource identifier.';
  } else if (err.name === 'ValidationError') {
    statusCode = 400;
    const errors = Object.values(err.errors).map((e) => e.message);
    message = errors[0] || 'Validation failed.';
  } else if (err.code === 11000) {
    statusCode = 409;
    message = 'An account with this email already exists.';
  }

  if (process.env.NODE_ENV !== 'production' && statusCode >= 500) {
    console.error(err);
  }

  res.status(statusCode).json({
    message,
  });
};

module.exports = { notFound, errorHandler };
