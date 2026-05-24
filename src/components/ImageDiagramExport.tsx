import { useState, type RefObject } from "react";
import { toast } from "sonner";
import type { AnimatedImageCanvasHandle } from "./AnimatedImageCanvas";

interface Props {
  canvasRef: RefObject<AnimatedImageCanvasHandle | null>;
  fileName: string;
  disabled?: boolean;
  audioBlob?: Blob | null;
  audioDuration?: number | null;
}

type AspectKey = "16:9" | "9:16" | "1:1" | "source";
const DIMENSIONS: Record<Exclude<AspectKey, "source">, { w: number; h: number }> = {
  "16:9": { w: 1920, h: 1080 },
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
};

function evenize(n: number): number {
  return n % 2 === 0 ? n : n - 1;
}

interface VideoCodecChoice {
  container: "mp4" | "webm";
  ext: "mp4" | "webm";
  mime: string;
  videoCodecString: string;
  // String form the muxer expects ("avc" for mp4-muxer; "V_VP9" / "V_VP8" for webm-muxer)
  videoMuxerCodec: string;
}

interface AudioCodecChoice {
  audioCodecString: string;
  audioMuxerCodec: string; // "aac" for mp4-muxer, "A_OPUS" for webm-muxer
}

async function pickVideoCodec(w: number, h: number, fps: number): Promise<VideoCodecChoice | null> {
  if (typeof VideoEncoder === "undefined") return null;
  const candidates: VideoCodecChoice[] = [
    { container: "mp4",  ext: "mp4",  mime: "video/mp4",  videoCodecString: "avc1.42E01F", videoMuxerCodec: "avc" },
    { container: "webm", ext: "webm", mime: "video/webm", videoCodecString: "vp09.00.10.08", videoMuxerCodec: "V_VP9" },
    { container: "webm", ext: "webm", mime: "video/webm", videoCodecString: "vp8",           videoMuxerCodec: "V_VP8" },
  ];
  for (const c of candidates) {
    try {
      const res = await VideoEncoder.isConfigSupported({
        codec: c.videoCodecString,
        width: w,
        height: h,
        framerate: fps,
        bitrate: 6_000_000,
      });
      if (res.supported) return c;
    } catch { /* try next */ }
  }
  return null;
}

async function pickAudioCodec(container: "mp4" | "webm", sampleRate: number, channels: number): Promise<AudioCodecChoice | null> {
  if (typeof AudioEncoder === "undefined") return null;
  const candidates: AudioCodecChoice[] = container === "mp4"
    ? [{ audioCodecString: "mp4a.40.2", audioMuxerCodec: "aac" }]
    : [{ audioCodecString: "opus",       audioMuxerCodec: "A_OPUS" }];
  for (const c of candidates) {
    try {
      const res = await AudioEncoder.isConfigSupported({
        codec: c.audioCodecString,
        sampleRate,
        numberOfChannels: channels,
        bitrate: 128_000,
      });
      if (res.supported) return c;
    } catch { /* try next */ }
  }
  return null;
}

