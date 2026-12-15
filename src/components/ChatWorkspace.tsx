import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Code2,
  Copy,
  Download,
  Edit3,
  EyeOff,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Mic,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { BRAND_DESCRIPTION } from '../lib/brandConfig';
import type {
  AiEngine,
  AppScreen,
  AttachmentItem,
  ChatMessage,
  ChatSession,
  ClaudeModelOption,
  Persona,
  Project,
  PromptTemplate,
  SpeedMode,
} from '../types/ghost';
import { GhostLogo } from './GhostLogo';
import { MarkdownRenderer } from './MarkdownRenderer';
import {
  compressImageFile,
  downloadTextFile,
  readFileAsBase64,
  triggerHaptic,
} from '../lib/clientUtils';
import { formatChatAsMarkdown, formatChatAsPlainText } from '../utils/markdown';
import { validateAttachmentMeta } from '../utils/modelRouter';

interface ChatWorkspaceProps {
  session: ChatSession | null;
  ghostMode: boolean;
  onToggleGhostMode: () => void;
  speedMode: SpeedMode;
  onChangeSpeedMode: (mode: SpeedMode) => void;
  preferredEngine: AiEngine;
  claudeModel: ClaudeModelOption;
  onChangeEnginePreset: (engine: AiEngine, model: ClaudeModelOption) => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  codeExecution: boolean;
  onToggleCodeExecution: () => void;
  personas: Persona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  projects: Project[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  promptTemplates: PromptTemplate[];
  memories: string[];
  onNavigate: (screen: AppScreen) => void;
  onNewChat: () => void;
  onSendMessage: (params: {
    prompt: string;
    attachments: AttachmentItem[];
    replaceFromMessageId?: string;
  }) => Promise<void>;
  onStopStreaming: () => void;
  onRegenerateLast: () => void;
  isStreaming: boolean;
  streamingThought: string;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  session,
  ghostMode,
  onToggleGhostMode,
  speedMode,
  onChangeSpeedMode,
  preferredEngine,
  claudeModel,
  onChangeEnginePreset,
  webSearch,
  onToggleWebSearch,
  codeExecution,
  onToggleCodeExecution,
  personas,
  activePersonaId,
  onSelectPersona,
  projects,
  activeProjectId,
  onSelectProject,
  promptTemplates,
  onNavigate,
  onNewChat,
  onSendMessage,
  onStopStreaming,
  onRegenerateLast,
  isStreaming,
  streamingThought,
}) => {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const handleReadAloud = (msgId: string, text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speakingMsgId === msgId) {
      window.speechSynthesis.cancel();
      setSpeakingMsgId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onend = () => setSpeakingMsgId(null);
    utterance.onerror = () => setSpeakingMsgId(null);
    setSpeakingMsgId(msgId);
    window.speechSynthesis.speak(utterance);
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const messages = session?.messages ?? [];
  const hasMessages = messages.length > 0;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, messages[messages.length - 1]?.content]);

  useEffect(() => {
    if (!showCameraModal) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      return;
    }
    let active = true;
    (async () => {
      try {
        setCameraError(null);
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!active) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = mediaStream;
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
        }
      } catch {
        setCameraError('Camera access unavailable. You can upload an image file instead.');
      }
    })();
    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [showCameraModal]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    setAttachError(null);

    for (const file of files.slice(0, 4)) {
      const check = validateAttachmentMeta({
        name: file.name,
        mimeType: file.type || 'text/plain',
        size: file.size,
      });
      if (!check.valid) {
        setAttachError(check.error || 'Unsupported file.');
        continue;
      }

      try {
        if (file.type.startsWith('image/')) {
          const compressed = await compressImageFile(file);
          setAttachments((prev) => [
            ...prev.slice(0, 4),
            {
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name,
              mimeType: compressed.mimeType,
              size: compressed.size,
              kind: 'image',
              base64: compressed.base64,
              previewUrl: compressed.previewUrl,
            },
          ]);
        } else if (
          file.type === 'text/csv' ||
          file.name.toLowerCase().endsWith('.csv') ||
          file.type.startsWith('text/') ||
          file.type === 'application/json'
        ) {
          const textContent = await file.text();
          setAttachments((prev) => [
            ...prev.slice(0, 4),
            {
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name,
              mimeType: file.type || 'text/csv',
              size: file.size,
              kind: file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'text',
              textContent: textContent.slice(0, 28000),
            },
          ]);
        } else {
          const base64 = await readFileAsBase64(file);
          const kind = file.type.startsWith('audio/') ? 'audio' : 'pdf';
          setAttachments((prev) => [
            ...prev.slice(0, 4),
            {
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name,
              mimeType: file.type || 'application/pdf',
              size: file.size,
              kind,
              base64,
            },
          ]);
        }
      } catch (err) {
        setAttachError(err instanceof Error ? err.message : 'Failed to attach file.');
      }
    }
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setAttachments((prev) => [
      ...prev.slice(0, 4),
      {
        id: `cam_${Date.now()}`,
        name: `camera_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.jpg`,
        mimeType: 'image/jpeg',
        size: Math.round((dataUrl.length * 3) / 4),
        kind: 'image',
        base64: dataUrl,
        previewUrl: dataUrl,
      },
    ]);
    triggerHaptic(12);
    setShowCameraModal(false);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isStreaming) return;
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;

    const currentAttachments = [...attachments];
    const replaceId = editingMsgId || undefined;
    setInput('');
    setAttachments([]);
    setEditingMsgId(null);
    setAttachError(null);
    triggerHaptic(10);

    await onSendMessage({
      prompt: trimmed,
      attachments: currentAttachments,
      replaceFromMessageId: replaceId,
    });
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      triggerHaptic(8);
      setCopiedMsgId(msg.id);
      setTimeout(() => setCopiedMsgId(null), 1600);
    } catch {
      // Ignore
    }
  };

  const handleExport = (format: 'md' | 'txt' | 'pdf') => {
    if (!session) return;
    setShowExportMenu(false);
    triggerHaptic();
    const safeSlug = session.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'chat';
    if (format === 'md') {
      downloadTextFile(`${safeSlug}.md`, formatChatAsMarkdown(session), 'text/markdown');
    } else if (format === 'txt') {
      downloadTextFile(`${safeSlug}.txt`, formatChatAsPlainText(session), 'text/plain');
    } else {
      window.print();
    }
  };

  const quickChips: { label: string; icon: React.ComponentType<{ className?: string }>; action: () => void }[] = [
    { label: 'Chat', icon: Sparkles, action: () => onNewChat() },
    { label: 'Voice', icon: Mic, action: () => onNavigate('voice') },
    { label: 'Image', icon: ImageIcon, action: () => onNavigate('image') },
    { label: 'Video', icon: Film, action: () => onNavigate('video') },
    { label: 'Code', icon: Code2, action: () => onNavigate('code') },
    { label: 'Creator', icon: TrendingUp, action: () => onNavigate('creator') },
  ];

  return (
    <div className="flex h-full flex-col bg-[#0A0A0F]">
      {/* Compact Workspace Toolbar */}
      <div className="no-print flex items-center justify-between gap-2 overflow-x-auto border-b border-[#24242F] bg-[#0A0A0F]/95 px-4 py-2 backdrop-blur-md">
        <div className="flex shrink-0 items-center gap-2">
          {/* Speed Mode Switch */}
          <div
            role="group"
            aria-label="Speed Mode"
            className="inline-flex items-center rounded-xl border border-[#24242F] bg-[#14141C] p-1"
          >
            {(['fast', 'deep', 'auto'] as SpeedMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  triggerHaptic(6);
                  onChangeSpeedMode(mode);
                }}
                className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-medium capitalize whitespace-nowrap transition-colors ${
                  speedMode === mode
                    ? 'ghost-gradient text-white shadow-sm'
                    : 'text-[#9A9AB0] hover:text-[#EDEDF5]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {/* Ghost Mode Toggle */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic(12);
              onToggleGhostMode();
            }}
            aria-pressed={ghostMode}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              ghostMode
                ? 'border-violet-500/70 bg-violet-950/50 text-violet-200 ghost-glow'
                : 'border-[#24242F] bg-[#14141C] text-[#9A9AB0] hover:text-[#EDEDF5]'
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" />
            <span>Ghost Mode</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {/* Quick Engine & Claude Model Selector */}
          <label className="sr-only" htmlFor="engine-model-select">
            AI Engine and Model
          </label>
          <select
            id="engine-model-select"
            value={preferredEngine === 'gemini' ? 'gemini' : `claude:${claudeModel}`}
            onChange={(e) => {
              const val = e.target.value;
              if (val === 'gemini') {
                onChangeEnginePreset('gemini', claudeModel);
              } else if (val.startsWith('claude:')) {
                const chosen = val.slice(7) as ClaudeModelOption;
                onChangeEnginePreset('claude', chosen);
              }
            }}
            className="min-h-[40px] max-w-[165px] rounded-xl border border-[#24242F] bg-[#14141C] px-2.5 text-xs text-[#EDEDF5] focus:border-violet-500 focus:outline-none"
          >
            <option value="gemini">Gemini (Default)</option>
            <option value="claude:auto">Claude · Auto</option>
            <option value="claude:claude-haiku-5-5">claude-haiku-5-5</option>
            <option value="claude:claude-mythos-5-2">claude-Mythos 5.2</option>
            <option value="claude:claude-fable-5-2">Fable 5.2</option>
            <option value="claude:claude-sonnet-4-5">claude-sonnet-4-5</option>
          </select>

          {/* Persona Selector */}
          <label className="sr-only" htmlFor="persona-select">
            Active Persona
          </label>
          <select
            id="persona-select"
            value={activePersonaId}
            onChange={(e) => onSelectPersona(e.target.value)}
            className="min-h-[40px] max-w-[140px] rounded-xl border border-[#24242F] bg-[#14141C] px-2.5 text-xs text-[#EDEDF5] focus:border-violet-500 focus:outline-none"
          >
            {personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {/* Project Selector */}
          <label className="sr-only" htmlFor="project-select">
            Active Project
          </label>
          <select
            id="project-select"
            value={activeProjectId}
            onChange={(e) => onSelectProject(e.target.value)}
            className="hidden min-h-[40px] max-w-[140px] rounded-xl border border-[#24242F] bg-[#14141C] px-2.5 text-xs text-[#EDEDF5] focus:border-violet-500 focus:outline-none sm:block"
          >
            <option value="">No Project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {hasMessages && !ghostMode && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowExportMenu((v) => !v)}
                aria-label="Export chat"
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#24242F] bg-[#14141C] px-2.5 text-xs text-[#EDEDF5] hover:border-violet-500/40"
              >
                <Download className="h-4 w-4" />
              </button>
              {showExportMenu && (
                <div className="absolute right-0 top-12 z-40 w-44 rounded-2xl border border-[#24242F] bg-[#14141C] p-1.5 shadow-xl">
                  <button
                    type="button"
                    onClick={() => handleExport('md')}
                    className="flex min-h-[40px] w-full items-center rounded-xl px-3 text-left text-xs text-[#EDEDF5] hover:bg-[#1A1A24]"
                  >
                    Export Markdown (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('txt')}
                    className="flex min-h-[40px] w-full items-center rounded-xl px-3 text-left text-xs text-[#EDEDF5] hover:bg-[#1A1A24]"
                  >
                    Export Plain Text (.txt)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('pdf')}
                    className="flex min-h-[40px] w-full items-center rounded-xl px-3 text-left text-xs text-[#EDEDF5] hover:bg-[#1A1A24]"
                  >
                    Print / Save PDF
                  </button>
                </div>
              )}
            </div>
          )}

          {hasMessages && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onNewChat();
              }}
              aria-label="New chat"
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#24242F] bg-[#14141C] px-3 text-xs font-medium text-[#EDEDF5] hover:border-violet-500/40"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">New</span>
            </button>
          )}
        </div>
      </div>

      {/* Ghost Mode Privacy Notice */}
      {ghostMode && (
        <div
          data-testid="ghost-mode-banner"
          className="no-print flex items-center justify-between border-b border-violet-500/30 bg-violet-950/30 px-4 py-2 text-xs text-violet-200"
        >
          <div className="flex items-center gap-2">
            <EyeOff className="h-3.5 w-3.5 shrink-0 text-violet-300" />
            <span>Ghost Mode active — never saved to history and wiped when closed.</span>
          </div>
          <button
            type="button"
            onClick={onToggleGhostMode}
            className="min-h-[32px] px-2 font-medium text-cyan-300 hover:underline"
          >
            Exit
          </button>
        </div>
      )}

      {/* Main Scrollable Thread or Home Empty State */}
      <div className="flex-1 overflow-y-auto px-4 py-5 md:px-6">
        {!hasMessages ? (
          <div
            data-testid="home-empty-state"
            className="mx-auto flex max-w-3xl flex-col items-center pt-4 text-center md:pt-10"
          >
            <GhostLogo size={68} animate glow />
            <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-[#EDEDF5] md:text-4xl">
              {ghostMode ? 'Private Ghost Session' : 'What can @GHOST AI build with you?'}
            </h1>
            <p className="mt-2 max-w-lg text-sm text-[#9A9AB0]">
              {BRAND_DESCRIPTION}
            </p>

            {/* Quick-Action Studio Chips */}
            <div className="mt-6 grid w-full max-w-2xl grid-cols-3 gap-2.5 sm:grid-cols-6">
              {quickChips.map((chip) => {
                const Icon = chip.icon;
                return (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => {
                      triggerHaptic();
                      chip.action();
                    }}
                    className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-[#24242F] bg-[#14141C] p-3 text-xs font-medium text-[#EDEDF5] transition-colors hover:border-violet-500/50 hover:bg-[#1A1A24]"
                  >
                    <Icon className="h-5 w-5 text-cyan-400" />
                    <span>{chip.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Prompt Templates */}
            <div className="mt-7 w-full max-w-2xl text-left">
              <div className="mb-2.5 text-xs font-medium text-[#9A9AB0]">
                Quick Templates
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {promptTemplates.slice(0, 4).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic();
                      setInput(tpl.body);
                    }}
                    className="flex min-h-[64px] flex-col justify-between rounded-2xl border border-[#24242F] bg-[#14141C] p-3.5 text-left transition-colors hover:border-violet-500/40 hover:bg-[#1A1A24]"
                  >
                    <span className="text-sm font-medium text-[#EDEDF5]">{tpl.title}</span>
                    <span className="mt-1 text-xs text-[#9A9AB0] line-clamp-1">{tpl.body}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-5 pb-4" data-testid="chat-messages">
            {messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              const isLastAssistant = !isUser && idx === messages.length - 1;

              return (
                <article
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  {isUser ? (
                    <div className="max-w-[88%] rounded-2xl border border-[#24242F] bg-[#1A1A24] px-4 py-3 text-[15px] text-[#EDEDF5] sm:max-w-[78%]">
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-2">
                          {msg.attachments.map((att) => (
                            <div
                              key={att.id}
                              className="flex items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#14141C] px-2.5 py-1 text-xs text-[#9A9AB0]"
                            >
                              {att.previewUrl ? (
                                <img
                                  src={att.previewUrl}
                                  alt={att.name}
                                  className="h-8 w-8 rounded-lg object-cover"
                                />
                              ) : (
                                <FileText className="h-3.5 w-3.5 text-cyan-400" />
                              )}
                              <span className="max-w-[140px] truncate">{att.name}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                      <div className="no-print mt-1.5 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setInput(msg.content);
                            setEditingMsgId(msg.id);
                          }}
                          aria-label={`Edit message ${idx + 1}`}
                          className="inline-flex min-h-[32px] items-center gap-1 text-xs text-[#9A9AB0] hover:text-[#EDEDF5]"
                        >
                          <Edit3 className="h-3 w-3" />
                          <span>Edit</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full rounded-2xl border border-[#24242F] bg-[#14141C] p-4 sm:p-5">
                      <div className="mb-2 flex items-center justify-between gap-2 text-xs text-[#9A9AB0]">
                        <div className="flex items-center gap-2">
                          <GhostLogo size={20} glow={false} />
                          <span className="font-medium text-[#EDEDF5]">@GHOST AI</span>
                          {msg.speedMode && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="capitalize text-cyan-300">
                                {msg.speedMode} mode
                              </span>
                            </>
                          )}
                          {msg.modelUsed && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px]">{msg.modelUsed}</span>
                            </>
                          )}
                        </div>
                        <div className="no-print flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleReadAloud(msg.id, msg.content)}
                            aria-label={speakingMsgId === msg.id ? 'Stop reading aloud' : 'Read aloud'}
                            title={speakingMsgId === msg.id ? 'Stop reading' : 'Read aloud'}
                            className={`inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg ${
                              speakingMsgId === msg.id
                                ? 'bg-cyan-500/20 text-cyan-300'
                                : 'text-[#9A9AB0] hover:bg-[#24242F] hover:text-[#EDEDF5]'
                            }`}
                          >
                            {speakingMsgId === msg.id ? (
                              <VolumeX className="h-3.5 w-3.5 animate-pulse" />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg)}
                            aria-label="Copy response"
                            className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-[#9A9AB0] hover:bg-[#24242F] hover:text-[#EDEDF5]"
                          >
                            {copiedMsgId === msg.id ? (
                              <Check className="h-3.5 w-3.5 text-cyan-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {isLastAssistant && !isStreaming && (
                            <button
                              type="button"
                              onClick={onRegenerateLast}
                              aria-label="Regenerate response"
                              className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-[#9A9AB0] hover:bg-[#24242F] hover:text-[#EDEDF5]"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {msg.content === '' && isStreaming ? (
                        <div className="space-y-2.5 py-1" aria-label="Streaming response">
                          {streamingThought && (
                            <div className="rounded-xl border border-[#24242F] bg-[#0A0A0F] p-2.5 text-xs text-[#9A9AB0]">
                              {streamingThought}
                            </div>
                          )}
                          <div className="h-3.5 w-3/4 animate-pulse rounded bg-[#24242F]" />
                          <div className="h-3.5 w-1/2 animate-pulse rounded bg-[#24242F]" />
                        </div>
                      ) : (
                        <MarkdownRenderer
                          content={msg.content}
                          executedCode={msg.executedCode}
                          executionOutput={msg.executionOutput}
                          citations={msg.citations}
                        />
                      )}

                      {isLastAssistant &&
                        !isStreaming &&
                        msg.suggestions &&
                        msg.suggestions.length > 0 && (
                          <div className="no-print mt-4 flex flex-wrap gap-2 border-t border-[#24242F] pt-3">
                            {msg.suggestions.map((sug, sIdx) => (
                              <button
                                key={sIdx}
                                type="button"
                                onClick={() => {
                                  triggerHaptic();
                                  void onSendMessage({ prompt: sug, attachments: [] });
                                }}
                                className="min-h-[36px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 py-1.5 text-left text-xs text-[#EDEDF5] transition-colors hover:border-cyan-500/50 hover:text-cyan-300"
                              >
                                {sug}
                              </button>
                            ))}
                          </div>
                        )}
                    </div>
                  )}
                </article>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Bottom Touch-Optimized Composer */}
      <div className="no-print border-t border-[#24242F] bg-[#0A0A0F] px-3 py-3 md:px-6">
        <div className="mx-auto max-w-3xl">
          {attachError && (
            <div className="mb-2 flex items-center justify-between rounded-xl border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
              <span>{attachError}</span>
              <button type="button" onClick={() => setAttachError(null)} aria-label="Dismiss error">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {editingMsgId && (
            <div className="mb-2 flex items-center justify-between rounded-xl border border-violet-500/40 bg-violet-950/30 px-3 py-1.5 text-xs text-violet-200">
              <span>Editing previous message — submitting will branch from there.</span>
              <button
                type="button"
                onClick={() => {
                  setEditingMsgId(null);
                  setInput('');
                }}
                className="font-medium text-cyan-300"
              >
                Cancel
              </button>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#24242F] bg-[#14141C] px-2.5 py-1.5 text-xs text-[#EDEDF5]"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="h-7 w-7 rounded-lg object-cover"
                    />
                  ) : (
                    <FileText className="h-4 w-4 text-cyan-400" />
                  )}
                  <span className="max-w-[130px] truncate">{att.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${att.name}`}
                    onClick={() =>
                      setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    className="rounded p-0.5 text-[#9A9AB0] hover:text-white"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-[#24242F] bg-[#14141C] p-2 focus-within:border-violet-500/60"
          >
            <label htmlFor="chat-composer" className="sr-only">
              Message @GHOST AI
            </label>
            <textarea
              id="chat-composer"
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={
                ghostMode
                  ? 'Ask privately in Ghost Mode...'
                  : 'Ask anything, paste code, or attach files...'
              }
              className="w-full resize-none bg-transparent px-2.5 py-1.5 text-[15px] text-[#EDEDF5] placeholder-[#9A9AB0] focus:outline-none"
            />

            <div className="mt-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,.pdf,.csv,.txt,.md,.json,audio/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach files"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#9A9AB0] transition-colors hover:bg-[#1A1A24] hover:text-[#EDEDF5]"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowCameraModal(true)}
                  aria-label="Capture photo with camera"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#9A9AB0] transition-colors hover:bg-[#1A1A24] hover:text-[#EDEDF5]"
                >
                  <Camera className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    onToggleWebSearch();
                  }}
                  aria-pressed={webSearch}
                  aria-label="Toggle live web search"
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors ${
                    webSearch
                      ? 'bg-cyan-950/60 text-cyan-300 border border-cyan-500/40'
                      : 'text-[#9A9AB0] hover:bg-[#1A1A24] hover:text-[#EDEDF5]'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Search</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    onToggleCodeExecution();
                  }}
                  aria-pressed={codeExecution}
                  aria-label="Toggle code execution"
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors ${
                    codeExecution
                      ? 'bg-violet-950/60 text-violet-300 border border-violet-500/40'
                      : 'text-[#9A9AB0] hover:bg-[#1A1A24] hover:text-[#EDEDF5]'
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Run Code</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('voice')}
                  aria-label="Open Voice Mode"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#24242F] bg-[#1A1A24] text-[#EDEDF5] hover:border-cyan-500/40"
                >
                  <Mic className="h-4 w-4 text-cyan-400" />
                </button>
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={onStopStreaming}
                    aria-label="Stop generating"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim() && attachments.length === 0}
                    aria-label="Send message"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl ghost-gradient px-4 text-xs font-semibold text-white ghost-glow transition-transform active:scale-[0.97] disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" />
                    <span className="hidden sm:inline">Send</span>
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Camera Capture Modal */}
      {showCameraModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Camera Capture"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                Camera Capture
              </h2>
              <button
                type="button"
                onClick={() => setShowCameraModal(false)}
                aria-label="Close camera"
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#9A9AB0] hover:bg-[#1A1A24] hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {cameraError ? (
              <div className="mt-4 rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-5 text-center text-sm text-[#9A9AB0]">
                {cameraError}
              </div>
            ) : (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="mt-4 aspect-video w-full rounded-2xl bg-black object-cover"
              />
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCameraModal(false)}
                className="min-h-[44px] rounded-xl border border-[#24242F] px-4 text-sm text-[#EDEDF5]"
              >
                Cancel
              </button>
              {!cameraError && (
                <button
                  type="button"
                  onClick={handleCapturePhoto}
                  className="min-h-[44px] rounded-xl ghost-gradient px-5 text-sm font-semibold text-white"
                >
                  Capture Photo
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
