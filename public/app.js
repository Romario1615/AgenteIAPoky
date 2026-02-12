const SETTINGS_KEY = "agente_ia_settings_v2";

const state = {
  conversations: [],
  activeConversationId: null,
  isSending: false,
  currentAbortController: null,
  capabilities: null,
  settings: null,
};

const appShell = document.getElementById("app-shell");
const conversationList = document.getElementById("conversation-list");
const conversationCounter = document.getElementById("conversation-counter");
const messagesContainer = document.getElementById("messages");
const chatTitle = document.getElementById("chat-title");
const modelBadge = document.getElementById("model-badge");
const composerStatus = document.getElementById("composer-status");
const newChatBtn = document.getElementById("new-chat-btn");
const regenerateBtn = document.getElementById("regenerate-btn");
const stopBtn = document.getElementById("stop-btn");
const toggleSettingsBtn = document.getElementById("toggle-settings-btn");
const closeSettingsBtn = document.getElementById("close-settings-btn");
const composerForm = document.getElementById("composer-form");
const messageInput = document.getElementById("message-input");
const sendBtn = document.getElementById("send-btn");
const toggleSidebarBtn = document.getElementById("toggle-sidebar-btn");
const mobileOverlay = document.getElementById("mobile-overlay");
const quickPromptContainer = document.getElementById("quick-prompts");
const taskMenu = document.getElementById("task-menu");

const modelInput = document.getElementById("model-input");
const modelList = document.getElementById("model-list");
const modelPresets = document.getElementById("model-presets");
const systemPromptInput = document.getElementById("system-prompt-input");
const temperatureInput = document.getElementById("temperature-input");
const topPInput = document.getElementById("top-p-input");
const maxTokensInput = document.getElementById("max-tokens-input");
const contextLimitInput = document.getElementById("context-limit-input");
const presencePenaltyInput = document.getElementById("presence-penalty-input");
const frequencyPenaltyInput = document.getElementById("frequency-penalty-input");
const stopInput = document.getElementById("stop-input");
const streamInput = document.getElementById("stream-input");
const temperatureValue = document.getElementById("temperature-value");
const topPValue = document.getElementById("top-p-value");
const maxTokensValue = document.getElementById("max-tokens-value");
const contextLimitValue = document.getElementById("context-limit-value");
const presencePenaltyValue = document.getElementById("presence-penalty-value");
const frequencyPenaltyValue = document.getElementById("frequency-penalty-value");
const saveSettingsBtn = document.getElementById("save-settings-btn");
const resetSettingsBtn = document.getElementById("reset-settings-btn");
const settingsNote = document.getElementById("settings-note");
const streamSwitchField = streamInput?.closest(".switch-field");
const MEDIA_MESSAGE_PREFIX = "__AGENTE_MEDIA__:";
const FALLBACK_MODELS = [
  "Qwen/Qwen2.5-7B-Instruct",
  "meta-llama/Llama-3.1-8B-Instruct",
  "kugelaudio/kugelaudio-0-open",
  "hexgrad/Kokoro-82M",
  "stabilityai/stable-diffusion-xl-base-1.0",
];