export function ImageDiagramExport({ canvasRef, fileName, disabled, audioBlob, audioDuration }: Props) {
  const [exporting, setExporting] = useState(false);
  const [aspect, setAspect] = useState<AspectKey>("16:9");
  const [progress, setProgress] = useState<number | null>(null);

  async function exportVideo() {
    const handle = canvasRef.current;
    const svg = handle?.getSvg();
    if (!handle || !svg) { toast.error("Canvas not ready"); return; }

    setExporting(true);
    try {
      handle.pause();

      const vb = svg.viewBox.baseVal;
      let outW: number, outH: number;
      if (aspect === "source") {
        const scale = vb.width > 1920 ? 1920 / vb.width : 1;
        outW = Math.round(vb.width * scale);
        outH = Math.round(vb.height * scale);
      } else {
        ({ w: outW, h: outH } = DIMENSIONS[aspect]);
      }
      outW = evenize(outW);
      outH = evenize(outH);

      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d", { alpha: false })!;

      const fps = 24;
      const visualDuration = handle.getDuration();
      const holdMs = audioBlob ? 0 : 1200;
      const visualSecondsWithHold = visualDuration + holdMs / 1000;
      // Never let narration shorten the visual export, or later reveal segments get cut off.
      const totalSeconds = Math.max(visualSecondsWithHold, audioBlob && audioDuration ? audioDuration : 0);
      const totalFrames = Math.max(1, Math.ceil(totalSeconds * fps));

      const videoChoice = await pickVideoCodec(outW, outH, fps);
      if (!videoChoice) {
        toast.error("This browser doesn't support WebCodecs video encoding — try Chrome, Edge, or Safari 17+");
        return;
      }

      // Decode narration audio (if any) up-front so we can configure the muxer.
      let audioBuffer: AudioBuffer | null = null;
      let audioChoice: AudioCodecChoice | null = null;
      if (audioBlob) {
        try {
          const ac = new AudioContext();
          const ab = await audioBlob.arrayBuffer();
          audioBuffer = await ac.decodeAudioData(ab.slice(0));
          await ac.close();
          audioChoice = await pickAudioCodec(videoChoice.container, audioBuffer.sampleRate, Math.min(2, audioBuffer.numberOfChannels));
          if (!audioChoice) toast.message("Audio encoding unsupported here — exporting video only");
        } catch (e) {
          console.error("Audio decode failed:", e);
          toast.message("Couldn't decode narration audio — exporting video only");
        }
      }

      console.log("[export] video:", videoChoice.videoCodecString, "container:", videoChoice.container, "audio:", audioChoice?.audioCodecString ?? "none", "audioBlob:", !!audioBlob, "audioDuration:", audioDuration, "visualDuration:", visualDuration, "totalSeconds:", totalSeconds);
      toast.message(`Exporting ${videoChoice.ext.toUpperCase()} (${videoChoice.videoCodecString.split(".")[0]})${audioChoice ? " + audio" : ""}`);

      const renderFrame = async (f: number) => {
        const seconds = Math.min(visualDuration, f / fps);
        await handle.renderFrameToCanvas(ctx, { width: outW, height: outH, seconds, backgroundFill: "#fafafa" });
      };

      // Build the right muxer for the chosen container.
      const audioChannels = audioBuffer && audioChoice ? Math.min(2, audioBuffer.numberOfChannels) : 0;
      const audioSampleRate = audioBuffer?.sampleRate ?? 0;

      interface MuxerLike {
        addVideoChunk: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
        addAudioChunk: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => void;
        finalize: () => void;
      }
      let muxer: MuxerLike;
      let getBuffer: () => ArrayBuffer;

      if (videoChoice.container === "mp4") {
        const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
        const target = new ArrayBufferTarget();
        const m = new Muxer({
          target,
          video: { codec: videoChoice.videoMuxerCodec as "avc", width: outW, height: outH, frameRate: fps },
          ...(audioChoice && audioBuffer
            ? { audio: { codec: audioChoice.audioMuxerCodec as "aac", numberOfChannels: audioChannels, sampleRate: audioSampleRate } }
            : {}),
          fastStart: "in-memory",
        });
        muxer = m as unknown as MuxerLike;
        getBuffer = () => target.buffer;
      } else {
        const { Muxer, ArrayBufferTarget } = await import("webm-muxer");
        const target = new ArrayBufferTarget();
        const m = new Muxer({
          target,
          video: { codec: videoChoice.videoMuxerCodec as "V_VP9" | "V_VP8", width: outW, height: outH, frameRate: fps },
          ...(audioChoice && audioBuffer
            ? { audio: { codec: "A_OPUS", numberOfChannels: audioChannels, sampleRate: audioSampleRate } }
            : {}),
        });
        muxer = m as unknown as MuxerLike;
        getBuffer = () => target.buffer;
      }

      const videoEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => { throw e; },
      });
      videoEncoder.configure({
        codec: videoChoice.videoCodecString,
        width: outW,
        height: outH,
        framerate: fps,
        bitrate: 6_000_000,
      });

      let audioEncoder: AudioEncoder | null = null;
      if (audioChoice && audioBuffer) {
        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
          error: (e) => { throw e; },
        });
        audioEncoder.configure({
          codec: audioChoice.audioCodecString,
          sampleRate: audioSampleRate,
          numberOfChannels: audioChannels,
          bitrate: 128_000,
        });

        // Slice into ~20 ms interleaved float32 PCM frames.
        const frameSize = Math.round(audioSampleRate * 0.02);
        const totalSamples = audioBuffer.length;
        const ch0 = audioBuffer.getChannelData(0);
        const ch1 = audioChannels > 1
          ? (audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0)
          : null;

        for (let offset = 0; offset < totalSamples; offset += frameSize) {
          const count = Math.min(frameSize, totalSamples - offset);
          const interleaved = new Float32Array(count * audioChannels);
          if (audioChannels === 1) {
            interleaved.set(ch0.subarray(offset, offset + count));
          } else {
            for (let i = 0; i < count; i++) {
              interleaved[i * 2] = ch0[offset + i];
              interleaved[i * 2 + 1] = ch1![offset + i];
            }
          }
          const timestamp = Math.round((offset / audioSampleRate) * 1_000_000);
          const ad = new AudioData({
            format: "f32",
            sampleRate: audioSampleRate,
            numberOfFrames: count,
            numberOfChannels: audioChannels,
            timestamp,
            data: interleaved,
          });
          audioEncoder.encode(ad);
          ad.close();
        }
      }

      const usPerFrame = 1_000_000 / fps;
      for (let f = 0; f < totalFrames; f++) {
        await renderFrame(f);
        const frame = new VideoFrame(canvas, {
          timestamp: Math.round(f * usPerFrame),
          duration: Math.round(usPerFrame),
        });
        videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
        frame.close();
        setProgress((f + 1) / totalFrames);
        if (videoEncoder.encodeQueueSize > 30) {
          // MessageChannel-based yield — not throttled when the tab is in the
          // background (setTimeout is clamped to ~1s in hidden tabs).
          await new Promise<void>((r) => {
            const drain = () => {
              if (videoEncoder.encodeQueueSize <= 10) return r();
              const ch = new MessageChannel();
              ch.port1.onmessage = () => { ch.port1.close(); drain(); };
              ch.port2.postMessage(0);
            };
            drain();
          });
        }
      }
      await videoEncoder.flush();
      videoEncoder.close();
      if (audioEncoder) { await audioEncoder.flush(); audioEncoder.close(); }
      muxer.finalize();

      const blob = new Blob([getBuffer()], { type: videoChoice.mime });
      const ext = videoChoice.ext;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileName.replace(/[^a-z0-9-_]+/gi, "-")}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`Exported as ${ext.toUpperCase()}${audioChoice ? " with audio" : ""}`);
    } catch (e) {
      console.error("Export failed:", e);
      toast.error(`Export failed: ${(e as Error)?.message ?? "unknown"}`);
    } finally {
      setProgress(null);
      setExporting(false);
      canvasRef.current?.play();
    }
  }

  function exportAudio() {
    if (!audioBlob) { toast.error("No narration audio yet — run Align first"); return; }
    const url = URL.createObjectURL(audioBlob);
    const a = document.createElement("a");
    const ext = (audioBlob.type.includes("wav") ? "wav" : "mp3");
    a.href = url;
    a.download = `${fileName.replace(/[^a-z0-9-_]+/gi, "-")}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported audio as ${ext.toUpperCase()}`);
  }

  return (
    <div className="flex items-center gap-1">
      <select
        value={aspect}
        onChange={(e) => setAspect(e.target.value as AspectKey)}
        className="text-xs border border-border rounded-md px-2 py-1.5 bg-background"
      >
        <option value="16:9">16:9</option>
        <option value="9:16">9:16</option>
        <option value="1:1">1:1</option>
        <option value="source">Source</option>
      </select>
      <button
        onClick={exportVideo}
        disabled={disabled || exporting}
        className="bg-primary text-primary-foreground text-sm px-3 py-1.5 rounded-md disabled:opacity-50"
      >
        {exporting ? `Exporting${progress !== null ? ` ${Math.round(progress * 100)}%` : "…"}` : "Export video"}
      </button>
      <button
        onClick={exportAudio}
        disabled={disabled || exporting || !audioBlob}
        className="bg-secondary text-secondary-foreground text-sm px-3 py-1.5 rounded-md disabled:opacity-50"
        title={audioBlob ? "Download narration audio" : "Run Align to generate audio first"}
      >
        Export audio
      </button>
    </div>
  );
}
