const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");
const Database = require("better-sqlite3");
const { InferenceClient } = require("@huggingface/inference");
require("dotenv").config();

function parseJsonObjectEnv(rawValue, fallback = {}) {
  const raw = String(rawValue || "").trim();
  if (!raw) {
    return { ...fallback };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    return { ...fallback };
  } catch {
    return { ...fallback };
  }
}

function normalizeEnvString(rawValue, fallback = "") {
  const raw = String(rawValue ?? "").trim();
  if (!raw) {
    return fallback;
  }
  return raw.replace(/^['"]+|['"]+$/g, "").trim();
}

function buildPublicErrorMessage(error) {
  const raw = String(error?.message || error || "");
  const normalized = raw.toLowerCase();

  if (
    normalized.includes("hugging face (401)") ||
    normalized.includes("invalid username or password")
  ) {
    return "No fue posible autenticar con Hugging Face. Revisa HF_API_KEY en Vercel.";
  }

  if (
    normalized.includes("credit balance is depleted") ||
    normalized.includes("pre-paid credits are required")
  ) {
    return "No hay creditos disponibles en el proveedor de inferencia configurado.";
  }

  if (normalized.includes("hf_api_key")) {
    return "HF_API_KEY no esta configurada correctamente en el entorno.";
  }

  return "No fue posible generar la respuesta del asistente.";
}

const app = express();
const port = Number(process.env.PORT) || 3000;
const isVercel = Boolean(process.env.VERCEL);
const hfApiKey = normalizeEnvString(process.env.HF_API_KEY);
const hfApiUrl =
  normalizeEnvString(process.env.HF_API_URL) ||
  "https://router.huggingface.co/v1/chat/completions";
const hfModel = process.env.HF_MODEL || "Qwen/Qwen2.5-7B-Instruct";
const hfTextToAudioModel =
  process.env.HF_MODEL_TEXT_TO_AUDIO || "kugelaudio/kugelaudio-0-open";
const hfTextToAudioProvider =
  process.env.HF_MODEL_TEXT_TO_AUDIO_PROVIDER || "auto";
const hfTextToAudioFallbackModel =
  process.env.HF_MODEL_TEXT_TO_AUDIO_FALLBACK || "hexgrad/Kokoro-82M";
const hfTextToAudioFallbackProvider =
  process.env.HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PROVIDER || "replicate";
const hfTextToAudioParameters = parseJsonObjectEnv(
  process.env.HF_MODEL_TEXT_TO_AUDIO_PARAMETERS,
  {}
);
const hfTextToAudioFallbackParameters = parseJsonObjectEnv(
  process.env.HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PARAMETERS,
  {
    voice: "ff_siwis",
    lang_code: "e",
    speed: 1,
  }
);
const hfTextToImageModel =
  process.env.HF_MODEL_TEXT_TO_IMAGE ||
  "stabilityai/stable-diffusion-xl-base-1.0";
const hfTextToImageProvider =
  process.env.HF_MODEL_TEXT_TO_IMAGE_PROVIDER || "hf-inference";
const mediaMessagePrefix = "__AGENTE_MEDIA__:";
const pokiCorePrompt = [
  "Tu nombre es Poki.",
  "Analiza primero el contexto de la conversacion antes de responder.",
  "No repitas literalmente ni parafrasees completo el mensaje del usuario.",
  "Responde de forma util, directa y breve.",
  "Debes poder responder en espanol e ingles y elegir el idioma segun el usuario.",
  "Si el usuario pide una respuesta bilingue, entrega espanol e ingles.",
].join(" ");
const defaultSystemPrompt =
  process.env.HF_SYSTEM_PROMPT ||
  pokiCorePrompt;
const configuredModels = String(process.env.HF_MODELS || "")
  .split(",")
  .map((entry) => entry.trim())
  .filter(Boolean);
const modelCatalog = Array.from(
  new Set([
    hfModel,
    ...configuredModels,
    hfTextToAudioModel,
    hfTextToAudioFallbackModel,
    hfTextToImageModel,
  ])
).filter(Boolean);
const hfInferenceClient = new InferenceClient(hfApiKey || "");

const limits = {
  temperature: { min: 0, max: 2, defaultValue: 0.75 },
  topP: { min: 0, max: 1, defaultValue: 0.95 },
  maxTokens: { min: 64, max: 2048, defaultValue: 450 },
  presencePenalty: { min: -2, max: 2, defaultValue: 0 },
  frequencyPenalty: { min: -2, max: 2, defaultValue: 0 },
  contextLimit: { min: 4, max: 40, defaultValue: 16 },
};
const maxConversationHistory = Math.max(
  1,
  Number(process.env.MAX_CONVERSATIONS || 10)
);

const dataDir = isVercel ? path.join("/tmp", "agente-ia-data") : path.join(__dirname, "data");
const dbPath = path.join(dataDir, "chat.db");
const generatedDir = path.join(dataDir, "generated");
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(generatedDir, { recursive: true });

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT 'Nuevo chat',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_messages_conversation_id
    ON messages (conversation_id);
`);

const statements = {
  createConversation: db.prepare(
    "INSERT INTO conversations (title) VALUES (@title)"
  ),
  getConversationById: db.prepare(
    "SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?"
  ),
  updateConversationTitle: db.prepare(
    "UPDATE conversations SET title = @title, updated_at = datetime('now') WHERE id = @id"
  ),
  touchConversation: db.prepare(
    "UPDATE conversations SET updated_at = datetime('now') WHERE id = ?"
  ),
  deleteConversation: db.prepare("DELETE FROM conversations WHERE id = ?"),
  pruneConversationOverflow: db.prepare(`
    DELETE FROM conversations
    WHERE id IN (
      SELECT id
      FROM conversations
      ORDER BY updated_at DESC, id DESC
      LIMIT -1 OFFSET ?
    )
  `),
  listConversations: db.prepare(`
    SELECT
      c.id,
      c.title,
      c.created_at,
      c.updated_at,
      COALESCE(
        (
          SELECT m.content
          FROM messages m
          WHERE m.conversation_id = c.id
          ORDER BY m.id DESC
          LIMIT 1
        ),
        ''
      ) AS last_message
    FROM conversations c
    ORDER BY c.updated_at DESC, c.id DESC
  `),
  insertMessage: db.prepare(`
    INSERT INTO messages (conversation_id, role, content)
    VALUES (@conversationId, @role, @content)
  `),
  listMessagesByConversation: db.prepare(`
    SELECT id, conversation_id, role, content, created_at
    FROM messages
    WHERE conversation_id = ?
    ORDER BY id ASC
  `),
  listRecentMessages: db.prepare(`
    SELECT role, content
    FROM messages
    WHERE conversation_id = ?
    ORDER BY id DESC
    LIMIT ?
  `),
  getLastMessage: db.prepare(`
    SELECT id, role, content
    FROM messages
    WHERE conversation_id = ?
    ORDER BY id DESC
    LIMIT 1
  `),
  getLastUserMessage: db.prepare(`
    SELECT id, content
    FROM messages
    WHERE conversation_id = ?
      AND role = 'user'
    ORDER BY id DESC
    LIMIT 1
  `),
  deleteMessageById: db.prepare("DELETE FROM messages WHERE id = ?"),
};
enforceConversationLimit();

function clampNumber(value, range, fallback, precision = 4) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  const bounded = Math.min(range.max, Math.max(range.min, numeric));
  return Number(bounded.toFixed(precision));
}

function clampInteger(value, range, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  const rounded = Math.round(numeric);
  return Math.min(range.max, Math.max(range.min, rounded));
}

function buildTitleFromText(text) {
  const clean = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) {
    return "Nuevo chat";
  }
  return clean.length > 52 ? `${clean.slice(0, 52)}...` : clean;
}

function enforceConversationLimit(limit = maxConversationHistory) {
  const safeLimit = Math.max(1, Number(limit) || maxConversationHistory);
  statements.pruneConversationOverflow.run(safeLimit);
}

function parseStopSequences(rawStop) {
  if (!rawStop) {
    return [];
  }

  const input = Array.isArray(rawStop)
    ? rawStop
    : String(rawStop)
        .split("||")
        .map((item) => item.trim());

  return input
    .filter(Boolean)
    .slice(0, 4)
    .map((item) => item.slice(0, 120));
}

function composeSystemPrompt(rawSystemPrompt) {
  const customPrompt = String(rawSystemPrompt || "").trim();
  if (!customPrompt || customPrompt === defaultSystemPrompt) {
    return defaultSystemPrompt;
  }
  return `${defaultSystemPrompt}\n\nInstrucciones adicionales del operador:\n${customPrompt}`;
}

function getModelTask(modelName) {
  const model = String(modelName || "").trim();
  if (model === hfTextToAudioModel || model === hfTextToAudioFallbackModel) {
    return "text-to-audio";
  }
  if (model === hfTextToImageModel) {
    return "text-to-image";
  }
  return "chat";
}

function normalizeIntentText(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function inferRequestedOutputTask(userText) {
  const text = normalizeIntentText(userText);
  if (!text) {
    return "chat";
  }

  const imageIntentPatterns = [
    /\b(genera|crea|haz|dibuja|produce|renderiza|ilustra|disena)\b.{0,28}\b(una|un)?\s*(imagen|foto|ilustracion|dibujo|logo|poster|portada|wallpaper|fondo|avatar|render)\b/,
    /\b(quiero|necesito|dame)\b.{0,24}\b(una|un)?\s*(imagen|foto|ilustracion|dibujo|logo|poster|avatar)\b/,
    /\b(texto a imagen|text to image|t2i)\b/,
  ];
  const audioIntentPatterns = [
    /\b(genera|crea|haz|produce|sintetiza)\b.{0,28}\b(una|un)?\s*(voz|audio|locucion|narracion|speech|tts)\b/,
    /\b(convierte|transforma|pasa)\b.{0,24}\b(a|en)\s*(audio|voz)\b/,
    /\b(lee|narra|pronuncia)\b.{0,24}\b(en voz alta|audio|voz)\b/,
    /\b(texto a voz|text to speech|t2s)\b/,
  ];

  const wantsImage = imageIntentPatterns.some((pattern) => pattern.test(text));
  const wantsAudio = audioIntentPatterns.some((pattern) => pattern.test(text));

  if (wantsImage && !wantsAudio) {
    return "text-to-image";
  }
  if (wantsAudio && !wantsImage) {
    return "text-to-audio";
  }
  return "chat";
}

function resolveModelRouting(requestedModel, userText) {
  const requested = String(requestedModel || "").trim() || hfModel;
  const explicitTask = getModelTask(requested);
  if (explicitTask !== "chat") {
    return {
      requestedModel: requested,
      resolvedModel: requested,
      task: explicitTask,
      reason: "explicit-model",
    };
  }

  const inferredTask = inferRequestedOutputTask(userText);
  if (inferredTask === "text-to-image") {
    return {
      requestedModel: requested,
      resolvedModel: hfTextToImageModel,
      task: inferredTask,
      reason: "intent-image",
    };
  }
  if (inferredTask === "text-to-audio") {
    return {
      requestedModel: requested,
      resolvedModel: hfTextToAudioModel,
      task: inferredTask,
      reason: "intent-audio",
    };
  }

  return {
    requestedModel: requested,
    resolvedModel: requested,
    task: "chat",
    reason: "text-default",
  };
}

function buildModelTypesMap() {
  return Object.fromEntries(
    modelCatalog.map((model) => [model, getModelTask(model)])
  );
}

function extensionFromMimeType(mimeType, fallback) {
  const type = String(mimeType || "").toLowerCase();
  const byType = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/flac": "flac",
    "audio/x-flac": "flac",
    "audio/ogg": "ogg",
  };
  return byType[type] || fallback;
}

function buildDataUrl(buffer, mimeType) {
  const safeMimeType = String(mimeType || "application/octet-stream");
  return `data:${safeMimeType};base64,${Buffer.from(buffer).toString("base64")}`;
}

async function requestHuggingFaceBinaryAsset(prompt, model, task) {
  if (!hfApiKey) {
    throw new Error("La variable de entorno HF_API_KEY no esta definida.");
  }
  try {
    const normalizedPrompt = String(prompt || "");
    if (task === "text-to-image") {
      const imageBlob = await hfInferenceClient.textToImage({
        provider: hfTextToImageProvider,
        model,
        inputs: normalizedPrompt,
      });
      const mimeType = String(imageBlob.type || "image/png");
      return {
        buffer: Buffer.from(await imageBlob.arrayBuffer()),
        mimeType,
        model,
        provider: hfTextToImageProvider,
      };
    }

    if (task === "text-to-audio") {
      const resolveProviderField = (providerName) => {
        const value = String(providerName || "").trim();
        if (!value || value.toLowerCase() === "auto") {
          return undefined;
        }
        return value;
      };

      const requestAudio = async (
        targetModel,
        targetProvider,
        targetParameters = {}
      ) => {
        const provider = resolveProviderField(targetProvider);
        const requestParams = {
          model: targetModel,
          inputs: normalizedPrompt,
        };
        if (provider) {
          requestParams.provider = provider;
        }
        if (
          targetParameters &&
          typeof targetParameters === "object" &&
          Object.keys(targetParameters).length > 0
        ) {
          requestParams.parameters = targetParameters;
        }
        const audioBlob = await hfInferenceClient.textToSpeech(requestParams);
        const mimeType = String(audioBlob.type || "audio/wav");
        return {
          buffer: Buffer.from(await audioBlob.arrayBuffer()),
          mimeType,
          model: targetModel,
          provider: provider || "auto",
        };
      };

      try {
        return await requestAudio(
          model,
          hfTextToAudioProvider,
          hfTextToAudioParameters
        );
      } catch (primaryError) {
        const canFallback =
          String(model) === String(hfTextToAudioModel) &&
          String(hfTextToAudioFallbackModel || "").trim() &&
          String(hfTextToAudioFallbackModel) !== String(hfTextToAudioModel);
        if (!canFallback) {
          throw primaryError;
        }
        try {
          return await requestAudio(
            hfTextToAudioFallbackModel,
            hfTextToAudioFallbackProvider,
            hfTextToAudioFallbackParameters
          );
        } catch (fallbackError) {
          throw new Error(
            `Fallo audio principal (${String(
              primaryError?.message || primaryError
            )}) y fallback (${String(
              fallbackError?.message || fallbackError
            )}).`
          );
        }
      }
    }

    throw new Error(`Tipo de tarea no soportada: ${task}`);
  } catch (error) {
    throw new Error(String(error?.message || error));
  }
}

function saveGeneratedAsset(buffer, mimeType, task) {
  if (isVercel) {
    return buildDataUrl(buffer, mimeType);
  }

  const fallbackExt = task === "text-to-image" ? "png" : "wav";
  const ext = extensionFromMimeType(mimeType, fallbackExt);
  const prefix = task === "text-to-image" ? "img" : "audio";
  const fileName = `${prefix}-${Date.now()}-${crypto
    .randomUUID()
    .slice(0, 8)}.${ext}`;
  const filePath = path.join(generatedDir, fileName);
  fs.writeFileSync(filePath, buffer);
  return `/generated/${fileName}`;
}

function buildMediaAssistantContent({ mediaType, url, mimeType, model, prompt }) {
  const cleanPrompt = String(prompt || "").replace(/\s+/g, " ").trim().slice(0, 220);
  const label = mediaType === "image" ? "Imagen generada" : "Audio generado";
  const text = cleanPrompt ? `${label}: ${cleanPrompt}` : label;
  return `${mediaMessagePrefix}${JSON.stringify({
    kind: "media",
    mediaType,
    url,
    mimeType,
    model,
    prompt: cleanPrompt,
    text,
  })}`;
}

function normalizeChatOptions(rawOptions) {
  const options = rawOptions || {};
  const modelRaw = String(options.model || "").trim();
  return {
    model: modelRaw || hfModel,
    systemPrompt: composeSystemPrompt(options.systemPrompt),
    temperature: clampNumber(
      options.temperature,
      limits.temperature,
      limits.temperature.defaultValue
    ),
    topP: clampNumber(options.topP, limits.topP, limits.topP.defaultValue),
    maxTokens: clampInteger(
      options.maxTokens,
      limits.maxTokens,
      limits.maxTokens.defaultValue
    ),
    presencePenalty: clampNumber(
      options.presencePenalty,
      limits.presencePenalty,
      limits.presencePenalty.defaultValue
    ),
    frequencyPenalty: clampNumber(
      options.frequencyPenalty,
      limits.frequencyPenalty,
      limits.frequencyPenalty.defaultValue
    ),
    contextLimit: clampInteger(
      options.contextLimit,
      limits.contextLimit,
      limits.contextLimit.defaultValue
    ),
    stop: parseStopSequences(options.stop),
    stream: Boolean(options.stream),
  };
}

function parseAssistantReply(payload) {
  if (!payload) {
    return null;
  }

  if (Array.isArray(payload)) {
    if (typeof payload[0]?.generated_text === "string") {
      return payload[0].generated_text.trim();
    }
    if (typeof payload[0]?.text === "string") {
      return payload[0].text.trim();
    }
  }

  if (typeof payload.generated_text === "string") {
    return payload.generated_text.trim();
  }

  const firstChoice = payload.choices?.[0];
  const content = firstChoice?.message?.content;
  if (typeof content === "string") {
    return content.trim();
  }

  if (Array.isArray(content)) {
    const textChunk = content.find(
      (part) => part && part.type === "text" && typeof part.text === "string"
    );
    if (textChunk) {
      return textChunk.text.trim();
    }
  }

  const deltaContent = payload.choices?.[0]?.delta?.content;
  if (typeof deltaContent === "string") {
    return deltaContent;
  }

  if (Array.isArray(deltaContent)) {
    const textChunk = deltaContent.find(
      (part) => part && part.type === "text" && typeof part.text === "string"
    );
    if (textChunk) {
      return textChunk.text;
    }
  }

  if (typeof payload.token?.text === "string") {
    return payload.token.text;
  }

  return null;
}

function createModelRequestBody(options, messages, stream) {
  const body = {
    model: options.model,
    messages: [
      { role: "system", content: options.systemPrompt },
      ...messages,
    ],
    temperature: options.temperature,
    top_p: options.topP,
    max_tokens: options.maxTokens,
    presence_penalty: options.presencePenalty,
    frequency_penalty: options.frequencyPenalty,
    stream: Boolean(stream),
  };

  if (options.stop.length > 0) {
    body.stop = options.stop;
  }

  return body;
}

async function requestHuggingFaceResponse(messages, options) {
  if (!hfApiKey) {
    throw new Error("La variable de entorno HF_API_KEY no esta definida.");
  }

  const response = await fetch(hfApiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${hfApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(createModelRequestBody(options, messages, false)),
  });

  const raw = await response.text();
  let payload = null;
  try {
    payload = JSON.parse(raw);
  } catch {
    payload = raw;
  }

  if (!response.ok) {
    const detail =
      typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
    throw new Error(`Error de Hugging Face (${response.status}): ${detail}`);
  }

  const assistantReply = parseAssistantReply(payload);
  if (!assistantReply) {
    throw new Error("No se pudo interpretar la respuesta del modelo.");
  }

  return {
    reply: assistantReply,
    usage: typeof payload === "object" && payload ? payload.usage : undefined,
  };
}

async function requestHuggingFaceStream(messages, options, onDelta, signal) {
  if (!hfApiKey) {
    throw new Error("La variable de entorno HF_API_KEY no esta definida.");
  }

  const response = await fetch(hfApiUrl, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${hfApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(createModelRequestBody(options, messages, true)),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Error de Hugging Face (${response.status}): ${detail}`);
  }

  if (!response.body) {
    throw new Error("No se recibio body de streaming.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let usage = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    let lineBreakIndex = buffer.indexOf("\n");

    while (lineBreakIndex >= 0) {
      const rawLine = buffer.slice(0, lineBreakIndex);
      buffer = buffer.slice(lineBreakIndex + 1);
      lineBreakIndex = buffer.indexOf("\n");

      const line = rawLine.trim();
      if (!line || line.startsWith(":")) {
        continue;
      }
      if (!line.startsWith("data:")) {
        continue;
      }

      const data = line.slice(5).trim();
      if (!data) {
        continue;
      }
      if (data === "[DONE]") {
        return { reply: fullText.trim(), usage };
      }

      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        continue;
      }

      if (payload?.usage) {
        usage = payload.usage;
      }

      const deltaText = parseAssistantReply(payload);
      if (typeof deltaText === "string" && deltaText.length > 0) {
        fullText += deltaText;
        onDelta(deltaText);
      }
    }
  }

  if (!fullText.trim()) {
    throw new Error("No se recibieron tokens de streaming.");
  }

  return { reply: fullText.trim(), usage };
}

