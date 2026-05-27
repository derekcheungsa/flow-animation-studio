import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const InputSchema = z.object({
  prompt: z.string().min(2).max(500),
  duration: z.number().int().min(5).max(60).default(30),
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
// Body: multipart/form-data with prompt, duration, output_format fields.
// Response: assumed binary audio bytes (content-type audio/mpeg). If Noiz
// instead returns a JSON envelope we'll detect and parse it; otherwise we
// pass the raw bytes back as base64.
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

      const controller = new AbortController();
      // Music generation can take a while — 2 minutes upper bound.
      const timeoutId = setTimeout(() => controller.abort(), 120_000);
      const res = await fetch("https://noiz.ai/v1/text-to-sound", {
        method: "POST",
        signal: controller.signal,
        headers: { Authorization: apiKey },
        body: form,
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          error: `Noiz ${res.status}: ${text.slice(0, 300) || res.statusText}`,
        };
      }

      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) {
        return { ok: false, error: "Noiz returned no audio bytes" };
      }

      // If Noiz wraps the audio in JSON we'll find a base64 field; otherwise
      // it's raw audio bytes.
      if (contentType.includes("application/json")) {
        try {
          const body = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
          const base64 =
            (typeof body.audio_base64 === "string" && body.audio_base64) ||
            (typeof body.audio === "string" && body.audio) ||
            (typeof body.data === "string" && body.data) ||
            null;
          if (base64) {
            return {
              ok: true,
              audioBase64: base64,
              mimeType: "audio/mpeg",
              byteLength: Math.floor((base64.length * 3) / 4),
            };
          }
          return { ok: false, error: "Noiz JSON response had no audio field" };
        } catch (e) {
          return {
            ok: false,
            error: `Couldn't parse Noiz JSON: ${(e as Error).message}`,
          };
        }
      }

      // Default: binary audio body
      const mimeType = contentType.startsWith("audio/") ? contentType : "audio/mpeg";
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
