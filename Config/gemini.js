const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');

const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'your_google_gemini_api_key_here') {
    const error = new Error(
      'Gemini API key is not configured. Set GEMINI_API_KEY in Backend/.env to enable AI features.'
    );
    error.statusCode = 503;
    throw error;
  }
  return new GoogleGenAI({ apiKey });
};

const getModelName = () => process.env.GEMINI_MODEL || 'gemini-2.5-flash';

const buildAttachmentParts = (attachments, uploadsDir) => {
  const parts = [];
  const validFiles = [];

  for (const attachment of attachments) {
    const filePath = path.join(uploadsDir, attachment.storedName);
    if (!fs.existsSync(filePath)) {
      continue;
    }

    const fileBuffer = fs.readFileSync(filePath);
    parts.push({
      text: `Document filename: ${attachment.filename}`,
    });
    parts.push({
      inlineData: {
        mimeType: attachment.mimetype,
        data: fileBuffer.toString('base64'),
      },
    });
    validFiles.push(attachment);
  }

  return { parts, validFiles };
};

const summarizeTaskDocuments = async (task, uploadsDir) => {
  const ai = getGeminiClient();
  const { parts, validFiles } = buildAttachmentParts(task.attachments || [], uploadsDir);

  if (validFiles.length === 0) {
    const error = new Error('Please upload at least one PNG or JPG document before generating a summary.');
    error.statusCode = 400;
    throw error;
  }

  const prompt = [
    'You are an AI assistant inside PulseWorks AI, a task management workspace.',
    `Task Title: ${task.title}`,
    task.description ? `Task Description: ${task.description}` : '',
    'Summarize the attached document images clearly and concisely.',
    'Highlight key figures, action items, dates, and findings visible in the documents.',
    'Only state facts that are directly visible in the provided documents. If text is unclear, mention that clearly.',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await ai.models.generateContent({
    model: getModelName(),
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }, ...parts],
      },
    ],
  });

  const summary = response.text?.trim();
  if (!summary) {
    const error = new Error('Gemini API returned an empty summary.');
    error.statusCode = 502;
    throw error;
  }

  return summary;
};

const askTaskDocuments = async (task, question, uploadsDir) => {
  const ai = getGeminiClient();
  const { parts, validFiles } = buildAttachmentParts(task.attachments || [], uploadsDir);

  if (validFiles.length === 0) {
    const error = new Error('Please upload at least one PNG or JPG document before asking questions.');
    error.statusCode = 400;
    throw error;
  }

  const prompt = [
    'You are a strict document question-answering assistant inside PulseWorks AI.',
    `Task Title: ${task.title}`,
    `User Question: ${question}`,
    '',
    'Strict Rules:',
    '1. Answer ONLY using facts directly visible in the attached document images.',
    '2. Do NOT guess, extrapolate, or use outside knowledge.',
    '3. If the attached documents do not contain enough information to answer the question, set "supported" to false and explain clearly in "answer" that the uploaded documents do not contain that information, and set "sources" to [].',
    '4. When information is found, cite the exact document filename(s) and page number(s) if visible on the image (otherwise null for page).',
    '',
    'Respond strictly in valid JSON with this exact schema:',
    '{',
    '  "supported": boolean,',
    '  "answer": "string",',
    '  "sources": [{ "filename": "string", "page": "string or number or null" }]',
    '}',
  ].join('\n');

  const response = await ai.models.generateContent({
    model: getModelName(),
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }, ...parts],
      },
    ],
    config: {
      responseMimeType: 'application/json',
    },
  });

  const rawText = response.text?.trim() || '';
  try {
    const parsed = JSON.parse(rawText);
    return {
      supported: Boolean(parsed.supported),
      answer:
        typeof parsed.answer === 'string' && parsed.answer.trim()
          ? parsed.answer.trim()
          : 'The uploaded documents do not contain information to answer this question.',
      sources: Array.isArray(parsed.sources)
        ? parsed.sources.map((src) => ({
            filename: String(src.filename || ''),
            page: src.page !== undefined && src.page !== null && src.page !== '' ? src.page : null,
          }))
        : [],
    };
  } catch {
    return {
      supported: true,
      answer: rawText || 'The uploaded documents do not contain information to answer this question.',
      sources: validFiles.map((f) => ({ filename: f.filename, page: null })),
    };
  }
};

module.exports = {
  summarizeTaskDocuments,
  askTaskDocuments,
};