function getContextMessages(conversationId, contextLimit) {
  return statements
    .listRecentMessages.all(conversationId, contextLimit)
    .reverse();
}

function saveAssistantMessage(conversationId, content) {
  const clean = String(content || "").trim();
  if (!clean) {
    return;
  }
  statements.insertMessage.run({
    conversationId,
    role: "assistant",
    content: clean,
  });
  statements.touchConversation.run(conversationId);
}

function resolveConversationContext(payload, options) {
  const regenerate = Boolean(payload?.regenerate);
  let conversationId = payload?.conversationId;
  let message = typeof payload?.message === "string" ? payload.message.trim() : "";

  if (regenerate && !conversationId) {
    throw new Error("Para regenerar debes indicar una conversacion valida.");
  }

  if (!regenerate && !message) {
    throw new Error("El mensaje es obligatorio.");
  }

  if (!regenerate && message.length > 4000) {
    throw new Error("El mensaje supera el limite de 4000 caracteres.");
  }

  if (conversationId === undefined || conversationId === null) {
    const insert = statements.createConversation.run({
      title: buildTitleFromText(message),
    });
    conversationId = Number(insert.lastInsertRowid);
    enforceConversationLimit();
  } else {
    conversationId = Number(conversationId);
    if (!Number.isInteger(conversationId)) {
      throw new Error("ID de conversacion invalido.");
    }
    const conversation = statements.getConversationById.get(conversationId);
    if (!conversation) {
      throw new Error("Conversacion no encontrada.");
    }
  }

  if (regenerate) {
    const lastMessage = statements.getLastMessage.get(conversationId);
    if (lastMessage && lastMessage.role === "assistant") {
      statements.deleteMessageById.run(lastMessage.id);
    }

    const lastUserMessage = statements.getLastUserMessage.get(conversationId);
    if (!lastUserMessage) {
      throw new Error("No existe un mensaje de usuario para regenerar.");
    }
    message = String(lastUserMessage.content || "");
  } else {
    statements.insertMessage.run({
      conversationId,
      role: "user",
      content: message,
    });

    const conversation = statements.getConversationById.get(conversationId);
    if (conversation && conversation.title === "Nuevo chat") {
      statements.updateConversationTitle.run({
        id: conversationId,
        title: buildTitleFromText(message),
      });
    }
  }

  statements.touchConversation.run(conversationId);
  const contextMessages = getContextMessages(conversationId, options.contextLimit);

  return {
    conversationId,
    regenerate,
    message,
    contextMessages,
  };
}

