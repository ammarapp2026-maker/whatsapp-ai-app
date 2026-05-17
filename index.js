require("dotenv").config();

const path = require("path");
const express = require("express");
const axios = require("axios");

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const GRAPH_API_VERSION = process.env.GRAPH_API_VERSION || "v21.0";

const WHATSAPP_API_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/messages`;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const WHATSAPP_MAX_TEXT_LENGTH = 4096;
const PROCESSED_MESSAGE_TTL_MS = 10 * 60 * 1000; // 10 minutes

// In-memory dedup for Meta webhook retries (no database)
const processedMessageIds = new Map();

const app = express();
app.use(express.json());

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function log(level, message, meta) {
  const prefix = `[${level}]`;
  if (meta !== undefined) {
    console.log(prefix, message, meta);
  } else {
    console.log(prefix, message);
  }
}

function getErrorMessage(err) {
  return (
    err.response?.data?.error?.message ||
    err.response?.data?.error?.message ||
    err.response?.data?.message ||
    err.message ||
    "Unknown error"
  );
}

function validateEnv() {
  if (!GEMINI_API_KEY) {
    console.error("[Startup] Missing env variable: GEMINI_API_KEY");
    process.exit(1);
  }
}

function hasWhatsAppConfig() {
  return Boolean(WHATSAPP_TOKEN && VERIFY_TOKEN && PHONE_NUMBER_ID);
}

function markMessageProcessed(messageId) {
  processedMessageIds.set(messageId, Date.now());
}

function isMessageProcessed(messageId) {
  return processedMessageIds.has(messageId);
}

function pruneProcessedMessages() {
  const now = Date.now();
  for (const [id, timestamp] of processedMessageIds.entries()) {
    if (now - timestamp > PROCESSED_MESSAGE_TTL_MS) {
      processedMessageIds.delete(id);
    }
  }
}

function truncateForWhatsApp(text) {
  if (text.length <= WHATSAPP_MAX_TEXT_LENGTH) return text;
  return text.slice(0, WHATSAPP_MAX_TEXT_LENGTH - 3) + "...";
}

// ---------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------

async function sendWhatsAppMessage(to, text) {
  const body = truncateForWhatsApp(text);

  const response = await axios.post(
    WHATSAPP_API_URL,
    {
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body },
    },
    {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        "Content-Type": "application/json",
      },
      timeout: 15000,
    }
  );

  log("WhatsApp", "Message sent", { to, messageId: response.data?.messages?.[0]?.id });
  return response.data;
}

/**
 * Parse WhatsApp Cloud API webhook payload; return text messages only.
 */
function extractTextMessages(body) {
  const messages = [];

  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value;
      if (!value?.messages) continue;

      for (const message of value.messages) {
        if (message.type === "text" && message.text?.body) {
          messages.push({
            from: message.from,
            text: message.text.body.trim(),
            messageId: message.id,
          });
        } else if (message.type) {
          log("Webhook", `Ignoring non-text message: ${message.type}`);
        }
      }
    }
  }

  return messages;
}

// ---------------------------------------------------------------------------
// Gemini
// ---------------------------------------------------------------------------

/**
 * Send user message to Gemini and return plain text response.
 */
async function generateGeminiResponse(message) {
  const model = "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const prompt = `You are a helpful WhatsApp assistant. Keep replies concise, friendly, and under 500 words unless the user asks for detail.\n\nUser: ${message}`;

  console.log("[Gemini] Request URL:", url);
  console.log("[Gemini] Model:", model);

  try {
    const response = await axios.post(
      url,
      {
        contents: [
          {
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 1024,
        },
      },
      {
        params: { key: GEMINI_API_KEY },
        headers: { "Content-Type": "application/json" },
        timeout: 30000,
      }
    );

    const reply = response.data?.candidates?.[0]?.content?.parts
      ?.map((part) => part.text)
      .filter(Boolean)
      .join("")
      .trim();

    if (!reply) {
      const blockReason = response.data?.promptFeedback?.blockReason;
      const finishReason = response.data?.candidates?.[0]?.finishReason;
      throw new Error(
        blockReason
          ? `Gemini blocked the response: ${blockReason}`
          : finishReason
            ? `Gemini finished without text (reason: ${finishReason})`
            : "Gemini returned an empty response"
      );
    }

    console.log("[Gemini] Response generated successfully");
    return reply;
  } catch (err) {
    const apiError =
      err.response?.data?.error?.message ||
      err.response?.data?.error?.status ||
      getErrorMessage(err);

    console.error("[Gemini] API error:", apiError);
    if (err.response?.data) {
      console.error("[Gemini] Error details:", JSON.stringify(err.response.data));
    }

    throw new Error(apiError);
  }
}

// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

async function handleIncomingMessage({ from, text, messageId }) {
  if (isMessageProcessed(messageId)) {
    log("Webhook", `Duplicate message skipped: ${messageId}`);
    return;
  }

  markMessageProcessed(messageId);
  pruneProcessedMessages();

  log("Message", `From ${from}: ${text}`);

  const aiReply = await generateGeminiResponse(text);
  await sendWhatsAppMessage(from, aiReply);

  log("Message", `Reply delivered to ${from}`);
}

async function handleIncomingMessageSafe({ from, text, messageId }) {
  try {
    await handleIncomingMessage({ from, text, messageId });
  } catch (err) {
    log("Error", `Failed for ${from}: ${getErrorMessage(err)}`);

    try {
      await sendWhatsAppMessage(
        from,
        "Sorry, I could not process your message right now. Please try again in a moment."
      );
    } catch (sendErr) {
      log("Error", `Could not send fallback reply: ${getErrorMessage(sendErr)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// Meta webhook verification
app.get("/webhook", (req, res) => {
  if (!hasWhatsAppConfig()) {
    log("Error", "Webhook called but WhatsApp env vars are not configured");
    return res.sendStatus(503);
  }

  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  log("Webhook", "Verification request received");

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    log("Webhook", "Verification successful");
    return res.status(200).send(challenge);
  }

  log("Webhook", "Verification failed");
  return res.sendStatus(403);
});

