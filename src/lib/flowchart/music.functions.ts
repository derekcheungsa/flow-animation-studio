import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const InputSchema = z.object({
  prompt: z.string().min(2).max(500),
  duration: z.number().int().min(1).max(30).default(10),
});

export type GenerateMusicResult =
  | {
      ok: true;
      audioBase64: string;
      mimeType: string;
      byteLength: number;
    }
  | { ok: false; error: string };

// Generate background music from a text prompt via the Noiz.ai
// text-to-sound API. Requires NOIZ_API_KEY in the server env.
//
// Endpoint: POST https://noiz.ai/v1/text-to-sound
// Auth: "Authorization: <api-key>" (raw key, no Bearer prefix)
// Body: multipart/form-data with prompt, duration (1–30s), output_format (mp3|wav)
// Response: JSON { code, message, data: { file_url, gen_product_id, duration, prompt } }
//   — file_url is a signed URL we then fetch to get the actual audio bytes.
// Rate limit: 5 requests per 60 seconds. Pricing: $0.001/second.
export const generateMusic = createServerFn({ method: "POST" })
  .inputValidator((input) => InputSchema.parse(input))
  .handler(async ({ data }): Promise<GenerateMusicResult> => {
    const apiKey = process.env.NOIZ_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "NOIZ_API_KEY is not configured" };
    }

    try {
      const form = new FormData();
      form.append("prompt", data.prompt);
      form.append("duration", String(data.duration));
      form.append("output_format", "mp3");

      const genController = new AbortController();
      // Generation step is async on Noiz's side; give it 2 minutes upper bound.
      const genTimer = setTimeout(() => genController.abort(), 120_000);
      const genRes = await fetch("https://noiz.ai/v1/text-to-sound", {
        method: "POST",
        signal: genController.signal,
        headers: { Authorization: apiKey },
        body: form,
      });
      clearTimeout(genTimer);

      if (!genRes.ok) {
        const text = await genRes.text().catch(() => "");
        const hint =
          genRes.status === 401 ? "Check NOIZ_API_KEY." :
          genRes.status === 402 ? "Insufficient credits on the Noiz account." :
          genRes.status === 429 ? "Rate limit hit (5 req / 60s) — try again in a minute." :
          "";
        return {
          ok: false,
          error: `Noiz ${genRes.status}: ${hint || text.slice(0, 300) || genRes.statusText}`,
        };
      }

      const rawText = await genRes.text();
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        return {
          ok: false,
          error: `Noiz returned non-JSON: ${rawText.slice(0, 200)}`,
        };
      }
      // Some APIs use code===0 for success, others omit it entirely. Only
      // bail on an explicit non-zero code.
      if (typeof body.code === "number" && body.code !== 0) {
        return {
          ok: false,
          error: `Noiz error (code ${body.code}): ${String(body.message ?? "unknown")}`,
        };
      }

      // Real response shape: { data: { results: [{ file_url, gen_product_id }] } }
      // (the OpenAPI docs example shows a flatter data.file_url — outdated/wrong).
      // Walk both shapes defensively in case the API ever changes again.
      const pickUrl = (v: unknown): string | null => {
        if (typeof v !== "object" || v === null) return null;
        const o = v as Record<string, unknown>;
        for (const k of ["file_url", "url", "audio_url", "signed_url", "download_url"]) {
          const candidate = o[k];
          if (typeof candidate === "string" && candidate.startsWith("http")) return candidate;
        }
        return null;
      };
      const responseData = body.data as Record<string, unknown> | undefined;
      const results = responseData?.results;
      const firstResult = Array.isArray(results) ? results[0] : null;
      const fileUrl = pickUrl(firstResult) ?? pickUrl(responseData) ?? pickUrl(body);
      if (!fileUrl) {
        console.error("[generateMusic] Noiz response had no url:", rawText.slice(0, 600));
        return {
          ok: false,
          error: `Noiz response missing audio URL. Body: ${rawText.slice(0, 300)}`,
        };
      }

      // Download the generated audio from the signed URL.
      const dlController = new AbortController();
      const dlTimer = setTimeout(() => dlController.abort(), 60_000);
      const audioRes = await fetch(fileUrl, { signal: dlController.signal });
      clearTimeout(dlTimer);
      if (!audioRes.ok) {
        return {
          ok: false,
          error: `Couldn't download generated audio (${audioRes.status})`,
        };
      }
      const buf = Buffer.from(await audioRes.arrayBuffer());
      if (buf.length === 0) {
        return { ok: false, error: "Generated audio file was empty" };
      }

      const contentType = (audioRes.headers.get("content-type") ?? "").toLowerCase();
      const mimeType =
        contentType.startsWith("audio/")
          ? contentType
          : fileUrl.toLowerCase().endsWith(".wav")
          ? "audio/wav"
          : "audio/mpeg";

      return {
        ok: true,
        audioBase64: buf.toString("base64"),
        mimeType,
        byteLength: buf.length,
      };
    } catch (e) {
      const msg = (e as Error)?.message ?? "Music generation failed";
      return {
        ok: false,
        error: msg.includes("aborted") ? "Music generation timed out (2 min)" : msg,
      };
    }
  });