function writeSseEvent(res, event, payload) {
  if (res.writableEnded) {
    return;
  }
  const data = typeof payload === "string" ? payload : JSON.stringify(payload);
  res.write(`event: ${event}\n`);
  res.write(`data: ${data}\n\n`);
}

app.use(express.json({ limit: "1mb" }));
app.use("/generated", express.static(generatedDir));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", async (req, res) => {
  const basePayload = {
    status: "ok",
    model: hfModel,
    hfApiUrl,
    hfApiKeyConfigured: Boolean(hfApiKey),
    hfApiKeyLooksValid: /^hf_[A-Za-z0-9]{12,}$/.test(hfApiKey),
  };

  const shouldCheckAuth = String(req.query.authCheck || "") === "1";
  if (!shouldCheckAuth) {
    return res.json(basePayload);
  }

  if (!hfApiKey) {
    return res.json({
      ...basePayload,
      hfAuthValid: false,
      hfAuthError: "HF_API_KEY no configurada.",
    });
  }

  try {
    const authResponse = await fetch("https://huggingface.co/api/whoami-v2", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${hfApiKey}`,
      },
    });

    if (!authResponse.ok) {
      const raw = await authResponse.text();
      return res.json({
        ...basePayload,
        hfAuthValid: false,
        hfAuthStatus: authResponse.status,
        hfAuthError: raw.slice(0, 240),
      });
    }

    const whoami = await authResponse.json();
    return res.json({
      ...basePayload,
      hfAuthValid: true,
      hfUser: String(whoami?.name || ""),
    });
  } catch (error) {
    return res.json({
      ...basePayload,
      hfAuthValid: false,
      hfAuthError: String(error?.message || error),
    });
  }
});

app.get("/api/chat-capabilities", (_req, res) => {
  res.json({
    defaults: {
      model: hfModel,
      systemPrompt: defaultSystemPrompt,
      temperature: limits.temperature.defaultValue,
      topP: limits.topP.defaultValue,
      maxTokens: limits.maxTokens.defaultValue,
      presencePenalty: limits.presencePenalty.defaultValue,
      frequencyPenalty: limits.frequencyPenalty.defaultValue,
      contextLimit: limits.contextLimit.defaultValue,
      stop: [],
      stream: true,
    },
    limits: {
      temperature: [limits.temperature.min, limits.temperature.max],
      topP: [limits.topP.min, limits.topP.max],
      maxTokens: [limits.maxTokens.min, limits.maxTokens.max],
      presencePenalty: [limits.presencePenalty.min, limits.presencePenalty.max],
      frequencyPenalty: [
        limits.frequencyPenalty.min,
        limits.frequencyPenalty.max,
      ],
      contextLimit: [limits.contextLimit.min, limits.contextLimit.max],
      maxStopSequences: 4,
      maxConversations: maxConversationHistory,
    },
    availableModels: modelCatalog,
    modelTypes: buildModelTypesMap(),
    routing: {
      enabled: true,
      mode: "intent-first",
    },
    specializedModels: {
      textToAudio: hfTextToAudioModel,
      textToAudioFallback: hfTextToAudioFallbackModel,
      textToImage: hfTextToImageModel,
    },
    specializedProviders: {
      textToAudio: hfTextToAudioProvider,
      textToAudioFallback: hfTextToAudioFallbackProvider,
      textToImage: hfTextToImageProvider,
    },
  });
});

app.get("/api/conversations", (_req, res) => {
  enforceConversationLimit();
  const conversations = statements.listConversations.all();
  res.json({ conversations });
});

app.post("/api/conversations", (req, res) => {
  const title = buildTitleFromText(req.body?.title || "");
  const result = statements.createConversation.run({ title });
  const conversationId = Number(result.lastInsertRowid);
  enforceConversationLimit();
  const conversation = statements.getConversationById.get(conversationId);
  res.status(201).json({ conversation });
});

app.patch("/api/conversations/:id", (req, res) => {
  const conversationId = Number(req.params.id);
  if (!Number.isInteger(conversationId)) {
    return res.status(400).json({ error: "ID de conversacion invalido." });
  }

  const conversation = statements.getConversationById.get(conversationId);
  if (!conversation) {
    return res.status(404).json({ error: "Conversacion no encontrada." });
  }

  const title = buildTitleFromText(req.body?.title || "");
  statements.updateConversationTitle.run({ id: conversationId, title });
  const updated = statements.getConversationById.get(conversationId);
  return res.json({ conversation: updated });
});

app.get("/api/conversations/:id/messages", (req, res) => {
  const conversationId = Number(req.params.id);
  if (!Number.isInteger(conversationId)) {
    return res.status(400).json({ error: "ID de conversacion invalido." });
  }

  const conversation = statements.getConversationById.get(conversationId);
  if (!conversation) {
    return res.status(404).json({ error: "Conversacion no encontrada." });
  }

  const messages = statements.listMessagesByConversation.all(conversationId);
  return res.json({
    conversation,
    messages,
  });
});

app.delete("/api/conversations/:id", (req, res) => {
  const conversationId = Number(req.params.id);
  if (!Number.isInteger(conversationId)) {
    return res.status(400).json({ error: "ID de conversacion invalido." });
  }

  const result = statements.deleteConversation.run(conversationId);
  if (result.changes === 0) {
    return res.status(404).json({ error: "Conversacion no encontrada." });
  }
  return res.status(204).send();
});

app.post("/api/chat", async (req, res) => {
  try {
    const options = normalizeChatOptions(req.body?.options);
    const context = resolveConversationContext(req.body, options);
    const routing = resolveModelRouting(options.model, context.message);
    const modelTask = routing.task;
    const effectiveOptions = { ...options, model: routing.resolvedModel };

    if (modelTask === "chat") {
      const generation = await requestHuggingFaceResponse(
        context.contextMessages,
        effectiveOptions
      );

      saveAssistantMessage(context.conversationId, generation.reply);

      return res.json({
        conversationId: context.conversationId,
        reply: generation.reply,
        assistantContent: generation.reply,
        usage: generation.usage,
        options: effectiveOptions,
        regenerate: context.regenerate,
        modelTask,
        routing,
      });
    }

    const prompt = String(context.message || "").trim();
    const binary = await requestHuggingFaceBinaryAsset(
      prompt,
      routing.resolvedModel,
      modelTask
    );
    const assetUrl = saveGeneratedAsset(binary.buffer, binary.mimeType, modelTask);
    const mediaType = modelTask === "text-to-image" ? "image" : "audio";
    const assistantContent = buildMediaAssistantContent({
      mediaType,
      url: assetUrl,
      mimeType: binary.mimeType,
      model: binary.model || routing.resolvedModel,
      prompt,
    });
    saveAssistantMessage(context.conversationId, assistantContent);

    return res.json({
      conversationId: context.conversationId,
      reply: mediaType === "image" ? "Imagen generada." : "Audio generado.",
      assistantContent,
      media: {
        type: mediaType,
        url: assetUrl,
        mimeType: binary.mimeType,
        model: binary.model || routing.resolvedModel,
        provider: binary.provider,
        prompt,
      },
      options: effectiveOptions,
      regenerate: context.regenerate,
      modelTask,
      routing,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      error: buildPublicErrorMessage(error),
      detail:
        process.env.NODE_ENV === "development"
          ? String(error.message || error)
          : undefined,
    });
  }
});

app.post("/api/chat/stream", async (req, res) => {
  const options = normalizeChatOptions(req.body?.options);
  let context;
  try {
    context = resolveConversationContext(req.body, options);
  } catch (error) {
    return res.status(400).json({ error: String(error.message || error) });
  }
  const routing = resolveModelRouting(options.model, context.message);
  const modelTask = routing.task;
  const effectiveOptions = { ...options, model: routing.resolvedModel };

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const hfAbortController = new AbortController();
  let clientClosed = false;
  let partialReply = "";

  const keepAlive = setInterval(() => {
    if (!res.writableEnded) {
      res.write(": ping\n\n");
    }
  }, 14000);

  req.on("aborted", () => {
    clientClosed = true;
    hfAbortController.abort();
    clearInterval(keepAlive);
  });

  res.on("close", () => {
    if (!res.writableEnded) {
      clientClosed = true;
      hfAbortController.abort();
    }
    clearInterval(keepAlive);
  });

  writeSseEvent(res, "meta", {
    conversationId: context.conversationId,
    regenerate: context.regenerate,
    model: routing.resolvedModel,
    requestedModel: routing.requestedModel,
    modelTask,
    routingReason: routing.reason,
  });

  if (modelTask !== "chat") {
    try {
      const prompt = String(context.message || "").trim();
      const binary = await requestHuggingFaceBinaryAsset(
        prompt,
        routing.resolvedModel,
        modelTask
      );
      const assetUrl = saveGeneratedAsset(binary.buffer, binary.mimeType, modelTask);
      const mediaType = modelTask === "text-to-image" ? "image" : "audio";
      const assistantContent = buildMediaAssistantContent({
        mediaType,
        url: assetUrl,
        mimeType: binary.mimeType,
        model: binary.model || routing.resolvedModel,
        prompt,
      });
      saveAssistantMessage(context.conversationId, assistantContent);

      writeSseEvent(res, "done", {
        reply: mediaType === "image" ? "Imagen generada." : "Audio generado.",
        assistantContent,
        conversationId: context.conversationId,
        modelTask,
        routing,
        media: {
          type: mediaType,
          url: assetUrl,
          mimeType: binary.mimeType,
          model: binary.model || routing.resolvedModel,
          provider: binary.provider,
          prompt,
        },
      });
      clearInterval(keepAlive);
      if (!res.writableEnded) {
        res.end();
      }
      return;
    } catch (error) {
      clearInterval(keepAlive);
      console.error(error);
      if (!res.writableEnded) {
        writeSseEvent(res, "error", {
          error: buildPublicErrorMessage(error),
          detail:
            process.env.NODE_ENV === "development"
              ? String(error.message || error)
              : undefined,
        });
        res.end();
      }
      return;
    }
  }

  try {
    const generation = await requestHuggingFaceStream(
      context.contextMessages,
      effectiveOptions,
      (delta) => {
        partialReply += delta;
        writeSseEvent(res, "delta", { text: delta });
      },
      hfAbortController.signal
    );

    const finalReply = String(generation.reply || "").trim();
    if (!finalReply) {
      throw new Error("La respuesta final quedo vacia.");
    }

    saveAssistantMessage(context.conversationId, finalReply);
    writeSseEvent(res, "done", {
      reply: finalReply,
      assistantContent: finalReply,
      conversationId: context.conversationId,
      usage: generation.usage,
      modelTask,
      routing,
    });
    clearInterval(keepAlive);
    if (!res.writableEnded) {
      res.end();
    }
  } catch (error) {
    clearInterval(keepAlive);
    const wasAborted = error?.name === "AbortError" || clientClosed;
    if (wasAborted) {
      const stoppedReply = String(partialReply || "").trim();
      if (stoppedReply) {
        saveAssistantMessage(
          context.conversationId,
          `${stoppedReply}\n\n[Generacion detenida por el usuario.]`
        );
      }
      if (!res.writableEnded) {
        writeSseEvent(res, "aborted", {
          conversationId: context.conversationId,
          partialSaved: Boolean(stoppedReply),
        });
        res.end();
      }
      return;
    }

    console.error(error);
    if (!res.writableEnded) {
      writeSseEvent(res, "error", {
        error: buildPublicErrorMessage(error),
        detail:
          process.env.NODE_ENV === "development"
            ? String(error.message || error)
            : undefined,
      });
      res.end();
    }
  }
});

function shutdown() {
  try {
    db.close();
  } finally {
    process.exit(0);
  }
}

if (require.main === module) {
  app.listen(port, () => {
    console.log(`Servidor iniciado en http://localhost:${port}`);
    if (isVercel) {
      console.log("Modo Vercel detectado: almacenamiento local temporal (/tmp).");
    }
  });
}

if (!isVercel) {
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = app;
