require("dotenv").config();

// Use global fetch available in Node 18+
const fetch = globalThis.fetch;

async function testHuggingFaceConnection() {
  const HF_API_KEY = process.env.HF_API_KEY;
  const HF_API_URL = process.env.HF_API_URL;
  const HF_MODEL = process.env.HF_MODEL;

  console.log("=== Diagnóstico de Conexión con Hugging Face ===\n");

  // 1. Verificar que las variables estén configuradas
  console.log("1. Variables de entorno:");
  console.log("   HF_API_KEY configurada:", Boolean(HF_API_KEY));
  console.log("   HF_API_KEY formato:", HF_API_KEY ? HF_API_KEY.substring(0, 6) + "..." : "N/A");
  console.log("   HF_API_URL:", HF_API_URL);
  console.log("   HF_MODEL:", HF_MODEL);
  console.log();

  if (!HF_API_KEY) {
    console.error("❌ ERROR: HF_API_KEY no está configurada en .env");
    return;
  }

  // 2. Verificar autenticación
  console.log("2. Probando autenticación...");
  try {
    const authResponse = await fetch("https://huggingface.co/api/whoami-v2", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${HF_API_KEY}`,
      },
    });

    if (!authResponse.ok) {
      const errorText = await authResponse.text();
      console.error(`❌ Error de autenticación (${authResponse.status}):`, errorText);
      console.log("\n🔧 Solución: Tu token es inválido o expiró.");
      console.log("   Genera un nuevo token en: https://huggingface.co/settings/tokens");
      return;
    }

    const whoami = await authResponse.json();
    console.log("✅ Autenticación exitosa");
    console.log("   Usuario:", whoami.name);
    console.log("   Email:", whoami.email || "N/A");
    console.log();
  } catch (error) {
    console.error("❌ Error al conectar con Hugging Face:", error.message);
    return;
  }

  // 3. Probar request al modelo
  console.log("3. Probando request al modelo...");
  try {
    const testPayload = {
      model: HF_MODEL,
      messages: [
        { role: "system", content: "Eres un asistente útil." },
        { role: "user", content: "Di 'hola' en una palabra." },
      ],
      max_tokens: 10,
      temperature: 0.7,
    };

    const modelResponse = await fetch(HF_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${HF_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(testPayload),
    });

    const responseText = await modelResponse.text();
    let responseJson;

    try {
      responseJson = JSON.parse(responseText);
    } catch {
      responseJson = { raw: responseText };
    }

    if (!modelResponse.ok) {
      console.error(`❌ Error del modelo (${modelResponse.status}):`, responseText);

      const errorLower = responseText.toLowerCase();

      if (errorLower.includes("credit") || errorLower.includes("depleted")) {
        console.log("\n🔧 Solución: No tienes créditos en Hugging Face");
        console.log("   Opción 1: Agrega créditos en https://huggingface.co/settings/billing");
        console.log("   Opción 2: Usa modelos gratuitos (Serverless API)");
        console.log("   Cambia en .env:");
        console.log("   HF_API_URL=https://api-inference.huggingface.co/models/meta-llama/Llama-3.2-3B-Instruct/v1/chat/completions");
        console.log("   HF_MODEL=meta-llama/Llama-3.2-3B-Instruct");
      } else if (errorLower.includes("unauthorized") || errorLower.includes("401")) {
        console.log("\n🔧 Solución: Problema de autenticación");
        console.log("   Regenera tu token en: https://huggingface.co/settings/tokens");
      } else if (errorLower.includes("not found") || errorLower.includes("404")) {
        console.log("\n🔧 Solución: El modelo no existe o no tienes acceso");
        console.log("   Verifica que el modelo sea correcto:", HF_MODEL);
      }

      return;
    }

    console.log("✅ Request al modelo exitoso");
    console.log("   Respuesta:", JSON.stringify(responseJson, null, 2));
    console.log();
    console.log("🎉 TODO FUNCIONA CORRECTAMENTE");
  } catch (error) {
    console.error("❌ Error al hacer request al modelo:", error.message);
    console.log("\n🔧 Verifica tu conexión a internet y las URLs configuradas");
  }
}

testHuggingFaceConnection();
