import type { AiAudioClip } from '@todo/shared';

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export interface SpeechDictationHandle {
  stop: () => void;
}

/**
 * Starts real-time browser / WebView2 speech-to-text dictation.
 */
export function startSpeechDictation(options: {
  lang: 'zh' | 'en';
  onText: (finalChunk: string, interimChunk: string) => void;
  onError: (msg: string) => void;
  onEnd: () => void;
}): SpeechDictationHandle | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    options.onError(
      options.lang === 'en'
        ? 'Live browser voice dictation is unavailable here — please use the Record button instead.'
        : '当前环境不支持实时浏览器语音听写，请直接点击右侧「录音」按钮走大模型音频/转写接口。',
    );
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = options.lang === 'en' ? 'en-US' : 'zh-CN';
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onresult = (ev) => {
    let finalChunk = '';
    let interimChunk = '';
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
      const res = ev.results[i];
      if (!res || !res[0]) continue;
      if (res.isFinal) {
        finalChunk += res[0].transcript;
      } else {
        interimChunk += res[0].transcript;
      }
    }
    options.onText(finalChunk, interimChunk);
  };

  recognition.onerror = (ev) => {
    const code = ev?.error || 'unknown';
    if (code === 'aborted' || code === 'no-speech') {
      return;
    }
    const mapZh: Record<string, string> = {
      'not-allowed': '麦克风权限被拒绝，请在系统/浏览器中允许麦克风访问',
      'service-not-allowed': '语音识别服务被禁用，请改用「录音」按钮走你的 AI 接口',
      network: '实时语音听写服务暂不可用，请改用「录音」按钮走你的 AI 接口',
      'audio-capture': '未检测到可用的麦克风设备',
    };
    options.onError(
      options.lang === 'en'
        ? `Voice input error (${code}). You can use the Record button with your AI API instead.`
        : mapZh[code] || `实时语音识别失败（${code}），可改用「录音」按钮走你的 AI 接口`,
    );
  };

  recognition.onend = () => {
    options.onEnd();
  };

  try {
    recognition.start();
  } catch (err) {
    options.onError(err instanceof Error ? err.message : '启动语音输入失败');
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    },
  };
}

function encodeMonoPcmWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function downsampleToMono(audioBuffer: AudioBuffer, targetRate = 16000): { samples: Float32Array; sampleRate: number } {
  const channels = audioBuffer.numberOfChannels;
  const length = audioBuffer.length;
  const mono = new Float32Array(length);
  for (let ch = 0; ch < channels; ch += 1) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      mono[i] = (mono[i] ?? 0) + (data[i] ?? 0) / channels;
    }
  }

  const srcRate = audioBuffer.sampleRate;
  if (srcRate <= targetRate) {
    return { samples: mono, sampleRate: srcRate };
  }
  const ratio = srcRate / targetRate;
  const newLength = Math.max(1, Math.round(length / ratio));
  const resampled = new Float32Array(newLength);
  for (let i = 0; i < newLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += mono[j] ?? 0;
      count += 1;
    }
    resampled[i] = count > 0 ? sum / count : (mono[start] ?? 0);
  }
  return { samples: resampled, sampleRate: targetRate };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Converts a recorded Blob or uploaded audio File into a standard 16kHz mono WAV AiAudioClip
 * (maximum compatibility with OpenAI input_audio, Gemini, Qwen-Omni, and Whisper transcriptions).
 */
export async function blobToWavAudioClip(blob: Blob, fallbackDurationSec = 1): Promise<AiAudioClip> {
  const arrayBuf = await blob.arrayBuffer();

  // If already MP3 uploaded by user, keep mp3 directly if AudioContext fails; prefer WAV transcoding
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (AudioCtx) {
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const { samples, sampleRate } = downsampleToMono(decoded, 16000);
      const wavBuf = encodeMonoPcmWav(samples, sampleRate);
      const base64 = arrayBufferToBase64(wavBuf);
      return {
        dataUrl: `data:audio/wav;base64,${base64}`,
        base64,
        format: 'wav',
        mimeType: 'audio/wav',
        durationSec: Math.max(1, Math.round(decoded.duration || fallbackDurationSec)),
      };
    } catch {
      // Fall back to raw bytes below
    } finally {
      void ctx.close().catch(() => {});
    }
  }

  const isMp3 = blob.type.includes('mpeg') || blob.type.includes('mp3');
  const format: 'wav' | 'mp3' = isMp3 ? 'mp3' : 'wav';
  const mimeType = isMp3 ? 'audio/mpeg' : blob.type || 'audio/wav';
  const base64 = arrayBufferToBase64(arrayBuf);
  return {
    dataUrl: `data:${mimeType};base64,${base64}`,
    base64,
    format,
    mimeType,
    durationSec: Math.max(1, Math.round(fallbackDurationSec)),
  };
}

export interface AudioRecorderSession {
  stop: () => Promise<AiAudioClip>;
  cancel: () => void;
}

export async function startAudioRecording(): Promise<AudioRecorderSession> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前环境不支持麦克风录音，请检查是否通过 HTTPS 或 Windows 桌面端运行');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const preferredTypes = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  const chosenType =
    typeof MediaRecorder !== 'undefined'
      ? preferredTypes.find((t) => MediaRecorder.isTypeSupported(t))
      : undefined;

  const recorder = chosenType
    ? new MediaRecorder(stream, { mimeType: chosenType })
    : new MediaRecorder(stream);

  const chunks: Blob[] = [];
  const startedAt = Date.now();
  let canceled = false;

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  recorder.start(250);

  const releaseStream = () => {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  };

  return {
    cancel: () => {
      canceled = true;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      releaseStream();
    },
    stop: () =>
      new Promise<AiAudioClip>((resolve, reject) => {
        recorder.onstop = () => {
          releaseStream();
          if (canceled) {
            reject(new Error('录音已取消'));
            return;
          }
          const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size === 0) {
            reject(new Error('未录到有效声音，请重试'));
            return;
          }
          void blobToWavAudioClip(blob, durationSec).then(resolve, reject);
        };
        recorder.onerror = () => {
          releaseStream();
          reject(new Error('录音过程发生错误'));
        };
        try {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          } else {
            releaseStream();
            reject(new Error('录音器已停止'));
          }
        } catch (err) {
          releaseStream();
          reject(err instanceof Error ? err : new Error('停止录音失败'));
        }
      }),
  };
}