// Incoming WhatsApp messages
app.post("/webhook", (req, res) => {
  if (!hasWhatsAppConfig()) {
    log("Error", "Webhook POST but WhatsApp env vars are not configured");
    return res.sendStatus(503);
  }

  log("Webhook", "Incoming POST");

  // Acknowledge immediately — Meta retries on slow responses
  res.sendStatus(200);

  const textMessages = extractTextMessages(req.body);

  if (textMessages.length === 0) {
    log("Webhook", "No text messages (status update or unsupported type)");
    return;
  }

  for (const msg of textMessages) {
    handleIncomingMessageSafe(msg);
  }
});

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", service: "whatsapp-ai-assistant" });
});

app.get("/api", (_req, res) => {
  res.json({
    service: "WhatsApp AI Assistant",
    chat: "/",
    chatApi: "POST /chat",
    webhook: "/webhook",
    testAi: "/test-ai",
    health: "/health",
    whatsappConfigured: hasWhatsAppConfig(),
  });
});

// Web chat API
app.post("/chat", async (req, res) => {
  console.log("[Chat] Request received");

  const message = req.body?.message?.trim();
  if (!message) {
    return res.status(400).json({ success: false, error: "Message is required" });
  }

  try {
    const reply = await generateGeminiResponse(message);
    console.log("[Chat] Gemini reply sent");
    return res.status(200).json({ success: true, reply });
  } catch (err) {
    console.error("[Chat] Error:", getErrorMessage(err));
    return res.status(500).json({ success: false, error: getErrorMessage(err) });
  }
});

// Static chat UI (HTML, CSS, JS)
app.use(express.static(path.join(__dirname, "public")));

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

// Local Gemini test endpoint
app.get("/test-ai", async (_req, res) => {
  console.log("[Test-AI] Request received");

  try {
    const reply = await generateGeminiResponse("Hello AI");
    console.log("[Test-AI] Gemini response generated");

    return res.status(200).json({
      success: true,
      reply,
    });
  } catch (err) {
    console.error("[Test-AI] Error:", getErrorMessage(err));

    return res.status(500).json({
      success: false,
      error: getErrorMessage(err),
    });
  }
});

validateEnv();

const server = app.listen(PORT, () => {
  log("Server", `Listening on http://localhost:${PORT}`);
  log("Server", `Chat UI: http://localhost:${PORT}`);
  log("Server", `Test AI: http://localhost:${PORT}/test-ai`);
  log("Server", `Health:  http://localhost:${PORT}/health`);
  if (hasWhatsAppConfig()) {
    log("Server", `Webhook: http://localhost:${PORT}/webhook`);
  } else {
    log("Server", "WhatsApp webhook disabled (set WHATSAPP_TOKEN, VERIFY_TOKEN, PHONE_NUMBER_ID to enable)");
  }
});

function shutdown(signal) {
  log("Server", `${signal} received — shutting down`);
  server.close(() => process.exit(0));
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
