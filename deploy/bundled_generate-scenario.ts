// supabase/functions/_shared/common.ts
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// supabase/functions/_shared/core.ts
var HttpError = class extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var isUuid = (v) => typeof v === "string" && UUID_RE.test(v);
function checkOwnership(story, userId) {
  if (!story || !userId || story.user_id !== userId) {
    throw new HttpError(404, "story_not_found", "Hist\xF3ria n\xE3o encontrada.");
  }
}

// supabase/functions/_shared/common.ts
var corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}
function errorResponse(err) {
  if (err instanceof HttpError) return json({ error: { code: err.code, message: err.message } }, err.status);
  console.error("[edge-function] erro inesperado:", err);
  return json({ error: { code: "internal", message: "Algo deu errado do nosso lado. Tente novamente." } }, 500);
}
async function authenticate(req) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) throw new HttpError(401, "unauthenticated", "Sua sess\xE3o expirou. Entre novamente.");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data, error } = await userClient.auth.getUser(authHeader.slice("Bearer ".length));
  if (error || !data.user) throw new HttpError(401, "unauthenticated", "Sua sess\xE3o expirou. Entre novamente.");
  const admin = createClient(url, service, { auth: { persistSession: false } });
  return { userId: data.user.id, userClient, admin };
}
async function assertStoryOwner(ctx, storyId) {
  if (!isUuid(storyId)) throw new HttpError(400, "bad_request", "Hist\xF3ria inv\xE1lida.");
  const { data, error } = await ctx.userClient.from("stories").select("*").eq("id", storyId).maybeSingle();
  if (error) throw error;
  checkOwnership(data, ctx.userId);
  return data;
}

// supabase/functions/generate-scenario/index.ts
var DEFAULT_SD_URL = "https://comes-intervals-enquiries-springer.trycloudflare.com";
var DEFAULT_NEGATIVE_PROMPT = "censored, mosaic censoring, bar censor, worst quality, low quality, bad anatomy, bad hands";
function normalizeUrl(url) {
  if (!url) return "";
  return url.trim().replace(/\/+$/, "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const ctx = await authenticate(req);
    const body = await req.json().catch(() => ({}));
    await assertStoryOwner(ctx, body.story_id);

    const prompt = String(body.prompt || "").trim();
    if (!prompt) {
      throw new HttpError(400, "empty_prompt", "Forne\xE7a um prompt para gerar a imagem.");
    }

    const rawUrl = body.sd_url || Deno.env.get("SD_API_URL") || Deno.env.get("NEXT_PUBLIC_SD_API_URL") || DEFAULT_SD_URL;
    const baseUrl = normalizeUrl(rawUrl) || DEFAULT_SD_URL;
    const endpoint = `${baseUrl}/sdapi/v1/txt2img`;

    const extraNeg = body.negative_prompt ? String(body.negative_prompt).trim() : "";
    const finalNegative = extraNeg ? `${DEFAULT_NEGATIVE_PROMPT}, ${extraNeg}` : DEFAULT_NEGATIVE_PROMPT;

    const payload = {
      prompt,
      negative_prompt: finalNegative,
      steps: Number(body.steps) || 25,
      cfg_scale: Number(body.cfg_scale) || 7,
      width: Number(body.width) || 832,
      height: Number(body.height) || 1216,
    };

    let res;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(9e4),
      });
    } catch (e) {
      console.error("[generate-scenario] erro de conex\xE3o com SD:", e);
      throw new HttpError(503, "sd_unavailable", "N\xE3o foi poss\xEDvel conectar ao Stable Diffusion. Verifique o Cloudflare Tunnel.");
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new HttpError(503, "sd_error", `Erro retornado pelo Stable Diffusion (${res.status}): ${errText.slice(0, 300)}`);
    }

    const data = await res.json();
    const b64 = Array.isArray(data.images) ? data.images[0] : null;
    if (!b64) {
      throw new HttpError(502, "sd_empty", "O Stable Diffusion n\xE3o retornou nenhuma imagem.");
    }

    const fullImageUrl = `data:image/png;base64,${b64}`;
    return json({
      image: fullImageUrl,
      image_url: fullImageUrl,
    });
  } catch (err) {
    return errorResponse(err);
  }
});
