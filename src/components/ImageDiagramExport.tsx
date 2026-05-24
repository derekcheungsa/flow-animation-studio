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

async function canWebCodecsH264(w: number, h: number, fps: number): Promise<boolean> {
  if (typeof VideoEncoder === "undefined") return false;
  try {
    const res = await VideoEncoder.isConfigSupported({
      codec: "avc1.42E01F",
      width: w,
      height: h,
      framerate: fps,
      bitrate: 6_000_000,
    });
    return !!res.supported;
  } catch {
    return false;
  }
}

async function canAACEncode(sampleRate: number, channels: number): Promise<boolean> {
  if (typeof AudioEncoder === "undefined") return false;
  try {
    const res = await AudioEncoder.isConfigSupported({
      codec: "mp4a.40.2",
      sampleRate,
      numberOfChannels: channels,
      bitrate: 128_000,
    });
    return !!res.supported;
  } catch {
    return false;
  }
}

const FFMPEG_CORE_BASE_URL = "https://unpkg.com/@ffmpeg/core@0.12.9/dist/esm";
let ffmpegPromise: Promise<{
  writeFile: (path: string, data: Uint8Array | string) => Promise<unknown>;
  readFile: (path: string, encoding?: string) => Promise<Uint8Array | string>;
  exec: (args: string[], timeout?: number) => Promise<number>;
  deleteFile: (path: string) => Promise<unknown>;
}> | null = null;

async function getFfmpeg() {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const [{ FFmpeg }, { toBlobURL }] = await Promise.all([
        import("@ffmpeg/ffmpeg"),
        import("@ffmpeg/util"),
      ]);
      const ffmpeg = new FFmpeg();
      await ffmpeg.load({
        coreURL: await toBlobURL(`${FFMPEG_CORE_BASE_URL}/ffmpeg-core.js`, "text/javascript"),
        wasmURL: await toBlobURL(`${FFMPEG_CORE_BASE_URL}/ffmpeg-core.wasm`, "application/wasm"),
        workerURL: await toBlobURL(`${FFMPEG_CORE_BASE_URL}/ffmpeg-core.worker.js`, "text/javascript"),
      });
      return ffmpeg;
    })();
  }
  return ffmpegPromise;
}

