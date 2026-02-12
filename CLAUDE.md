# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Conversational AI chat application ("Poki") with multimodal capabilities:
- Text chat using Hugging Face LLMs
- Text-to-audio generation with automatic fallback
- Text-to-image generation
- Intent-based model routing
- Real-time streaming via Server-Sent Events (SSE)
- SQLite persistence with conversation history

## Development Commands

```bash
# Install dependencies
npm install

# Start server (production mode)
npm run start

# Start with hot-reload (development)
npm run dev

# Server runs on http://localhost:3000
```

## Architecture

### Single-File Backend ([server.js:1-1320](server.js#L1-L1320))

The entire backend is in `server.js` with distinct logical sections:

1. **Environment Configuration** ([server.js:58-116](server.js#L58-L116)): Loads and normalizes env vars, handles Vercel detection
2. **Database Setup** ([server.js:131-238](server.js#L131-L238)): SQLite with prepared statements for performance
3. **Intent Router** ([server.js:297-384](server.js#L297-L384)): Analyzes user text to route to appropriate model
4. **Media Generation** ([server.js:416-512](server.js#L416-L512)): Binary asset handling (audio/image)
5. **Chat Pipeline** ([server.js:635-781](server.js#L635-L781)): Non-streaming and streaming LLM requests
6. **API Endpoints** ([server.js:887-1295](server.js#L887-L1295)): REST + SSE endpoints

### Frontend Structure

- `public/index.html`: Main layout (sidebar, chat area, settings panel)
- `public/app.js`: UI logic, streaming, settings persistence
- `public/styles.css`: Responsive fullscreen styling

### Database Schema

Two tables with foreign key cascade:

```sql
conversations (id, title, created_at, updated_at)
messages (id, conversation_id, role, content, created_at)
```

Prepared statements ([server.js:162-237](server.js#L162-L237)) cached for all operations.

## Key Concepts

### Intent-Based Model Routing

The system automatically routes requests to specialized models based on user intent:

- **Image Intent Patterns** ([server.js:324-328](server.js#L324-L328)): "genera una imagen", "crea un logo", etc.
- **Audio Intent Patterns** ([server.js:329-334](server.js#L329-L334)): "genera audio", "lee en voz alta", etc.
- **Default**: Falls back to chat model

Function `resolveModelRouting()` ([server.js:348-384](server.js#L348-L384)) handles routing logic.

### Audio Generation with Fallback

Primary model: `kugelaudio/kugelaudio-0-open`
Fallback model: `hexgrad/Kokoro-82M` with Spanish config

Fallback triggers automatically on primary failure ([server.js:476-505](server.js#L476-L505)).

### Media Message Storage

Generated media stored with special prefix `__AGENTE_MEDIA__:` followed by JSON metadata:

```javascript
{
  kind: "media",
  mediaType: "image|audio",
  url: "/generated/...",
  mimeType: "...",
  model: "...",
  prompt: "..."
}
```

See `buildMediaAssistantContent()` ([server.js:530-543](server.js#L530-L543)).

### Conversation Limits

System enforces `MAX_CONVERSATIONS` limit (default: 10) by pruning oldest conversations. Triggered on:
- Every conversation list fetch
- After creating new conversation
- On startup

See `enforceConversationLimit()` ([server.js:268-271](server.js#L268-L271)).

### SSE Streaming Protocol

Streaming endpoint `/api/chat/stream` uses SSE with events:

- `meta`: Initial metadata (conversationId, model, routing)
- `delta`: Incremental text chunks
- `done`: Final response with full text
- `error`: Error details
- `aborted`: Client-initiated stop

Client abort saves partial response with "[Generacion detenida por el usuario.]" suffix ([server.js:1265-1280](server.js#L1265-L1280)).

## Environment Variables

Required:
- `HF_API_KEY`: Hugging Face API token

Optional (with defaults in [server.js:62-115](server.js#L62-L115)):
- `PORT`: Server port (default: 3000)
- `HF_API_URL`: API endpoint
- `HF_MODEL`: Default chat model
- `HF_MODEL_TEXT_TO_AUDIO`, `HF_MODEL_TEXT_TO_AUDIO_PROVIDER`, `HF_MODEL_TEXT_TO_AUDIO_PARAMETERS`
- `HF_MODEL_TEXT_TO_AUDIO_FALLBACK`, `HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PROVIDER`, `HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PARAMETERS`
- `HF_MODEL_TEXT_TO_IMAGE`, `HF_MODEL_TEXT_TO_IMAGE_PROVIDER`
- `HF_SYSTEM_PROMPT`: Custom system prompt (augments built-in Poki prompt)
- `HF_MODELS`: Comma-separated list of additional models
- `MAX_CONVERSATIONS`: History limit (default: 10)

## Vercel Deployment

Configured via [vercel.json](vercel.json):
- Single serverless function wrapping `server.js`
- Static files served from `public/` directory
- Storage in `/tmp` (ephemeral)
- Generated media returns as data URLs instead of file paths ([server.js:515-517](server.js#L515-L517))

Detection: `process.env.VERCEL` ([server.js:60](server.js#L60))

**Important**: Environment variables must be configured in Vercel Dashboard (Settings > Environment Variables), not in `vercel.json`. See [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md) for complete setup guide.

## API Endpoints

- `GET /api/health` - Health check with optional HF auth validation (?authCheck=1)
- `GET /api/chat-capabilities` - Model catalog, limits, defaults
- `GET /api/conversations` - List all conversations
- `POST /api/conversations` - Create new conversation
- `PATCH /api/conversations/:id` - Update conversation title
- `DELETE /api/conversations/:id` - Delete conversation
- `GET /api/conversations/:id/messages` - Get conversation messages
- `POST /api/chat` - Non-streaming chat/generation
- `POST /api/chat/stream` - SSE streaming chat/generation
- `GET /generated/:filename` - Static media files (local only)

## Important Constraints

1. **Message Length**: User messages capped at 4000 chars ([server.js:815-817](server.js#L815-L817))
2. **Stop Sequences**: Max 4, each 120 chars ([server.js:284-288](server.js#L284-L288))
3. **Context Limit**: Min 4, max 40 messages ([server.js:124](server.js#L124))
4. **Conversation History**: Pruned to `MAX_CONVERSATIONS` automatically
5. **Media Prefix**: Never remove `__AGENTE_MEDIA__:` prefix from assistant messages—it's used for media rendering

## Error Handling

User-facing errors normalized via `buildPublicErrorMessage()` ([server.js:33-56](server.js#L33-L56)):
- HF auth errors → Spanish message about checking HF_API_KEY
- Credit depletion → Spanish message about credits
- Generic fallback for other errors

Development mode includes raw error details ([server.js:1118-1120](server.js#L1118-L1120)).

## System Prompt

Built-in Poki prompt ([server.js:92-99](server.js#L92-L99)) defines core behavior:
- Bilingual (Spanish/English)
- Context-aware responses
- No literal repetition of user input

Custom prompts augment (don't replace) this via `composeSystemPrompt()` ([server.js:290-296](server.js#L290-L296)).
