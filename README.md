# Agente IA Conversacional

Aplicacion de chat estilo conversacional con:

- Frontend en HTML, CSS y JavaScript (responsive fullscreen).
- Backend en Node.js + Express.
- Memoria persistente con SQLite (`better-sqlite3`).
- Integracion con la API de Hugging Face.
- Streaming en tiempo real (SSE).
- Catalogo de modelos ampliado con presets para:
  - `text-to-audio`
  - `text-to-image`
- Generacion de audio e imagen desde el mismo flujo de chat:
  - `kugelaudio/kugelaudio-0-open` (texto a audio, multilenguaje)
  - fallback automatico a `hexgrad/Kokoro-82M` si el proveedor principal falla
    (con voz/idioma configurados para espanol)
  - `stabilityai/stable-diffusion-xl-base-1.0` (texto a imagen)
- Router de intencion: si el usuario pide "crear imagen" o "crear audio",
  el backend enruta automaticamente al modelo especializado aunque el modelo
  activo en UI sea de chat.
- Ajustes avanzados del modelo desde UI:
  - `model`
  - `systemPrompt`
  - `temperature`
  - `topP`
  - `maxTokens`
  - `presencePenalty`
  - `frequencyPenalty`
  - `contextLimit`
  - `stop sequences`
- Regeneracion de respuesta y detener generacion.

## Requisitos

- Node.js 20+ (probado en Node.js 22).

## Ejecutar

```bash
npm install
npm run start
```

Abrir: `http://localhost:3000`

## Deploy en Vercel

Este repo incluye `vercel.json` para desplegar como funcion Node en Vercel.

Pasos:

1. Subir este proyecto a GitHub (rama `main`).
2. En Vercel, crear un proyecto desde el repositorio.
3. Configurar variables de entorno en Vercel:
   - `HF_API_KEY` (obligatoria)
   - `HF_API_URL`
   - `HF_MODEL`
   - `HF_MODEL_TEXT_TO_AUDIO`
   - `HF_MODEL_TEXT_TO_AUDIO_PROVIDER`
   - `HF_MODEL_TEXT_TO_AUDIO_PARAMETERS`
   - `HF_MODEL_TEXT_TO_AUDIO_FALLBACK`
   - `HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PROVIDER`
   - `HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PARAMETERS`
   - `HF_MODEL_TEXT_TO_IMAGE`
   - `HF_MODEL_TEXT_TO_IMAGE_PROVIDER`
   - `HF_SYSTEM_PROMPT`
   - `HF_MODELS`
4. Deploy.

Nota: en Vercel el almacenamiento local es temporal (`/tmp`), por lo que SQLite y archivos generados no son persistentes entre despliegues/instancias.

## Variables de entorno

Archivo `.env`:

```env
PORT=3000
HF_API_KEY=tu_token
HF_API_URL=https://router.huggingface.co/v1/chat/completions
HF_MODEL=Qwen/Qwen2.5-7B-Instruct
HF_MODEL_TEXT_TO_AUDIO=kugelaudio/kugelaudio-0-open
HF_MODEL_TEXT_TO_AUDIO_PROVIDER=auto
HF_MODEL_TEXT_TO_AUDIO_PARAMETERS={}
HF_MODEL_TEXT_TO_AUDIO_FALLBACK=hexgrad/Kokoro-82M
HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PROVIDER=replicate
HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PARAMETERS={"voice":"ff_siwis","lang_code":"e","speed":1}
HF_MODEL_TEXT_TO_IMAGE=stabilityai/stable-diffusion-xl-base-1.0
HF_MODEL_TEXT_TO_IMAGE_PROVIDER=hf-inference
HF_SYSTEM_PROMPT=Eres un asistente claro, amable y practico.
HF_MODELS=Qwen/Qwen2.5-7B-Instruct,meta-llama/Llama-3.1-8B-Instruct
```

## Endpoints API

- `GET /api/health`
- `GET /api/chat-capabilities`
- `GET /api/conversations`
- `POST /api/conversations`
- `PATCH /api/conversations/:id`
- `GET /api/conversations/:id/messages`
- `DELETE /api/conversations/:id`
- `POST /api/chat`
- `POST /api/chat/stream`

## Estructura

- `server.js`: API + DB + proxy a Hugging Face (streaming/no-stream).
- `public/index.html`: layout principal con sidebar, chat y panel de ajustes.
- `public/styles.css`: estilo responsive fullscreen.
- `public/app.js`: logica de UI, streaming, historial y ajustes del modelo.