async function muxWebmWithAudio(videoBlob: Blob, audioBlob: Blob) {
  const [{ fetchFile }, ffmpeg] = await Promise.all([
    import("@ffmpeg/util"),
    getFfmpeg(),
  ]);

  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const videoIn = `input-${runId}.webm`;
  const audioIn = `audio-${runId}.${audioBlob.type.includes("wav") ? "wav" : "mp3"}`;
  const output = `output-${runId}.webm`;

  await ffmpeg.writeFile(videoIn, await fetchFile(videoBlob));
  await ffmpeg.writeFile(audioIn, await fetchFile(audioBlob));

  try {
    const code = await ffmpeg.exec([
      "-i", videoIn,
      "-i", audioIn,
      "-map", "0:v:0",
      "-map", "1:a:0",
      "-c:v", "copy",
      "-c:a", "libopus",
      "-b:a", "128k",
      "-shortest",
      output,
    ], 120_000);

    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`);

    const data = await ffmpeg.readFile(output);
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
    return new Blob([bytes], { type: "video/webm" });
  } finally {
    await Promise.allSettled([
      ffmpeg.deleteFile(videoIn),
      ffmpeg.deleteFile(audioIn),
      ffmpeg.deleteFile(output),
    ]);
  }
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

      const useWebCodecs = await canWebCodecsH264(outW, outH, fps);
      console.log("[export] path:", useWebCodecs ? "WebCodecs MP4" : "WebM fallback", "audioBlob:", !!audioBlob, "audioDuration:", audioDuration, "visualDuration:", visualDuration, "totalSeconds:", totalSeconds);
      toast.message(`Exporting via ${useWebCodecs ? "MP4 (WebCodecs)" : "WebM fallback"}${audioBlob ? " + audio" : ""}`);



      const renderFrame = async (f: number) => {
        const seconds = Math.min(visualDuration, f / fps);
        await handle.renderFrameToCanvas(ctx, { width: outW, height: outH, seconds, backgroundFill: "#fafafa" });
      };

      let blob: Blob;
      let ext: "mp4" | "webm";

      if (useWebCodecs) {
        // Decode audio (if any) up-front so we can configure the muxer.
        let audioBuffer: AudioBuffer | null = null;
        let includeAudio = false;
        if (audioBlob) {
          try {
            const ac = new AudioContext();
            const ab = await audioBlob.arrayBuffer();
            audioBuffer = await ac.decodeAudioData(ab.slice(0));
            await ac.close();
            includeAudio = await canAACEncode(audioBuffer.sampleRate, Math.min(2, audioBuffer.numberOfChannels));
            if (!includeAudio) toast.message("AAC encoding unsupported here — exporting video only");
          } catch (e) {
            console.error("Audio decode failed:", e);
            toast.message("Couldn't decode narration audio — exporting video only");
          }
        }

        const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
        const audioChannels = audioBuffer ? Math.min(2, audioBuffer.numberOfChannels) : 0;
        const audioSampleRate = audioBuffer?.sampleRate ?? 0;
        const target = new ArrayBufferTarget();
        const muxer = new Muxer({
          target,
          video: { codec: "avc", width: outW, height: outH, frameRate: fps },
          ...(includeAudio && audioBuffer
            ? { audio: { codec: "aac", numberOfChannels: audioChannels, sampleRate: audioSampleRate } }
            : {}),
          fastStart: "in-memory",
        });

        const videoEncoder = new VideoEncoder({
          output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
          error: (e) => { throw e; },
        });
        videoEncoder.configure({
          codec: "avc1.42E01F",
          width: outW,
          height: outH,
          framerate: fps,
          bitrate: 6_000_000,
        });

        // Audio encoder (optional)
        let audioEncoder: AudioEncoder | null = null;
        if (includeAudio && audioBuffer) {
          audioEncoder = new AudioEncoder({
            output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
            error: (e) => { throw e; },
          });
          audioEncoder.configure({
            codec: "mp4a.40.2",
            sampleRate: audioSampleRate,
            numberOfChannels: audioChannels,
            bitrate: 128_000,
          });

          // Slice the buffer into ~20ms chunks of interleaved float32 PCM.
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
            await new Promise<void>((r) => {
              const wait = () => videoEncoder.encodeQueueSize > 10
                ? setTimeout(wait, 5)
                : r();
              wait();
            });
          }
        }
        await videoEncoder.flush();
        videoEncoder.close();
        if (audioEncoder) { await audioEncoder.flush(); audioEncoder.close(); }
        muxer.finalize();
        blob = new Blob([target.buffer], { type: "video/mp4" });
        ext = "mp4";
      } else {
        // Deterministic MediaRecorder fallback: render every frame at a fixed
        // export step so short reveal windows can't be skipped when rasterizing
        // a complex SVG frame takes longer than 1/fps.
        const stream = (canvas as HTMLCanvasElement).captureStream(fps) as MediaStream;
        const videoTrack = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };

        let audioCtx: AudioContext | null = null;
        let audioSource: AudioBufferSourceNode | null = null;
        if (audioBlob) {
          try {
            audioCtx = new AudioContext();
            const ab = await audioBlob.arrayBuffer();
            const decoded = await audioCtx.decodeAudioData(ab.slice(0));
            const dest = audioCtx.createMediaStreamDestination();
            audioSource = audioCtx.createBufferSource();
            audioSource.buffer = decoded;
            audioSource.connect(dest);
            dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
          } catch (e) {
            console.error("Audio attach failed:", e);
            toast.message("Couldn't attach narration audio — exporting video only");
          }
        }

        const candidates = [
          "video/webm;codecs=vp9,opus",
          "video/webm;codecs=vp8,opus",
          "video/webm",
        ];
        const mimeType =
          candidates.find(
            (m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)
          ) ?? "video/webm";

        const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });

        recorder.start(100);
        const startTime = performance.now();
        if (audioCtx && audioSource) {
          if (audioCtx.state === "suspended") await audioCtx.resume();
          audioSource.start();
        }

        const frameDelayMs = 1000 / fps;
        for (let f = 0; f < totalFrames; f++) {
          const seconds = Math.min(visualDuration, f / fps);
          await handle.renderFrameToCanvas(ctx, {
            width: outW,
            height: outH,
            seconds,
            backgroundFill: "#fafafa",
          });
          videoTrack.requestFrame?.();
          setProgress((f + 1) / totalFrames);

          // Pace to wall clock: MediaRecorder captures real time, so sleep
          // until the next frame's wall-clock target. If render was slower
          // than the budget we proceed immediately rather than stretching
          // the recording.
          const nextTarget = startTime + (f + 1) * frameDelayMs;
          const remaining = nextTarget - performance.now();
          if (remaining > 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, remaining));
          }
        }

        await new Promise<void>((resolve) => {
          setTimeout(resolve, 120);
        });

        recorder.stop();
        await stopped;
        try { audioSource?.stop(); } catch {}
        try { await audioCtx?.close(); } catch {}
        setProgress(1);

        blob = new Blob(chunks, { type: mimeType });
        ext = "webm";
      }



      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileName.replace(/[^a-z0-9-_]+/gi, "-")}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`Exported as ${ext.toUpperCase()}`);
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
