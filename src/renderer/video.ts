// Encodes a sequence of pictures as a video file with the encoder built into the app's browser engine (WebCodecs), writing the file
// piece by piece as it goes. H.264 in an MP4 file is used when this computer can encode it (nearly every editor and phone plays that);
// otherwise VP9 in a WebM file, which the browser engine can always encode.
import * as Mp4 from 'mp4-muxer';
import * as Webm from 'webm-muxer';

export interface VideoFormat { container: 'mp4' | 'webm'; codec: string; label: string; config: VideoEncoderConfig }
export interface VideoSink { write(position: number, data: Uint8Array): Promise<unknown>; }
export interface VideoJob {
  width: number; height: number; fps: number; count: number;
  /** RGBA bytes of frame `i`, width × height. */
  frame(i: number): Promise<Uint8ClampedArray>;
  onProgress?(done: number, total: number): void;
  cancelled?(): boolean;
}

const bitrate = (w: number, h: number, fps: number) => Math.round(Math.max(2_000_000, w * h * fps * 0.25)); // 12 Mbit/s for Full HD at 24 fps, 50 for 4K

/** The best format this computer can encode at the given size, or null when it can encode neither. */
export async function pickFormat(width: number, height: number, fps: number, prefer: 'auto' | 'webm' = 'auto'): Promise<VideoFormat | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const base = { width, height, framerate: fps, bitrate: bitrate(width, height, fps) };
  const h264 = ['avc1.640034', 'avc1.640033', 'avc1.64002A', 'avc1.4D402A', 'avc1.42E02A'].map((codec) => ({ container: 'mp4' as const, codec, label: 'H.264 in an MP4 file', config: { ...base, codec, avc: { format: 'avc' as const } } }));
  const vp9 = ['vp09.00.51.08', 'vp09.00.41.08', 'vp09.00.40.08'].map((codec) => ({ container: 'webm' as const, codec, label: 'VP9 in a WebM file', config: { ...base, codec } }));
  for (const f of prefer === 'webm' ? vp9 : [...h264, ...vp9]) { try { const s = await VideoEncoder.isConfigSupported(f.config); if (s.supported) return f; } catch { /* not this one */ } }
  return null;
}

/** Encodes the job into `sink`. Resolves with the number of frames written; throws on an encoder error; stops early (returning fewer frames) when cancelled. */
export async function encodeVideo(job: VideoJob, format: VideoFormat, sink: VideoSink): Promise<{ frames: number; duration: number }> {
  const { width, height, fps, count } = job; let pending: Promise<unknown> = Promise.resolve(); let failure: Error | null = null;
  const onData = (data: Uint8Array, position: number) => { const copy = data.slice(); pending = pending.then(() => sink.write(position, copy)).catch((e) => { failure ??= e instanceof Error ? e : new Error(String(e)); }); };
  const muxer = format.container === 'mp4'
    ? new Mp4.Muxer({ target: new Mp4.StreamTarget({ onData, chunked: true, chunkSize: 4 * 1024 * 1024 }), video: { codec: 'avc', width, height, frameRate: fps }, fastStart: false, firstTimestampBehavior: 'offset' })
    : new Webm.Muxer({ target: new Webm.StreamTarget({ onData, chunked: true, chunkSize: 4 * 1024 * 1024 }), video: { codec: 'V_VP9', width, height, frameRate: fps }, firstTimestampBehavior: 'offset' });
  const encoder = new VideoEncoder({ output: (chunk, meta) => { try { (muxer as any).addVideoChunk(chunk, meta); } catch (e: any) { failure ??= e; } }, error: (e) => { failure ??= e; } });
  encoder.configure(format.config); const step = 1_000_000 / fps; let done = 0;
  try {
    for (let i = 0; i < count; i++) {
      if (failure) throw failure; if (job.cancelled?.()) break;
      const rgba = await job.frame(i); if (job.cancelled?.()) break;
      const vf = new VideoFrame(rgba, { format: 'RGBA', codedWidth: width, codedHeight: height, timestamp: Math.round(i * step), duration: Math.round(step) });
      encoder.encode(vf, { keyFrame: i % Math.max(1, Math.round(fps * 2)) === 0 }); vf.close(); done++;
      while (encoder.encodeQueueSize > 3) await new Promise<void>((r) => { const t = setTimeout(r, 50); encoder.addEventListener('dequeue', () => { clearTimeout(t); r(); }, { once: true }); });
      job.onProgress?.(done, count);
    }
    await encoder.flush(); if (failure) throw failure; muxer.finalize(); await pending; if (failure) throw failure;
    return { frames: done, duration: done / fps };
  } finally { try { if (encoder.state !== 'closed') encoder.close(); } catch { /* already closed */ } }
}
