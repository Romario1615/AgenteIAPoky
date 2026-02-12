# Guía de Despliegue en Vercel

## Configuración de Variables de Entorno

Para que la aplicación funcione correctamente en Vercel, debes configurar las siguientes variables de entorno en el dashboard de Vercel (Settings > Environment Variables):

### Variables Obligatorias

```
HF_API_KEY=tu_token_de_huggingface
```

**IMPORTANTE**: Esta variable es absolutamente necesaria. Sin ella, la aplicación no funcionará.

### Variables Opcionales (con valores por defecto)

Si no las configuras, se usarán los valores por defecto del código:

```
HF_API_URL=https://router.huggingface.co/v1/chat/completions
HF_MODEL=Qwen/Qwen2.5-7B-Instruct
HF_MODELS=Qwen/Qwen2.5-7B-Instruct,meta-llama/Llama-3.1-8B-Instruct
HF_SYSTEM_PROMPT=Tu nombre es Poki. Analiza primero el contexto de la conversacion antes de responder...
```

### Variables para Audio (Text-to-Speech)

```
HF_MODEL_TEXT_TO_AUDIO=kugelaudio/kugelaudio-0-open
HF_MODEL_TEXT_TO_AUDIO_PROVIDER=auto
HF_MODEL_TEXT_TO_AUDIO_PARAMETERS={}

HF_MODEL_TEXT_TO_AUDIO_FALLBACK=hexgrad/Kokoro-82M
HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PROVIDER=replicate
HF_MODEL_TEXT_TO_AUDIO_FALLBACK_PARAMETERS={"voice":"ff_siwis","lang_code":"e","speed":1}
```

### Variables para Imágenes (Text-to-Image)

```
HF_MODEL_TEXT_TO_IMAGE=stabilityai/stable-diffusion-xl-base-1.0
HF_MODEL_TEXT_TO_IMAGE_PROVIDER=hf-inference
```

## Pasos para Desplegar

1. **Crear proyecto en Vercel**
   - Ve a [vercel.com](https://vercel.com)
   - Click en "Add New Project"
   - Importa tu repositorio de GitHub

2. **Configurar variables de entorno**
   - En el dashboard del proyecto, ve a Settings > Environment Variables
   - Agrega **HF_API_KEY** con tu token de Hugging Face
   - (Opcional) Agrega las demás variables si quieres personalizar los modelos

3. **Deploy**
   - Vercel desplegará automáticamente desde la rama `main`
   - Cada push a `main` creará un nuevo deployment

## Verificación de Variables

Después del despliegue, verifica que las variables estén configuradas:

```bash
curl https://tu-app.vercel.app/api/health?authCheck=1
```

Deberías ver:
```json
{
  "status": "ok",
  "hfApiKeyConfigured": true,
  "hfApiKeyLooksValid": true,
  "hfAuthValid": true,
  "hfUser": "tu_nombre_usuario"
}
```

## Limitaciones en Vercel

- **Almacenamiento temporal**: SQLite y archivos generados en `/tmp` se pierden entre deployments
- **Media como Data URLs**: Las imágenes/audio generados se devuelven como data URLs en lugar de archivos
- **Timeout de 10s**: Las funciones serverless de Vercel tienen un timeout de 10 segundos en el plan gratuito

## Problemas Comunes

### Error: "HF_API_KEY no configurada"
- Ve a Settings > Environment Variables en Vercel
- Asegúrate de que `HF_API_KEY` esté configurada
- Re-despliega el proyecto después de agregar la variable

### Error: "Invalid username or password"
- Tu token de HF_API_KEY es inválido
- Genera un nuevo token en [huggingface.co/settings/tokens](https://huggingface.co/settings/tokens)
- Debe ser un token con permisos de "read" como mínimo

### Los archivos estáticos (CSS, JS) no cargan
- Verifica que el `vercel.json` esté en la raíz del proyecto
- Los archivos de `public/` deben estar incluidos en el repositorio
- Vercel debería servir automáticamente los archivos estáticos

### Error 404 en favicon.ico
- Es normal, el proyecto no tiene favicon
- No afecta la funcionalidad de la aplicación