function sqliteDateToLocal(dateString) {
  if (!dateString) return null;
  const normalized = dateString.includes("T")
    ? dateString
    : `${dateString.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function formatDate(dateString) {
  const date = sqliteDateToLocal(dateString);
  if (!date) return "";
  return new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function autoResizeInput() {
  messageInput.style.height = "auto";
  messageInput.style.height = `${Math.min(messageInput.scrollHeight, 190)}px`;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    signal: options.signal,
  });

  const contentType = response.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await response.json() : await response.text();

  if (!response.ok) {
    const errorMessage =
      typeof payload === "string"
        ? payload
        : payload.error || "Error en la solicitud.";
    throw new Error(errorMessage);
  }

  return payload;
}

function clamp(value, min, max, fallback, precision = 4) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const bounded = Math.min(max, Math.max(min, numeric));
  return Number(bounded.toFixed(precision));
}

function clampInt(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const rounded = Math.round(numeric);
  return Math.min(max, Math.max(min, rounded));
}

function parseStopInput(raw) {
  return String(raw || "")
    .split("||")
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .slice(0, 4);
}

function setSidebarOpen(isOpen) {
  appShell.classList.toggle("sidebar-open", isOpen);
}

function setSettingsOpen(isOpen) {
  appShell.classList.toggle("settings-open", isOpen);
}

function closePanels() {
  setSidebarOpen(false);
  setSettingsOpen(false);
}

function parseStoredAssistantContent(rawContent) {
  const text = String(rawContent || "");
  if (!text.startsWith(MEDIA_MESSAGE_PREFIX)) {
    return { kind: "text", text };
  }

  try {
    const parsed = JSON.parse(text.slice(MEDIA_MESSAGE_PREFIX.length));
    if (parsed && parsed.kind === "media" && typeof parsed.mediaType === "string") {
      return parsed;
    }
  } catch {
    // Fallback a texto si el payload no es valido.
  }

  return { kind: "text", text };
}

function summarizeMessageContent(rawContent) {
  const parsed = parseStoredAssistantContent(rawContent);
  if (parsed.kind === "media") {
    return String(
      parsed.text ||
        (parsed.mediaType === "image" ? "Imagen generada" : "Audio generado")
    );
  }
  return String(parsed.text || "").replace(/\s+/g, " ").trim();
}

function getModelTask(modelName) {
  const model = String(modelName || "").trim();
  if (!model) return "chat";

  const knownModelTypes = state.capabilities?.modelTypes || {};
  const task = knownModelTypes[model];
  if (typeof task === "string" && task) {
    return task;
  }

  const specialized = state.capabilities?.specializedModels || {};
  if (model === specialized.textToAudio) return "text-to-audio";
  if (model === specialized.textToImage) return "text-to-image";

  return "chat";
}

function getPreferredModelForTask(task) {
  const specialized = state.capabilities?.specializedModels || {};
  if (task === "text-to-image" && specialized.textToImage) {
    return String(specialized.textToImage);
  }
  if (task === "text-to-audio" && specialized.textToAudio) {
    return String(specialized.textToAudio);
  }

  const defaultsModel = String(state.capabilities?.defaults?.model || "").trim();
  if (task === "chat" && defaultsModel) {
    return defaultsModel;
  }

  const modelTypes = state.capabilities?.modelTypes || {};
  const available = resolveModelOptions(state.capabilities || {});
  const byTask = available.find((model) => modelTypes[model] === task);
  if (byTask) {
    return String(byTask);
  }

  return defaultsModel || FALLBACK_MODELS[0];
}

function syncTaskMenuSelection() {
  if (!taskMenu || !state.settings) return;
  const activeTask = getModelTask(state.settings.model);
  const buttons = taskMenu.querySelectorAll("button[data-task]");
  for (const button of buttons) {
    const task = String(button.dataset.task || "").trim();
    button.classList.toggle("is-active", task === activeTask);
  }
}

function applyTaskSelection(task) {
  if (!state.capabilities) return;
  const normalizedTask = String(task || "").trim();
  if (!normalizedTask) return;
  const modelForTask = getPreferredModelForTask(normalizedTask);
  if (!modelForTask) return;
  modelInput.value = modelForTask;

  const noteByTask = {
    chat: "Modo Solo chat activo.",
    "text-to-image": "Modo Genera imagen activo.",
    "text-to-audio": "Modo Crea audios activo.",
  };
  commitSettings(noteByTask[normalizedTask] || "Modelo actualizado.");
}

function setComposerStatus(text, tone = "default") {
  composerStatus.textContent = text;
  if (tone === "error") {
    composerStatus.style.color = "#b02f44";
    return;
  }
  if (tone === "success") {
    composerStatus.style.color = "#0f8a63";
    return;
  }
  composerStatus.style.color = "";
}

function refreshActionButtons() {
  const hasConversation = Number.isInteger(state.activeConversationId);
  regenerateBtn.disabled = !hasConversation || state.isSending;
  stopBtn.disabled = !state.isSending || !state.currentAbortController;
  sendBtn.disabled = state.isSending;
}

function updateModelBadge() {
  if (!state.settings) {
    modelBadge.textContent = "Modelo activo: Cargando...";
    return;
  }
  const task = getModelTask(state.settings.model);
  const taskLabel =
    task === "text-to-image"
      ? "imagen"
      : task === "text-to-audio"
        ? "audio"
        : "chat";
  const streamLabel =
    task === "chat"
      ? state.settings.stream
        ? "Tiempo real ON"
        : "Tiempo real OFF"
      : "Tiempo real N/A";
  modelBadge.textContent = `Modelo activo: ${state.settings.model} (${taskLabel}) | ${streamLabel}`;
}

function updateChatTitle() {
  const active = state.conversations.find(
    (conversation) => conversation.id === state.activeConversationId
  );
  chatTitle.textContent = active?.title || "Nuevo chat";
}

function clearMessages() {
  messagesContainer.innerHTML = "";
}

function makeTypingDots() {
  const wrapper = document.createElement("span");
  wrapper.className = "typing-dots";
  wrapper.innerHTML = "<span></span><span></span><span></span>";
  return wrapper;
}

function createMessageElement({
  role,
  content = "",
  createdAt = null,
  isTyping = false,
}) {
  const article = document.createElement("article");
  article.className = `message ${role}`;

  const card = document.createElement("div");
  card.className = "message-card";

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = role === "assistant" ? "AI" : role === "user" ? "TU" : "SYS";

  const main = document.createElement("div");
  main.className = "message-main";

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  function renderBubbleContent(contentValue) {
    bubble.innerHTML = "";
    if (role !== "assistant") {
      bubble.textContent = String(contentValue || "");
      return;
    }

    const parsed = parseStoredAssistantContent(contentValue);
    if (parsed.kind !== "media") {
      bubble.textContent = String(parsed.text || "");
      return;
    }

    const mediaContainer = document.createElement("div");
    mediaContainer.className = "bubble-media";

    const label = document.createElement("p");
    label.className = "bubble-media-label";
    label.textContent = String(
      parsed.text ||
        (parsed.mediaType === "image" ? "Imagen generada" : "Audio generado")
    );
    mediaContainer.appendChild(label);

    if (typeof parsed.url !== "string" || !parsed.url.trim()) {
      const fallback = document.createElement("p");
      fallback.className = "bubble-media-error";
      fallback.textContent = "No se encontro el recurso multimedia.";
      mediaContainer.appendChild(fallback);
      bubble.appendChild(mediaContainer);
      return;
    }

    if (parsed.mediaType === "image") {
      const image = document.createElement("img");
      image.className = "bubble-image";
      image.loading = "lazy";
      image.src = parsed.url;
      image.alt = String(parsed.prompt || "Imagen generada por IA");
      mediaContainer.appendChild(image);
    } else if (parsed.mediaType === "audio") {
      const audio = document.createElement("audio");
      audio.className = "bubble-audio";
      audio.controls = true;
      audio.preload = "metadata";
      audio.src = parsed.url;
      mediaContainer.appendChild(audio);
    } else {
      const unsupported = document.createElement("p");
      unsupported.className = "bubble-media-error";
      unsupported.textContent = "Tipo de multimedia no soportado.";
      mediaContainer.appendChild(unsupported);
    }

    if (typeof parsed.model === "string" && parsed.model.trim()) {
      const modelLine = document.createElement("p");
      modelLine.className = "bubble-media-model";
      modelLine.textContent = `Modelo: ${parsed.model}`;
      mediaContainer.appendChild(modelLine);
    }

    bubble.appendChild(mediaContainer);
  }
  if (isTyping) {
    bubble.appendChild(makeTypingDots());
  } else {
    renderBubbleContent(content);
  }

  const meta = document.createElement("div");
  meta.className = "message-meta";
  const actor = role === "assistant" ? "Asistente" : role === "user" ? "Tu" : "Sistema";
  meta.textContent = `${actor} - ${formatDate(createdAt) || "ahora"}`;

  main.appendChild(bubble);
  main.appendChild(meta);
  card.appendChild(avatar);
  card.appendChild(main);
  article.appendChild(card);

  messagesContainer.appendChild(article);
  messagesContainer.scrollTop = messagesContainer.scrollHeight;

  return {
    article,
    bubble,
    meta,
    setText(text, createdAtValue = null) {
      renderBubbleContent(text);
      meta.textContent = `${actor} - ${formatDate(createdAtValue) || "ahora"}`;
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    },
  };
}

function appendMessage(role, content, createdAt = null) {
  const empty = document.getElementById("empty-state");
  empty?.remove();
  return createMessageElement({ role, content, createdAt, isTyping: false });
}

function appendStreamingPlaceholder() {
  const empty = document.getElementById("empty-state");
  empty?.remove();
  return createMessageElement({ role: "assistant", isTyping: true });
}

function appendErrorMessage(message) {
  const node = appendMessage("error", message, new Date().toISOString());
  node.article.classList.add("error");
}

function showEmptyState() {
  clearMessages();
  const empty = document.createElement("div");
  empty.className = "empty-state";
  empty.id = "empty-state";
  empty.innerHTML = `
    <h3>Bienvenido al chat</h3>
    <p>Escribe un mensaje para empezar. Puedes ajustar modelo, temperatura y mas parametros en el panel de ajustes.</p>
  `;
  messagesContainer.appendChild(empty);
}

function removeLastAssistantFromView() {
  const nodes = Array.from(messagesContainer.querySelectorAll(".message.assistant"));
  const last = nodes.at(-1);
  if (last) {
    last.remove();
  }
}

function buildConversationMeta(conversation) {
  const lastMessage = conversation.last_message
    ? summarizeMessageContent(conversation.last_message)
    : "Sin mensajes";
  return `${formatDate(conversation.updated_at)} - ${lastMessage}`;
}

function renderConversationList() {
  conversationList.innerHTML = "";
  conversationCounter.textContent = String(state.conversations.length);

  for (const conversation of state.conversations) {
    const item = document.createElement("li");
    item.className = "conversation-row";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "conversation-item";
    if (conversation.id === state.activeConversationId) {
      button.classList.add("active");
    }

    const title = document.createElement("p");
    title.className = "conversation-item-title";
    title.textContent = conversation.title;
    button.title = conversation.title;

    button.appendChild(title);
    button.addEventListener("click", () => {
      openConversation(conversation.id);
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "conversation-delete-btn";
    deleteBtn.textContent = "X";
    deleteBtn.setAttribute("aria-label", "Eliminar conversacion");
    deleteBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      const ok = window.confirm(
        `Eliminar la conversacion "${conversation.title}"?`
      );
      if (!ok) return;
      await deleteConversation(conversation.id);
    });

    item.appendChild(button);
    item.appendChild(deleteBtn);
    conversationList.appendChild(item);
  }
}

async function loadConversations() {
  const data = await api("/api/conversations");
  state.conversations = data.conversations || [];
  if (
    Number.isInteger(state.activeConversationId) &&
    !state.conversations.some(
      (conversation) => conversation.id === state.activeConversationId
    )
  ) {
    state.activeConversationId = state.conversations[0]?.id ?? null;
  }
  renderConversationList();
  updateChatTitle();
  refreshActionButtons();
}

async function openConversation(conversationId) {
  state.activeConversationId = Number(conversationId);
  updateChatTitle();
  renderConversationList();
  refreshActionButtons();
  closePanels();

  const data = await api(`/api/conversations/${state.activeConversationId}/messages`);
  clearMessages();

  if (!data.messages.length) {
    showEmptyState();
    return;
  }

  for (const message of data.messages) {
    appendMessage(message.role, message.content, message.created_at);
  }
}

async function deleteConversation(conversationId) {
  await api(`/api/conversations/${conversationId}`, { method: "DELETE" });

  if (state.activeConversationId === conversationId) {
    state.activeConversationId = null;
  }

  await loadConversations();

  if (state.activeConversationId == null && state.conversations.length > 0) {
    await openConversation(state.conversations[0].id);
  } else if (state.activeConversationId == null) {
    showEmptyState();
  }
}

async function createNewConversation() {
  const data = await api("/api/conversations", {
    method: "POST",
    body: JSON.stringify({ title: "Nuevo chat" }),
  });

  state.activeConversationId = Number(data.conversation.id);
  await loadConversations();
  showEmptyState();
  messageInput.focus();
  closePanels();
}

function setSendingState(isSending) {
  state.isSending = isSending;
  messageInput.disabled = isSending;
  refreshActionButtons();
}

async function streamRequest(payload, handlers, signal) {
  const response = await fetch("/api/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const json = await response.json();
      throw new Error(json.error || "No se pudo iniciar el stream.");
    }
    const text = await response.text();
    throw new Error(text || "No se pudo iniciar el stream.");
  }

  if (!response.body) {
    throw new Error("El navegador no soporta streaming en este contexto.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const rawEvent = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
      processSseBlock(rawEvent, handlers);
    }
  }

  if (buffer.trim()) {
    processSseBlock(buffer, handlers);
  }
}

function processSseBlock(block, handlers) {
  const normalized = block.replace(/\r/g, "");
  const lines = normalized.split("\n");
  let eventName = "message";
  const dataChunks = [];

  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
      continue;
    }
    if (line.startsWith("data:")) {
      dataChunks.push(line.slice(5).trim());
    }
  }

  if (dataChunks.length === 0) return;
  const rawData = dataChunks.join("\n");
  let payload = rawData;
  try {
    payload = JSON.parse(rawData);
  } catch {
    payload = rawData;
  }

  const handler = handlers[eventName];
  if (typeof handler === "function") {
    handler(payload);
  }
}

function sanitizeSettings(candidate) {
  const defaults = state.capabilities.defaults;
  const ranges = state.capabilities.limits;
  const [tempMin, tempMax] = ranges.temperature;
  const [topPMin, topPMax] = ranges.topP;
  const [maxTokensMin, maxTokensMax] = ranges.maxTokens;
  const [contextMin, contextMax] = ranges.contextLimit;
  const [presenceMin, presenceMax] = ranges.presencePenalty;
  const [freqMin, freqMax] = ranges.frequencyPenalty;

  const modelValue = String(candidate.model || "").trim();
  const systemPromptValue = String(candidate.systemPrompt || "").trim();
  return {
    model: modelValue || defaults.model,
    systemPrompt: systemPromptValue || defaults.systemPrompt,
    temperature: clamp(candidate.temperature, tempMin, tempMax, defaults.temperature),
    topP: clamp(candidate.topP, topPMin, topPMax, defaults.topP),
    maxTokens: clampInt(candidate.maxTokens, maxTokensMin, maxTokensMax, defaults.maxTokens),
    contextLimit: clampInt(
      candidate.contextLimit,
      contextMin,
      contextMax,
      defaults.contextLimit
    ),
    presencePenalty: clamp(
      candidate.presencePenalty,
      presenceMin,
      presenceMax,
      defaults.presencePenalty
    ),
    frequencyPenalty: clamp(
      candidate.frequencyPenalty,
      freqMin,
      freqMax,
      defaults.frequencyPenalty
    ),
    stopInput: String(candidate.stopInput || "").trim(),
    stream: Boolean(candidate.stream),
  };
}

function persistSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
}

function loadSettingsFromStorage() {
  const raw = localStorage.getItem(SETTINGS_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function applySettingsToForm() {
  const settings = state.settings;
  modelInput.value = settings.model;
  systemPromptInput.value = settings.systemPrompt;
  temperatureInput.value = String(settings.temperature);
  topPInput.value = String(settings.topP);
  maxTokensInput.value = String(settings.maxTokens);
  contextLimitInput.value = String(settings.contextLimit);
  presencePenaltyInput.value = String(settings.presencePenalty);
  frequencyPenaltyInput.value = String(settings.frequencyPenalty);
  stopInput.value = settings.stopInput;
  streamInput.checked = settings.stream;
  syncRangeOutputs();
  updateModelBadge();
  syncModelPresetSelection();
  syncTaskMenuSelection();
  syncStreamingControlAvailability();
}

function syncStreamingControlAvailability() {
  if (!state.settings) return;
  const isChatTask = getModelTask(state.settings.model) === "chat";
  streamInput.disabled = !isChatTask;
  if (streamSwitchField) {
    streamSwitchField.classList.toggle("is-disabled", !isChatTask);
  }
  streamInput.title = isChatTask
    ? "Activa o desactiva streaming para respuestas de chat."
    : "Streaming solo disponible para modelos de chat.";
}

function syncRangeOutputs() {
  temperatureValue.value = Number(temperatureInput.value).toFixed(2);
  topPValue.value = Number(topPInput.value).toFixed(2);
  maxTokensValue.value = String(maxTokensInput.value);
  contextLimitValue.value = String(contextLimitInput.value);
  presencePenaltyValue.value = Number(presencePenaltyInput.value).toFixed(2);
  frequencyPenaltyValue.value = Number(frequencyPenaltyInput.value).toFixed(2);
}

function readSettingsFromForm() {
  return sanitizeSettings({
    model: modelInput.value,
    systemPrompt: systemPromptInput.value,
    temperature: temperatureInput.value,
    topP: topPInput.value,
    maxTokens: maxTokensInput.value,
    contextLimit: contextLimitInput.value,
    presencePenalty: presencePenaltyInput.value,
    frequencyPenalty: frequencyPenaltyInput.value,
    stopInput: stopInput.value,
    stream: streamInput.checked,
  });
}

function commitSettings(note = "Ajustes guardados.") {
  state.settings = readSettingsFromForm();
  persistSettings();
  applySettingsToForm();
  settingsNote.textContent = note;
}

function resetSettingsToDefault() {
  state.settings = sanitizeSettings({
    ...state.capabilities.defaults,
    stopInput: "",
    stream: state.capabilities.defaults.stream,
  });
  applySettingsToForm();
  persistSettings();
  settingsNote.textContent = "Ajustes restablecidos.";
}

function buildRequestOptions() {
  const settings = state.settings;
  const modelTask = getModelTask(settings.model);
  return {
    model: settings.model,
    systemPrompt: settings.systemPrompt,
    temperature: settings.temperature,
    topP: settings.topP,
    maxTokens: settings.maxTokens,
    contextLimit: settings.contextLimit,
    presencePenalty: settings.presencePenalty,
    frequencyPenalty: settings.frequencyPenalty,
    stop: parseStopInput(settings.stopInput),
    stream: modelTask === "chat" && settings.stream,
  };
}

function resolveModelOptions(capabilities) {
  const available = Array.isArray(capabilities?.availableModels)
    ? capabilities.availableModels
    : [];
  const specialized = capabilities?.specializedModels
    ? Object.values(capabilities.specializedModels)
    : [];
  return Array.from(
    new Set(
      [...available, ...specialized, ...FALLBACK_MODELS]
        .map((value) => String(value || "").trim())
        .filter(Boolean)
    )
  );
}

function renderModelOptions(models) {
  modelList.innerHTML = "";
  for (const model of models) {
    const option = document.createElement("option");
    option.value = model;
    modelList.appendChild(option);
  }

  if (!modelPresets) return;
  modelPresets.innerHTML = "";
  for (const model of models) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "quick-chip";
    button.dataset.model = model;
    button.textContent = model;
    modelPresets.appendChild(button);
  }
}

function syncModelPresetSelection() {
  if (!modelPresets || !state.settings) return;
  const selectedModel = String(state.settings.model || "").trim();
  const buttons = modelPresets.querySelectorAll("button[data-model]");
  for (const button of buttons) {
    const candidate = String(button.dataset.model || "").trim();
    button.classList.toggle("is-active", candidate === selectedModel);
  }
}

async function loadCapabilities() {
  const data = await api("/api/chat-capabilities");
  state.capabilities = data;

  const defaultsFromServer = sanitizeSettings({
    ...data.defaults,
    stopInput: "",
  });
  const storageSettings = loadSettingsFromStorage();
  state.settings = sanitizeSettings(storageSettings || defaultsFromServer);

  const models = resolveModelOptions(data);
  renderModelOptions(models);

  applySettingsToForm();
}

async function sendMessage({ regenerate = false, quickPromptText = "" } = {}) {
  if (state.isSending) return;
  commitSettings("");

  const rawValue = quickPromptText || messageInput.value || "";
  const message = rawValue.trim();
  if (!regenerate && !message) return;
  if (regenerate && !state.activeConversationId) {
    appendErrorMessage("No hay una conversacion activa para regenerar.");
    return;
  }

  const modelTask = getModelTask(state.settings.model);
  const useStreaming = modelTask === "chat" && state.settings.stream;
  setSendingState(true);
  const generationLabel =
    modelTask === "text-to-image"
      ? "Generando imagen..."
      : modelTask === "text-to-audio"
        ? "Generando audio..."
        : "Generando respuesta...";
  setComposerStatus(generationLabel, "default");

  if (!regenerate) {
    appendMessage("user", message, new Date().toISOString());
    messageInput.value = "";
    autoResizeInput();
  } else {
    removeLastAssistantFromView();
  }

  const assistantNode = appendStreamingPlaceholder();
  let fullText = "";
  const requestController = new AbortController();
  state.currentAbortController = requestController;
  refreshActionButtons();

  try {
    const payload = {
      conversationId: state.activeConversationId,
      regenerate,
      options: buildRequestOptions(),
    };
    if (!regenerate) {
      payload.message = message;
    }

    if (useStreaming) {
      let serverError = null;
      let donePayload = null;

      await streamRequest(
        payload,
        {
          meta: (data) => {
            if (Number.isInteger(Number(data.conversationId))) {
              state.activeConversationId = Number(data.conversationId);
            }
          },
          delta: (data) => {
            const token = String(data?.text || "");
            if (!token) return;
            fullText += token;
            assistantNode.setText(fullText, new Date().toISOString());
          },
          done: (data) => {
            donePayload = data;
          },
          error: (data) => {
            serverError = data?.error || "Error durante el streaming.";
          },
          aborted: () => {
            setComposerStatus("Generacion detenida.", "default");
          },
        },
        requestController.signal
      );

      if (serverError) {
        throw new Error(serverError);
      }

      const assistantContent = String(
        donePayload?.assistantContent || donePayload?.reply || fullText || ""
      );
      const finalReply = assistantContent.trim() || "Sin respuesta";
      assistantNode.setText(finalReply, new Date().toISOString());
      if (donePayload && Number.isInteger(Number(donePayload.conversationId))) {
        state.activeConversationId = Number(donePayload.conversationId);
      }
    } else {
      const data = await api("/api/chat", {
        method: "POST",
        body: JSON.stringify(payload),
        signal: requestController.signal,
      });
      state.activeConversationId = Number(data.conversationId);
      const assistantContent = String(data.assistantContent || data.reply || "Sin respuesta");
      assistantNode.setText(assistantContent, new Date().toISOString());
    }

    setComposerStatus("Listo", "success");
    await loadConversations();
    if (state.activeConversationId) {
      updateChatTitle();
    }
  } catch (error) {
    if (error?.name === "AbortError") {
      assistantNode.setText(
        String(fullText || "Generacion detenida por el usuario."),
        new Date().toISOString()
      );
      setComposerStatus("Generacion detenida.", "default");
      await loadConversations();
      return;
    }

    assistantNode.article.remove();
    appendErrorMessage(error.message || "No se pudo enviar el mensaje.");
    setComposerStatus("Error al responder.", "error");
  } finally {
    state.currentAbortController = null;
    setSendingState(false);
    messageInput.disabled = false;
    messageInput.focus();
  }
}

function stopStreaming() {
  if (!state.currentAbortController) return;
  setComposerStatus("Deteniendo...", "default");
  state.currentAbortController.abort();
  refreshActionButtons();
}

async function regenerateLastResponse() {
  await sendMessage({ regenerate: true });
}

function bindSettingsEvents() {
  [
    temperatureInput,
    topPInput,
    maxTokensInput,
    contextLimitInput,
    presencePenaltyInput,
    frequencyPenaltyInput,
  ].forEach((input) => {
    input.addEventListener("input", syncRangeOutputs);
  });

  saveSettingsBtn.addEventListener("click", () => {
    commitSettings("Ajustes guardados.");
  });

  resetSettingsBtn.addEventListener("click", resetSettingsToDefault);

  modelInput.addEventListener("change", () => {
    commitSettings("Modelo actualizado.");
  });

  if (modelPresets) {
    modelPresets.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const button = target.closest("button[data-model]");
      if (!(button instanceof HTMLButtonElement)) return;
      const selectedModel = String(button.dataset.model || "").trim();
      if (!selectedModel) return;
      modelInput.value = selectedModel;
      commitSettings("Modelo actualizado.");
    });
  }

  streamInput.addEventListener("change", () => {
    commitSettings("Streaming actualizado.");
  });
}

function setupEvents() {
  newChatBtn.addEventListener("click", createNewConversation);
  regenerateBtn.addEventListener("click", regenerateLastResponse);
  stopBtn.addEventListener("click", stopStreaming);

  composerForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage();
  });

  messageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  messageInput.addEventListener("input", autoResizeInput);

  toggleSidebarBtn.addEventListener("click", () => {
    setSidebarOpen(!appShell.classList.contains("sidebar-open"));
    setSettingsOpen(false);
  });

  toggleSettingsBtn.addEventListener("click", () => {
    setSettingsOpen(!appShell.classList.contains("settings-open"));
    setSidebarOpen(false);
  });

  closeSettingsBtn.addEventListener("click", () => setSettingsOpen(false));
  mobileOverlay.addEventListener("click", closePanels);

  if (taskMenu) {
    taskMenu.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const button = target.closest("button[data-task]");
      if (!(button instanceof HTMLButtonElement)) return;
      const task = String(button.dataset.task || "").trim();
      applyTaskSelection(task);
    });
  }

  quickPromptContainer.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (!target.classList.contains("quick-chip")) return;
    const prompt = String(target.dataset.prompt || "").trim();
    if (!prompt) return;
    messageInput.value = prompt;
    autoResizeInput();
    sendMessage({ quickPromptText: prompt });
  });

  bindSettingsEvents();
}

async function bootstrap() {
  setupEvents();
  autoResizeInput();
  await loadCapabilities();
  await loadConversations();

  if (state.conversations.length > 0) {
    await openConversation(state.conversations[0].id);
  } else {
    showEmptyState();
  }

  refreshActionButtons();
  setComposerStatus("Listo", "success");
}

bootstrap().catch((error) => {
  console.error(error);
  appendErrorMessage("No se pudo iniciar la aplicacion.");
});
