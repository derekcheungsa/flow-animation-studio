import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const InputSchema = z.object({
  text: z.string().min(1).max(20000),
  voiceId: z.string().min(1).max(100),
  modelId: z.string().min(1).max(100).default("eleven_v3"),
  stability: z.number().min(0).max(1).default(0.7),
  similarityBoost: z.number().min(0).max(1).default(0.85),
  style: z.number().min(0).max(1).default(0.15),
});

export type SynthesizeNarrationResult =
  | { ok: true; audioBase64: string; mimeType: "audio/mpeg"; byteLength: number }
  | { ok: false; error: string };

export const synthesizeNarration = createServerFn({ method: "POST" })
  .inputValidator((input) => InputSchema.parse(input))
  .handler(async ({ data }): Promise<SynthesizeNarrationResult> => {
    const apiKey = process.env.ELEVENLABS_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "ELEVENLABS_API_KEY is not configured" };
    }

    try {
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(data.voiceId)}?output_format=mp3_44100_128`;
      const res = await fetch(url, {
        method: "POST",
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

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        return { ok: false, error: `ElevenLabs ${res.status}: ${errText.slice(0, 300) || res.statusText}` };
      }

      const buf = await res.arrayBuffer();
      const audioBase64 = Buffer.from(buf).toString("base64");
      return { ok: true, audioBase64, mimeType: "audio/mpeg", byteLength: buf.byteLength };
    } catch (e) {
      return { ok: false, error: (e as Error)?.message ?? "TTS request failed" };
    }
  });
