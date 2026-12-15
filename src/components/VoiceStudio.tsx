import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  FileAudio,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Send,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { getFirebaseIdToken } from '../lib/firebase';
import { getOrCreateGuestToken } from '../lib/guestSession';
import { AuthRequiredError, authorizedFetch } from '../lib/apiClient';
import { triggerHaptic } from '../lib/clientUtils';

const VOICES = ['Zephyr', 'Kore', 'Puck', 'Fenrir', 'Charon'] as const;

interface VoiceStudioProps {
  onRequireAuth?: () => void;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i++) {
    float32[i] = pcm16[i] / 0x8000;
  }
  return float32;
}

interface VoiceLogEntry {
  id: string;
  timestamp: number;
  type: 'live' | 'transcribe';
  title: string;
  inputTranscript?: string;
  outputTranscript?: string;
  transcript?: string;
  summary?: string;
}

export const VoiceStudio: React.FC<VoiceStudioProps> = ({ onRequireAuth }) => {
  const [activeTab, setActiveTab] = useState<'live' | 'transcribe'>('live');
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');
  const [voice, setVoice] = useState<(typeof VOICES)[number]>('Zephyr');
  const [handsFree, setHandsFree] = useState(true);
  const [muted, setMuted] = useState(false);
  const [inputTranscript, setInputTranscript] = useState('');
  const [outputTranscript, setOutputTranscript] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [textFallback, setTextFallback] = useState('');

  const [recentLogs, setRecentLogs] = useState<VoiceLogEntry[]>(() => {
    try {
      const saved = localStorage.getItem('ghost_voice_session_logs_v1');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem('ghost_voice_session_logs_v1', JSON.stringify(recentLogs.slice(0, 25)));
    } catch {}
  }, [recentLogs]);

  const exportVoiceLogAsTxt = (log: VoiceLogEntry) => {
    const safeTitle = log.title.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'voice_session';
    const lines: string[] = [
      `=== ${log.title} ===`,
      `Date: ${new Date(log.timestamp).toLocaleString()}`,
      `Type: ${log.type === 'live' ? 'Live Voice Session' : 'Audio Transcribe'}`,
      '',
    ];

    if (log.type === 'live') {
      lines.push(`[USER]:\n${log.inputTranscript || '(No speech recorded)'}`);
      lines.push('');
      lines.push(`[@GHOST AI]:\n${log.outputTranscript || '(No response recorded)'}`);
    } else {
      lines.push(`[TRANSCRIPT]:\n${log.transcript || ''}`);
      if (log.summary) {
        lines.push('');
        lines.push(`[KEY TAKEAWAYS / SUMMARY]:\n${log.summary}`);
      }
    }

    const content = lines.join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeTitle}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Transcribe tab state
  const [recordingClip, setRecordingClip] = useState(false);
  const [transcribeLoading, setTranscribeLoading] = useState(false);
  const [includeTimestamps, setIncludeTimestamps] = useState(true);
  const [transcribeNote, setTranscribeNote] = useState('');
  const [selectedAudioName, setSelectedAudioName] = useState<string | null>(null);
  const [transcriptResult, setTranscriptResult] = useState<{
    transcript: string;
    summary: string;
  } | null>(null);
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const mutedRef = useRef<boolean>(false);
  const rafRef = useRef<number>(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const audioFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const stopAllOutputAudio = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped
      }
    }
    activeSourcesRef.current = [];
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
  };

  const cleanupSession = () => {
    if (inputTranscript.trim() || outputTranscript.trim()) {
      const newLog: VoiceLogEntry = {
        id: 'vlog_' + Date.now(),
        timestamp: Date.now(),
        type: 'live',
        title: `Live Voice Session (${voice})`,
        inputTranscript,
        outputTranscript,
      };
      setRecentLogs((prev) => [newLog, ...prev]);
    }
    cancelAnimationFrame(rafRef.current);
    stopAllOutputAudio();
    wsRef.current?.close();
    wsRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    inputCtxRef.current?.close().catch(() => {});
    inputCtxRef.current = null;
    outputCtxRef.current?.close().catch(() => {});
    outputCtxRef.current = null;
    analyserRef.current = null;
    setStatus('idle');
  };

  useEffect(() => {
    return () => {
      cleanupSession();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draw waveform visualizer
  useEffect(() => {
    if (activeTab !== 'live') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderWave = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      ctx.fillStyle = '#0D0D14';
      ctx.fillRect(0, 0, w, h);

      const bars = 40;
      const barW = Math.max(3, Math.floor((w - bars * 3) / bars));
      const dataArray = analyserRef.current
        ? new Uint8Array(analyserRef.current.frequencyBinCount)
        : null;
      if (analyserRef.current && dataArray) {
        analyserRef.current.getByteFrequencyData(dataArray);
      }

      for (let i = 0; i < bars; i++) {
        const amp = dataArray
          ? dataArray[Math.min(dataArray.length - 1, i * 2)] / 255
          : status === 'live'
            ? 0.15 + 0.1 * Math.sin(Date.now() / 200 + i)
            : 0.06;
        const barH = Math.max(6, Math.round(amp * (h - 24)));
        const x = 12 + i * (barW + 3);
        const y = Math.round((h - barH) / 2);

        const grad = ctx.createLinearGradient(0, y, 0, y + barH);
        grad.addColorStop(0, '#8B5CF6');
        grad.addColorStop(1, '#06B6D4');
        ctx.fillStyle = status === 'live' ? grad : '#24242F';
        ctx.fillRect(x, y, barW, barH);
      }

      if (status === 'live') {
        rafRef.current = requestAnimationFrame(renderWave);
      }
    };

    renderWave();
    return () => cancelAnimationFrame(rafRef.current);
  }, [status, activeTab]);

  const startVoiceSession = async () => {
    if (status === 'connecting' || status === 'live') return;
    const firebaseToken = await getFirebaseIdToken();
    const token =
      firebaseToken || (await getOrCreateGuestToken(true).catch(() => null));
    if (!token) {
      setErrorMsg('Start Guest Mode or sign in with Google to start Live Voice Mode.');
      setStatus('error');
      onRequireAuth?.();
      return;
    }

    triggerHaptic(14);
    setErrorMsg(null);
    setInputTranscript('');
    setOutputTranscript('');
    setStatus('connecting');

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(
        `${protocol}://${window.location.host}/ws/live?voice=${voice}&token=${encodeURIComponent(token)}`
      );
      wsRef.current = ws;

      const outputCtx = new AudioContext({ sampleRate: 24000 });
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      let micAvailable = true;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        const inputCtx = new AudioContext({ sampleRate: 16000 });
        inputCtxRef.current = inputCtx;

        const source = inputCtx.createMediaStreamSource(stream);
        const analyser = inputCtx.createAnalyser();
        analyser.fftSize = 128;
        analyserRef.current = analyser;
        source.connect(analyser);

        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        source.connect(processor);
        processor.connect(inputCtx.destination);

        processor.onaudioprocess = (ev) => {
          if (mutedRef.current || ws.readyState !== WebSocket.OPEN) return;
          const samples = ev.inputBuffer.getChannelData(0);
          const b64 = float32ToPcm16Base64(samples);
          ws.send(JSON.stringify({ type: 'audio', data: b64 }));
        };
      } catch {
        micAvailable = false;
        setErrorMsg(
          'Microphone permission unavailable — you can still send text prompts below and hear spoken responses.'
        );
      }

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ready') {
            setStatus('live');
            if (!handsFree && micAvailable) setMuted(true);
          } else if (msg.type === 'audio' && msg.data && outputCtxRef.current) {
            const float32 = base64Pcm16ToFloat32(msg.data);
            const buffer = outputCtxRef.current.createBuffer(1, float32.length, 24000);
            buffer.getChannelData(0).set(float32);
            const src = outputCtxRef.current.createBufferSource();
            src.buffer = buffer;
            src.connect(outputCtxRef.current.destination);
            const startAt = Math.max(
              outputCtxRef.current.currentTime,
              nextStartTimeRef.current
            );
            src.start(startAt);
            nextStartTimeRef.current = startAt + buffer.duration;
            activeSourcesRef.current.push(src);
            src.onended = () => {
              activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== src);
            };
          } else if (msg.type === 'interrupted') {
            stopAllOutputAudio();
          } else if (msg.type === 'inputTranscript' && msg.text) {
            setInputTranscript((prev) => `${prev} ${msg.text}`.trim());
          } else if (msg.type === 'outputTranscript' && msg.text) {
            setOutputTranscript((prev) => `${prev} ${msg.text}`.trim());
          } else if (msg.type === 'error') {
            setErrorMsg(msg.message || 'Voice session error.');
            setStatus('error');
          } else if (msg.type === 'closed') {
            setStatus('idle');
          }
        } catch {
          // Ignore malformed WS frames
        }
      };

      ws.onerror = () => {
        setErrorMsg('Unable to connect to live voice session.');
        setStatus('error');
      };
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Voice mode failed to initialize.');
      setStatus('error');
    }
  };

  const handleSendTextTurn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textFallback.trim() || wsRef.current?.readyState !== WebSocket.OPEN) return;
    stopAllOutputAudio();
    wsRef.current.send(JSON.stringify({ type: 'text', text: textFallback.trim() }));
    setInputTranscript(textFallback.trim());
    setOutputTranscript('');
    setTextFallback('');
  };

  const runTranscribeBlob = async (blob: Blob, label: string) => {
    setTranscribeLoading(true);
    setErrorMsg(null);
    setSelectedAudioName(label);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Unable to read audio file.'));
        reader.readAsDataURL(blob);
      });

      const res = await authorizedFetch('/api/audio/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: dataUrl,
          mimeType: blob.type || 'audio/webm',
          includeTimestamps,
          prompt: transcribeNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Audio transcription failed.');
      }
      const resultObj = {
        transcript: data.transcript || '',
        summary: data.summary || '',
      };
      setTranscriptResult(resultObj);
      const newLog: VoiceLogEntry = {
        id: 'vlog_' + Date.now(),
        timestamp: Date.now(),
        type: 'transcribe',
        title: `Audio Transcribe (${label})`,
        transcript: resultObj.transcript,
        summary: resultObj.summary,
      };
      setRecentLogs((prev) => [newLog, ...prev]);
      triggerHaptic(8);
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      setErrorMsg(err instanceof Error ? err.message : 'Failed to transcribe audio.');
    } finally {
      setTranscribeLoading(false);
    }
  };

  const handleToggleClipRecording = async () => {
    if (recordingClip && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecordingClip(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 0) {
          void runTranscribeBlob(blob, 'Recorded Voice Clip');
        }
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecordingClip(true);
      setErrorMsg(null);
    } catch {
      setErrorMsg('Microphone permission denied. Upload an audio file below instead.');
    }
  };

  const handleUploadAudioFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5_500_000) {
      setErrorMsg('Audio file must be under 5.5 MB.');
      return;
    }
    void runTranscribeBlob(file, file.name);
  };

  const handleCopyTranscript = async () => {
    if (!transcriptResult?.transcript) return;
    try {
      await navigator.clipboard.writeText(transcriptResult.transcript);
      setCopiedTranscript(true);
      setTimeout(() => setCopiedTranscript(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col justify-between gap-4 overflow-y-auto px-4 py-6 md:px-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Voice & Audio</h1>
            <p className="mt-1 text-sm text-[#9A9AB0]">
              Real-time live conversation or verbatim speech-to-text transcription with AI summaries.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Voice Studio Modes"
            className="flex items-center gap-1 rounded-xl border border-[#24242F] bg-[#14141C] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'live'}
              onClick={() => setActiveTab('live')}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                activeTab === 'live'
                  ? 'ghost-gradient text-white'
                  : 'text-[#9A9AB0] hover:text-[#EDEDF5]'
              }`}
            >
              Live Voice
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'transcribe'}
              onClick={() => setActiveTab('transcribe')}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                activeTab === 'transcribe'
                  ? 'ghost-gradient text-white'
                  : 'text-[#9A9AB0] hover:text-[#EDEDF5]'
              }`}
            >
              Transcribe Audio
            </button>
          </div>
        </div>

        {activeTab === 'live' ? (
          <>
            <div className="mt-4 flex items-center justify-end gap-2">
              <label htmlFor="voice-select" className="text-xs text-[#9A9AB0]">
                Voice
              </label>
              <select
                id="voice-select"
                disabled={status === 'live'}
                value={voice}
                onChange={(e) => setVoice(e.target.value as (typeof VOICES)[number])}
                className="min-h-[38px] rounded-xl border border-[#24242F] bg-[#14141C] px-3 text-xs text-[#EDEDF5]"
              >
                {VOICES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            {/* Waveform Visualizer */}
            <div className="mt-3 overflow-hidden rounded-3xl border border-[#24242F] bg-[#14141C] p-4">
              <div className="mb-3 flex items-center justify-between text-xs text-[#9A9AB0]">
                <span className="inline-flex items-center gap-1.5">
                  <Radio className="h-3.5 w-3.5 text-cyan-400" />
                  <span>
                    {status === 'live'
                      ? muted
                        ? 'Connected · Mic muted'
                        : 'Listening live'
                      : status === 'connecting'
                        ? 'Connecting to Gemini Live...'
                        : 'Ready to start'}
                  </span>
                </span>
                <span>gemini-3.8-live</span>
              </div>
              <canvas
                ref={canvasRef}
                width={640}
                height={140}
                data-testid="voice-waveform"
                className="h-36 w-full rounded-2xl border border-[#24242F]"
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mt-4 rounded-2xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200"
              >
                {errorMsg}
              </div>
            )}

            {/* Live Transcripts */}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-[#24242F] bg-[#14141C] p-4">
                <div className="text-xs font-medium text-[#9A9AB0]">You said</div>
                <p className="mt-2 min-h-[56px] text-sm text-[#EDEDF5]">
                  {inputTranscript || 'Waiting for speech...'}
                </p>
              </div>
              <div className="rounded-2xl border border-[#24242F] bg-[#14141C] p-4">
                <div className="flex items-center gap-1.5 text-xs font-medium text-cyan-300">
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>@GHOST AI</span>
                </div>
                <p className="mt-2 min-h-[56px] text-sm text-[#EDEDF5]">
                  {outputTranscript || 'Spoken response transcript appears here.'}
                </p>
              </div>
            </div>
          </>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-[#9A9AB0]">
                  <FileAudio className="h-4 w-4 text-cyan-400" />
                  <span>Speech-to-Text · gemini-3.5-transcribe</span>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#EDEDF5]">
                  <input
                    type="checkbox"
                    checked={includeTimestamps}
                    onChange={(e) => setIncludeTimestamps(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>Include timestamps</span>
                </label>
              </div>

              <input
                type="text"
                value={transcribeNote}
                onChange={(e) => setTranscribeNote(e.target.value)}
                placeholder="Optional note (e.g., Translate summary to Turkish or list action items)"
                className="min-h-[42px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3.5 text-xs text-[#EDEDF5] placeholder-[#9A9AB0] focus:border-cyan-400 focus:outline-none"
              />

              <input
                ref={audioFileRef}
                type="file"
                accept="audio/*"
                onChange={handleUploadAudioFile}
                className="hidden"
              />

              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={transcribeLoading}
                  onClick={() => void handleToggleClipRecording()}
                  className={`flex min-h-[52px] items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition-colors ${
                    recordingClip
                      ? 'bg-rose-600 text-white hover:bg-rose-500'
                      : 'ghost-gradient text-white ghost-glow'
                  } disabled:opacity-50`}
                >
                  {recordingClip ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  <span>
                    {recordingClip ? 'Stop & Transcribe' : 'Record Voice Note'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={transcribeLoading || recordingClip}
                  onClick={() => audioFileRef.current?.click()}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-[#24242F] bg-[#0A0A0F] text-sm font-medium text-[#EDEDF5] hover:border-cyan-400/50 disabled:opacity-50"
                >
                  <Upload className="h-4 w-4 text-cyan-400" />
                  <span>Upload Audio File</span>
                </button>
              </div>

              {selectedAudioName && (
                <div className="text-xs text-[#9A9AB0]">
                  Source: <span className="text-[#EDEDF5]">{selectedAudioName}</span>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-2xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200"
                >
                  {errorMsg}
                </div>
              )}

              {transcribeLoading && (
                <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-5 text-center text-xs text-cyan-300">
                  Transcribing audio & extracting summary...
                </div>
              )}

              {transcriptResult && !transcribeLoading && (
                <div className="space-y-3 border-t border-[#24242F] pt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#EDEDF5]">Verbatim Transcript</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyTranscript()}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-cyan-300"
                    >
                      {copiedTranscript ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="max-h-60 overflow-y-auto rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-4 text-sm leading-relaxed text-[#EDEDF5] whitespace-pre-wrap">
                    {transcriptResult.transcript}
                  </div>
                  {transcriptResult.summary && (
                    <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-4">
                      <div className="mb-1.5 text-xs font-semibold text-cyan-300">
                        Key Takeaways
                      </div>
                      <div className="whitespace-pre-wrap text-xs leading-relaxed text-[#EDEDF5]">
                        {transcriptResult.summary}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Live Voice Controls Footer */}
      {activeTab === 'live' && (
        <div className="space-y-3 rounded-3xl border border-[#24242F] bg-[#14141C] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setHandsFree((h) => !h)}
              aria-pressed={handsFree}
              className={`min-h-[42px] rounded-xl border px-3.5 text-xs font-medium transition-colors ${
                handsFree
                  ? 'border-cyan-500/50 bg-cyan-950/40 text-cyan-200'
                  : 'border-[#24242F] bg-[#0A0A0F] text-[#9A9AB0]'
              }`}
            >
              {handsFree ? 'Hands-Free: On' : 'Push-to-Talk Mode'}
            </button>

            {status === 'live' ? (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    stopAllOutputAudio();
                  }}
                  className="min-h-[44px] rounded-xl border border-[#24242F] bg-[#1A1A24] px-4 text-xs font-medium text-[#EDEDF5] hover:border-violet-500/40"
                >
                  Interrupt
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setMuted((m) => !m);
                  }}
                  aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-medium ${
                    muted
                      ? 'border border-amber-500/40 bg-amber-950/40 text-amber-200'
                      : 'border border-[#24242F] bg-[#1A1A24] text-[#EDEDF5]'
                  }`}
                >
                  {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4 text-cyan-400" />}
                  <span>{muted ? 'Unmute' : 'Mute'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(12);
                    cleanupSession();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  <PhoneOff className="h-4 w-4" />
                  <span>End</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={status === 'connecting'}
                onClick={startVoiceSession}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-2xl ghost-gradient px-6 text-sm font-semibold text-white ghost-glow transition-transform active:scale-[0.98] disabled:opacity-60"
              >
                <Mic className="h-4 w-4" />
                <span>{status === 'connecting' ? 'Connecting...' : 'Start Live Voice'}</span>
              </button>
            )}
          </div>

          {status === 'live' && (
            <form onSubmit={handleSendTextTurn} className="flex gap-2 border-t border-[#24242F] pt-3">
              <label htmlFor="voice-text-input" className="sr-only">
                Send text into live voice session
              </label>
              <input
                id="voice-text-input"
                type="text"
                value={textFallback}
                onChange={(e) => setTextFallback(e.target.value)}
                placeholder="Or type a message into the live voice session..."
                className="min-h-[44px] flex-1 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3.5 text-sm text-[#EDEDF5] placeholder-[#9A9AB0] focus:border-violet-500 focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Send voice text turn"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl ghost-gradient px-4 text-white"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          )}
        </div>
      )}

      {/* Recent Voice & Transcription Logs */}
      <div className="mt-6 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-cyan-400" />
            <h2 className="font-display text-sm font-semibold text-[#EDEDF5]">
              Recent Voice & Transcription Logs ({recentLogs.length})
            </h2>
          </div>
          {recentLogs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setRecentLogs([]);
              }}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#9A9AB0] hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear Logs</span>
            </button>
          )}
        </div>

        {recentLogs.length === 0 ? (
          <p className="text-xs text-[#9A9AB0]">
            No recent voice sessions or transcriptions recorded yet. Start a live voice session or transcribe an audio file to review past logs here.
          </p>
        ) : (
          <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
            {recentLogs.map((log) => (
              <div
                key={log.id}
                className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center rounded-lg bg-violet-950/60 px-2 py-0.5 text-[11px] font-medium text-violet-300">
                      {log.type === 'live' ? 'Live Voice' : 'Transcription'}
                    </span>
                    <span className="text-xs font-medium text-[#EDEDF5]">{log.title}</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-[11px] text-[#9A9AB0]">
                      {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {new Date(log.timestamp).toLocaleDateString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic();
                        exportVoiceLogAsTxt(log);
                      }}
                      aria-label="Export Transcript"
                      title="Export Transcript"
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#24242F] bg-[#14141C] px-2.5 text-[11px] font-medium text-cyan-300 hover:border-cyan-500/40"
                    >
                      <Download className="h-3 w-3" />
                      <span>Export Transcript</span>
                    </button>
                  </div>
                </div>

                {log.type === 'live' ? (
                  <div className="grid gap-2 text-xs sm:grid-cols-2">
                    <div className="rounded-xl border border-[#24242F] bg-[#14141C] p-2.5">
                      <div className="text-[10px] font-semibold text-[#9A9AB0]">You:</div>
                      <p className="mt-1 text-[#EDEDF5] line-clamp-3">{log.inputTranscript || 'No speech recorded.'}</p>
                    </div>
                    <div className="rounded-xl border border-[#24242F] bg-[#14141C] p-2.5">
                      <div className="text-[10px] font-semibold text-cyan-300">@GHOST AI:</div>
                      <p className="mt-1 text-[#EDEDF5] line-clamp-3">{log.outputTranscript || 'No response recorded.'}</p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 text-xs">
                    <div className="rounded-xl border border-[#24242F] bg-[#14141C] p-2.5">
                      <div className="text-[10px] font-semibold text-cyan-300">Transcript:</div>
                      <p className="mt-1 text-[#EDEDF5] line-clamp-3">{log.transcript}</p>
                    </div>
                    {log.summary && (
                      <div className="rounded-xl border border-[#24242F] bg-[#14141C] p-2.5">
                        <div className="text-[10px] font-semibold text-[#9A9AB0]">Summary:</div>
                        <p className="mt-1 text-[#EDEDF5] line-clamp-2">{log.summary}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
