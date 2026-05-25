import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { CharAlignment } from "./sentence-timings";

const InputSchema = z.object({
  text: z.string().min(1).max(20000),
  voiceId: z.string().min(1).max(100),
  modelId: z.string().min(1).max(100).default("eleven_v3"),
  stability: z.number().min(0).max(1).default(0.7),
  similarityBoost: z.number().min(0).max(1).default(0.85),
  style: z.number().min(0).max(1).default(0.15),
});

export type SynthesizeNarrationResult =
  | {
      ok: true;
      audioBase64: string;
      mimeType: "audio/mpeg";
      byteLength: number;
      alignment?: CharAlignment;
    }
  | { ok: false; error: string };

export const synthesizeNarration = createServerFn({ method: "POST" })
  .inputValidator((input) => InputSchema.parse(input))
  .handler(async ({ data }): Promise<SynthesizeNarrationResult> => {
    const apiKey = process.env.ELEVENLABS_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "ELEVENLABS_API_KEY is not configured" };
    }

    try {
      // /with-timestamps returns JSON with audio_base64 + (normalized_)alignment
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(data.voiceId)}/with-timestamps?output_format=mp3_44100_128`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60_000);
      const res = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: data.text,
          model_id: data.modelId,
          voice_settings: {
            stability: data.stability,
            similarity_boost: data.similarityBoost,
            style: data.style,
            use_speaker_boost: true,
          },
        }),
      });

      clearTimeout(timeoutId);
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        return {
          ok: false,
          error: `ElevenLabs ${res.status}: ${errText.slice(0, 300) || res.statusText}`,
        };
      }

      const body: {
        audio_base64?: string;
        alignment?: {
          characters?: string[];
          character_start_times_seconds?: number[];
          character_end_times_seconds?: number[];
        };
        normalized_alignment?: {
          characters?: string[];
          character_start_times_seconds?: number[];
          character_end_times_seconds?: number[];
        };
      } = await res.json();

      const audioBase64 = body.audio_base64 ?? "";
      if (!audioBase64) {
        return { ok: false, error: "ElevenLabs returned no audio." };
      }

      // Prefer raw alignment (matches input chars 1:1); fall back to normalized.
      const a = body.alignment ?? body.normalized_alignment;
      let alignment: CharAlignment | undefined;
      if (
        a?.characters?.length &&
        a.character_start_times_seconds?.length === a.characters.length &&
        a.character_end_times_seconds?.length === a.characters.length
      ) {
        alignment = {
          chars: a.characters,
          startMs: a.character_start_times_seconds.map((s) => s * 1000),
          endMs: a.character_end_times_seconds.map((s) => s * 1000),
        };
      }

      const byteLength = Math.floor((audioBase64.length * 3) / 4);
      return {
        ok: true,
        audioBase64,
        mimeType: "audio/mpeg",
        byteLength,
        alignment,
      };
    } catch (e) {
      const msg = (e as Error)?.message ?? "TTS request failed";
      return { ok: false, error: msg.includes("aborted") ? "TTS request timed out (60s)" : msg };
    }
  });
