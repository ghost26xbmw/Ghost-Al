import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Box,
  Code2,
  Download,
  Film,
  FolderKanban,
  Gamepad2,
  History,
  Home,
  Image as ImageIcon,
  Layers,
  Lock,
  LogIn,
  MapPin,
  Mic,
  Music,
  RefreshCw,
  Settings,
  TrendingUp,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AiEngine,
  AppScreen,
  AttachmentItem,
  ChatMessage,
  ChatSession,
  ClaudeModelOption,
  MemoryItem,
  Persona,
  Project,
  PromptTemplate,
  SpeedMode,
  StudioAsset,
} from './types/ghost';
import {
  auth,
  getFirebaseIdToken,
  signInWithGoogle,
  signOutUser,
  testFirestoreConnection,
} from './lib/firebase';
import { AuthRequiredError, authorizedFetch } from './lib/apiClient';
import {
  GUEST_MODE_EVENT,
  clearGuestSession,
  enableGuestMode,
  getOrCreateGuestToken,
  isGuestModeActive,
} from './lib/guestSession';
import {
  clearLocalWorkspace,
  deleteAllFirestoreDataForUser,
  deleteChatFromFirestore,
  deleteMemoryFromFirestore,
  deleteProjectFromFirestore,
  fetchUserWorkspaceFromFirestore,
  loadLocalWorkspace,
  saveChatMessageToFirestore,
  saveChatSessionToFirestore,
  saveLocalWorkspace,
  savePersonaToFirestore,
  syncUserProfileToFirestore,
  updateChatMetadataInFirestore,
  upsertMemoryToFirestore,
  upsertProjectToFirestore,
} from './lib/storage';
import { BUILT_IN_PERSONAS, BUILT_IN_PROMPTS } from './lib/personas';
import { downloadTextFile, hashPin, triggerHaptic } from './lib/clientUtils';
import { usePWAInstall } from './hooks/usePWAInstall';
import { GhostLogo } from './components/GhostLogo';
import { LandingPage } from './components/LandingPage';
import { LegalPage } from './components/LegalPages';
import { ChatWorkspace } from './components/ChatWorkspace';
import { SignInDiagnostics } from './components/SignInDiagnostics';
import { diagnoseFirebaseAuthError, type AuthErrorDiagnosis } from './utils/authErrors';

// Lazy-load secondary studio screens to keep initial bundle lean and fast
const VoiceStudio = lazy(() =>
  import('./components/VoiceStudio').then((m) => ({ default: m.VoiceStudio }))
);
const ImageStudio = lazy(() =>
  import('./components/ImageStudio').then((m) => ({ default: m.ImageStudio }))
);
const VideoStudio = lazy(() =>
  import('./components/VideoStudio').then((m) => ({ default: m.VideoStudio }))
);
const CodeDataLab = lazy(() =>
  import('./components/CodeDataLab').then((m) => ({ default: m.CodeDataLab }))
);
const CreatorToolkit = lazy(() =>
  import('./components/CreatorToolkit').then((m) => ({ default: m.CreatorToolkit }))
);
const ContactsView = lazy(() =>
  import('./components/ContactsView').then((m) => ({ default: m.ContactsView }))
);
const HistoryProjectsView = lazy(() =>
  import('./components/HistoryProjectsView').then((m) => ({
    default: m.HistoryProjectsView,
  }))
);
const SettingsPrivacyView = lazy(() =>
  import('./components/SettingsPrivacyView').then((m) => ({
    default: m.SettingsPrivacyView,
  }))
);
const LaunchReadinessPage = lazy(() =>
  import('./components/LaunchReadinessPage').then((m) => ({
    default: m.LaunchReadinessPage,
  }))
);
const MusicStudio = lazy(() =>
  import('./components/MusicStudio').then((m) => ({ default: m.MusicStudio }))
);
const MapsExplorer = lazy(() =>
  import('./components/MapsExplorer').then((m) => ({ default: m.MapsExplorer }))
);
const SpatialStudio3D = lazy(() =>
  import('./components/SpatialStudio3D').then((m) => ({ default: m.SpatialStudio3D }))
);
const GhostGame3D = lazy(() =>
  import('./components/GhostGame3D').then((m) => ({ default: m.GhostGame3D }))
);

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const VALID_SCREENS: AppScreen[] = [
    'home',
    'chat',
    'voice',
    'image',
    'video',
    'music',
    'maps',
    'spatial3d',
    'game3d',
    'code',
    'creator',
    'contacts',
    'history',
    'settings',
  ];
  const initialParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialAutostart = initialParams?.get('autostart') === '1';
  const initialAction = initialParams?.get('action') || '';
  const initialScreenParam = initialParams?.get('screen') as AppScreen | null;
  const hasValidScreenParam = Boolean(
    initialScreenParam && VALID_SCREENS.includes(initialScreenParam)
  );
  const initialScreenFromShortcut: AppScreen = hasValidScreenParam
    ? (initialScreenParam as AppScreen)
    : initialAction === 'new-chat'
      ? 'chat'
      : initialAction === 'voice'
        ? 'voice'
        : initialAction === 'image'
          ? 'image'
          : 'home';

  const pwa = usePWAInstall();
  const [routePath, setRoutePath] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  const [initialLocal] = useState(() => loadLocalWorkspace());
  const [user, setUser] = useState<User | null>(null);
  const [guestModeActive, setGuestModeActive] = useState<boolean>(() => isGuestModeActive());
  const [hasEnteredApp, setHasEnteredApp] = useState(
    Boolean(
      initialAutostart ||
        initialAction ||
        hasValidScreenParam ||
        pwa.isInstalled ||
        isGuestModeActive()
    )
  );
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<AuthErrorDiagnosis | null>(null);
  const [showAuthGateModal, setShowAuthGateModal] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [anthropicConfigured, setAnthropicConfigured] = useState(false);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    Boolean((window as Window & { __gmpQuotaExceeded?: boolean }).__gmpQuotaExceeded)
  );
  const [gmpBannerDismissed, setGmpBannerDismissed] = useState(false);

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // PIN lock state
  const [pinEnabled, setPinEnabled] = useState(initialLocal.pinEnabled);
  const [pinHash, setPinHash] = useState(initialLocal.pinHash);
  const [unlocked, setUnlocked] = useState(!initialLocal.pinEnabled);
  const [pinAttempt, setPinAttempt] = useState('');
  const [pinError, setPinError] = useState(false);

  // Core workspace state
  const [screen, setScreen] = useState<AppScreen>(initialScreenFromShortcut);
  const [showStudiosSheet, setShowStudiosSheet] = useState(false);

  const [chats, setChats] = useState<ChatSession[]>(initialLocal.chats);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [ghostMode, setGhostMode] = useState(initialAction === 'ghost');
  const [ghostSession, setGhostSession] = useState<ChatSession | null>(null);

  const [speedMode, setSpeedMode] = useState<SpeedMode>(initialLocal.defaultSpeedMode);
  const [defaultSpeedMode, setDefaultSpeedMode] = useState<SpeedMode>(
    initialLocal.defaultSpeedMode
  );
  const [preferredEngine, setPreferredEngine] = useState<AiEngine>(
    initialLocal.preferredEngine
  );
  const [claudeModel, setClaudeModel] = useState<ClaudeModelOption>(
    initialLocal.claudeModel
  );
  const [webSearch, setWebSearch] = useState(false);
  const [codeExecution, setCodeExecution] = useState(false);

  const [projects, setProjects] = useState<Project[]>(initialLocal.projects);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [memories, setMemories] = useState<MemoryItem[]>(initialLocal.memories);
  const [customPersonas, setCustomPersonas] = useState<Persona[]>(
    initialLocal.customPersonas
  );
  const [activePersonaId, setActivePersonaId] = useState<string>('default');
  const [customPrompts, setCustomPrompts] = useState<PromptTemplate[]>(
    initialLocal.customPrompts
  );
  const [studioAssets, setStudioAssets] = useState<StudioAsset[]>(
    initialLocal.studioAssets
  );
  const [imageSeedPrompt, setImageSeedPrompt] = useState('');

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingThought, setStreamingThought] = useState('');
  const abortControllerRef = useRef<AbortController | null>(null);

  const allPersonas = [...BUILT_IN_PERSONAS, ...customPersonas];
  const allPrompts = [...BUILT_IN_PROMPTS, ...customPrompts];

  // Route sync for /privacy, /terms, and /
  useEffect(() => {
    const onPopState = () => {
      setRoutePath(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = (path: '/' | '/privacy' | '/terms' | '/admin/launch') => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoutePath(path);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  // Automatically enter app if launched in installed standalone mode
  useEffect(() => {
    if (pwa.isInstalled) {
      setHasEnteredApp(true);
    }
  }, [pwa.isInstalled]);

  // Keep guestModeActive React state synced if any studio or API client enables/clears Guest Mode
  useEffect(() => {
    const syncGuest = () => setGuestModeActive(isGuestModeActive());
    window.addEventListener(GUEST_MODE_EVENT, syncGuest);
    window.addEventListener('storage', syncGuest);
    return () => {
      window.removeEventListener(GUEST_MODE_EVENT, syncGuest);
      window.removeEventListener('storage', syncGuest);
    };
  }, []);

  // Google Maps Two-Tier Demo Key Quota listener
  useEffect(() => {
    const onQuotaExceeded = () => {
      setGmpQuotaExceeded(true);
      setGmpBannerDismissed(false);
    };
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Offline / Online listener
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Fetch server feature flags (e.g., Video Studio & Anthropic availability)
  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            videoEnabled?: boolean;
            hasAnthropicKey?: boolean;
            featureFlags?: { videoEnabled?: boolean };
          } | null
        ) => {
          if (data) {
            setVideoEnabled(Boolean(data.videoEnabled ?? data.featureFlags?.videoEnabled));
            setAnthropicConfigured(Boolean(data.hasAnthropicKey));
          }
        }
      )
      .catch(() => {
        // Keep conservative default (false) if offline
      });
  }, []);

  // Firebase Auth & connection check
  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (fbUser) {
        clearGuestSession();
        setGuestModeActive(false);
        setAuthError(null);
        setHasEnteredApp(true);
        setShowAuthGateModal(false);
        try {
          await syncUserProfileToFirestore({
            uid: fbUser.uid,
            email: fbUser.email || '',
            displayName: fbUser.displayName || 'Ghost User',
            photoUrl: fbUser.photoURL || '',
            defaultSpeedMode,
            pinEnabled,
            pinHash,
          });
          const remote = await fetchUserWorkspaceFromFirestore(fbUser.uid);
          if (remote.chats && remote.chats.length > 0) setChats(remote.chats);
          if (remote.projects && remote.projects.length > 0) setProjects(remote.projects);
          if (remote.memories && remote.memories.length > 0) setMemories(remote.memories);
          if (remote.customPersonas) setCustomPersonas(remote.customPersonas);
          if (remote.customPrompts) setCustomPrompts(remote.customPrompts);
          if (remote.studioAssets) setStudioAssets(remote.studioAssets);
        } catch {
          // Offline fallback already loaded from local workspace
        }
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist non-ghost workspace state offline
  useEffect(() => {
    saveLocalWorkspace({
      chats,
      projects,
      memories,
      customPersonas,
      customPrompts,
      studioAssets,
      defaultSpeedMode,
      preferredEngine,
      claudeModel,
      pinEnabled,
      pinHash,
    });
  }, [
    chats,
    projects,
    memories,
    customPersonas,
    customPrompts,
    studioAssets,
    defaultSpeedMode,
    preferredEngine,
    claudeModel,
    pinEnabled,
    pinHash,
  ]);

  const handleEnableGuestMode = async () => {
    enableGuestMode();
    setGuestModeActive(true);
    setHasEnteredApp(true);
    setShowAuthGateModal(false);
    setAuthError(null);
    try {
      await getOrCreateGuestToken();
    } catch {
      // Token will be fetched lazily on first request
    }
  };

  const handleExitGuestMode = () => {
    clearGuestSession();
    setGuestModeActive(false);
  };

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
      clearGuestSession();
      setGuestModeActive(false);
      setHasEnteredApp(true);
      setShowAuthGateModal(false);
    } catch (err) {
      const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      let isEmbedded = false;
      try {
        isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
      } catch {
        isEmbedded = true;
      }
      setAuthError(diagnoseFirebaseAuthError(err, hostname, ua, isEmbedded));
    } finally {
      setAuthLoading(false);
    }
  };

  const activeSession: ChatSession | null = ghostMode
    ? ghostSession
    : chats.find((c) => c.id === activeChatId) ?? null;

  const handleToggleGhostMode = () => {
    if (ghostMode) {
      // Wipe ephemeral ghost session immediately from memory
      setGhostSession(null);
      setGhostMode(false);
    } else {
      setGhostSession(null);
      setGhostMode(true);
      setScreen('home');
    }
  };

  const handleNewChat = () => {
    if (ghostMode) {
      setGhostSession(null);
    } else {
      setActiveChatId(null);
    }
    setScreen('chat');
  };

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
    setStreamingThought('');
  };

  const updateSessionState = (updated: ChatSession) => {
    if (ghostMode) {
      setGhostSession(updated);
    } else {
      setChats((prev) => {
        const exists = prev.some((c) => c.id === updated.id);
        return exists
          ? prev.map((c) => (c.id === updated.id ? updated : c))
          : [updated, ...prev];
      });
    }
  };

  const handleSendMessage = async ({
    prompt,
    attachments,
    replaceFromMessageId,
  }: {
    prompt: string;
    attachments: AttachmentItem[];
    replaceFromMessageId?: string;
  }) => {
    if (!isOnline) {
      const offlineMsg: ChatMessage = {
        id: createId('msg'),
        role: 'assistant',
        content:
          'You are currently offline. Saved chat history remains readable, and new AI requests will work once you reconnect.',
        createdAt: Date.now(),
        isError: true,
      };
      const baseMessages = activeSession?.messages ?? [];
      const newSess: ChatSession = activeSession
        ? { ...activeSession, messages: [...baseMessages, offlineMsg], updatedAt: Date.now() }
        : {
            id: createId('chat'),
            title: 'Offline Notice',
            pinned: false,
            lastMode: speedMode,
            messageCount: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            messages: [offlineMsg],
          };
      updateSessionState(newSess);
      return;
    }

    const idToken = await getFirebaseIdToken();
    if (!idToken) {
      try {
        await getOrCreateGuestToken(true);
        setGuestModeActive(true);
      } catch {
        setShowAuthGateModal(true);
        return;
      }
    }

    const now = Date.now();
    const userMsg: ChatMessage = {
      id: createId('msg'),
      role: 'user',
      content: prompt || (attachments.length > 0 ? `Attached ${attachments.length} file(s)` : ''),
      createdAt: now,
      attachments,
    };

    const assistantMsgId = createId('msg');
    const assistantPlaceholder: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      createdAt: now + 1,
    };

    let priorMessages = activeSession?.messages ?? [];
    if (replaceFromMessageId) {
      const cutIdx = priorMessages.findIndex((m) => m.id === replaceFromMessageId);
      if (cutIdx !== -1) {
        priorMessages = priorMessages.slice(0, cutIdx);
      }
    }

    const sessionId = activeSession?.id ?? createId('chat');
    const isBrandNewSession = !activeSession;
    const derivedTitle =
      activeSession?.title ||
      (prompt.trim().slice(0, 48) || attachments[0]?.name || 'New Chat');

    let workingSession: ChatSession = {
      id: sessionId,
      title: derivedTitle,
      pinned: activeSession?.pinned ?? false,
      projectId: activeProjectId || activeSession?.projectId,
      personaId: activePersonaId,
      lastMode: speedMode,
      messageCount: priorMessages.length + 2,
      createdAt: activeSession?.createdAt ?? now,
      updatedAt: now,
      messages: [...priorMessages, userMsg, assistantPlaceholder],
    };

    if (!ghostMode) {
      setActiveChatId(sessionId);
    }
    setScreen('chat');
    updateSessionState(workingSession);
    setIsStreaming(true);
    setStreamingThought('');

    // Persist user message to Firestore if signed in and not Ghost Mode
    if (!ghostMode && user) {
      if (isBrandNewSession) {
        void saveChatSessionToFirestore(user.uid, workingSession);
      }
      void saveChatMessageToFirestore(user.uid, sessionId, userMsg);
    }

    const activePersona = allPersonas.find((p) => p.id === activePersonaId);
    const activeProject = projects.find((p) => p.id === activeProjectId);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const response = await authorizedFetch('/api/chat/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
        body: JSON.stringify({
          prompt,
          speedMode,
          preferredEngine,
          claudeModel,
          webSearch,
          codeExecution,
          ghostMode,
          personaPrompt: activePersona?.systemPrompt || '',
          projectInstructions: activeProject?.instructions || '',
          memories: ghostMode ? [] : memories.map((m) => `${m.category}: ${m.content}`),
          history: priorMessages.map((m) => ({ role: m.role, content: m.content })),
          attachments: attachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            size: a.size,
            kind: a.kind,
            base64: a.base64,
            textContent: a.textContent,
          })),
        }),
      });

      if (!response.ok || !response.body) {
        const errBody = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || `Request failed (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accContent = '';
      let finalAssistantMsg: ChatMessage = { ...assistantPlaceholder };

      const patchAssistant = (patch: Partial<ChatMessage>) => {
        finalAssistantMsg = { ...finalAssistantMsg, ...patch };
        workingSession = {
          ...workingSession,
          updatedAt: Date.now(),
          messages: workingSession.messages.map((m) =>
            m.id === assistantMsgId ? finalAssistantMsg : m
          ),
        };
        updateSessionState(workingSession);
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let evtName = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) evtName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const payload = JSON.parse(dataStr);

          if (evtName === 'meta') {
            patchAssistant({
              speedMode: payload.resolvedMode,
              modelUsed: payload.modelLabel || payload.model,
            });
          } else if (evtName === 'thought') {
            setStreamingThought((prev) => prev + (payload.text || ''));
          } else if (evtName === 'delta') {
            accContent += payload.text || '';
            patchAssistant({ content: accContent });
          } else if (evtName === 'code') {
            patchAssistant({ executedCode: payload.code });
          } else if (evtName === 'codeResult') {
            patchAssistant({ executionOutput: payload.output });
          } else if (evtName === 'citations') {
            patchAssistant({ citations: payload.citations });
          } else if (evtName === 'suggestions') {
            patchAssistant({ suggestions: payload.suggestions });
          } else if (evtName === 'error') {
            accContent =
              accContent || payload.message || 'Unable to generate response right now.';
            patchAssistant({ content: accContent, isError: true });
          }
        }
      }

      if (!ghostMode && user && finalAssistantMsg.content) {
        void saveChatMessageToFirestore(user.uid, sessionId, finalAssistantMsg);
        void updateChatMetadataInFirestore(user.uid, sessionId, {
          title: workingSession.title,
          lastMode: speedMode,
          messageCount: workingSession.messages.length,
        });
      }
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setShowAuthGateModal(true);
      }
      if ((err as Error)?.name !== 'AbortError') {
        const msg =
          err instanceof Error
            ? err.message
            : 'Connection interrupted while streaming response.';
        workingSession = {
          ...workingSession,
          messages: workingSession.messages.map((m) =>
            m.id === assistantMsgId
              ? { ...m, content: m.content || msg, isError: true }
              : m
          ),
        };
        updateSessionState(workingSession);
      }
    } finally {
      setIsStreaming(false);
      setStreamingThought('');
      abortControllerRef.current = null;
    }
  };

  const handleRegenerateLast = () => {
    if (!activeSession || isStreaming) return;
    const msgs = activeSession.messages;
    const lastUserIdx = [...msgs].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) return;
    const actualIdx = msgs.length - 1 - lastUserIdx;
    const targetUser = msgs[actualIdx];
    void handleSendMessage({
      prompt: targetUser.content,
      attachments: targetUser.attachments ?? [],
      replaceFromMessageId: targetUser.id,
    });
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const hashed = await hashPin(pinAttempt);
    if (hashed === pinHash) {
      setUnlocked(true);
      setPinAttempt('');
      setPinError(false);
      triggerHaptic(10);
    } else {
      setPinError(true);
      setPinAttempt('');
    }
  };

  const updateToast = pwa.updateAvailable ? (
    <div
      role="status"
      data-testid="sw-update-toast"
      className="no-print fixed bottom-20 right-4 z-[60] flex items-center gap-3 rounded-2xl border border-violet-500/40 bg-[#14141C]/95 px-4 py-3 text-xs text-[#EDEDF5] shadow-2xl backdrop-blur-xl md:bottom-5"
    >
      <span>New version available</span>
      <button
        type="button"
        onClick={pwa.applyUpdate}
        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl ghost-gradient px-3 text-xs font-semibold text-white"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        <span>Refresh</span>
      </button>
    </div>
  ) : null;

  // Legal pages (/privacy and /terms)
  if (routePath === '/privacy' || routePath === '/terms') {
    const page = routePath === '/privacy' ? 'privacy' : 'terms';
    return (
      <>
        <LegalPage
          page={page}
          onBack={() => navigateTo('/')}
          onSwitch={(next) => navigateTo(next === 'privacy' ? '/privacy' : '/terms')}
        />
        {updateToast}
      </>
    );
  }

  // Owner-only Launch Readiness Dashboard (/admin/launch)
  if (routePath === '/admin/launch') {
    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[#0A0A0F] text-sm text-[#9A9AB0]">
              Loading Launch Readiness...
            </div>
          }
        >
          <LaunchReadinessPage
            user={user}
            onGoogleSignIn={handleGoogleSignIn}
            onSignOut={async () => {
              await signOutUser();
            }}
            authLoading={authLoading}
            authError={authError}
            onBackToApp={() => {
              setHasEnteredApp(true);
              navigateTo('/');
            }}
          />
        </Suspense>
        {updateToast}
      </>
    );
  }

  // Show PIN Lock screen if enabled and locked
  if ((hasEnteredApp || pwa.isInstalled || user) && pinEnabled && !unlocked) {
    return (
      <div className="flex app-dvh items-center justify-center bg-[#0A0A0F] px-6">
        <form
          onSubmit={handleVerifyPin}
          className="w-full max-w-xs rounded-3xl border border-[#24242F] bg-[#14141C] p-6 text-center"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ghost-gradient">
            <Lock className="h-5 w-5 text-white" />
          </div>
          <h1 className="mt-4 font-display text-xl font-bold text-[#EDEDF5]">
            Unlock @GHOST AI
          </h1>
          <p className="mt-1 text-xs text-[#9A9AB0]">Enter your 4-digit security PIN.</p>
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pinAttempt}
            onChange={(e) => setPinAttempt(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="••••"
            className="mt-4 min-h-[48px] w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] text-center font-mono text-xl tracking-[0.5em] text-[#EDEDF5]"
          />
          {pinError && (
            <p className="mt-2 text-xs text-rose-300">Incorrect PIN. Try again.</p>
          )}
          <button
            type="submit"
            disabled={pinAttempt.length !== 4}
            className="mt-4 min-h-[46px] w-full rounded-2xl ghost-gradient text-sm font-semibold text-white disabled:opacity-40"
          >
            Unlock
          </button>
        </form>
        {updateToast}
      </div>
    );
  }

  // Show Public Landing / Install Page at "/" unless launched standalone, already signed in, or opened in browser
  if (!hasEnteredApp && !pwa.isInstalled && !user) {
    return (
      <>
        <LandingPage
          installStatus={pwa.installStatus}
          isInstallable={pwa.isInstallable}
          isIOS={pwa.isIOS}
          isInAppBrowser={pwa.isInAppBrowser}
          inAppBrowserName={pwa.inAppBrowserName}
          onInstallClick={pwa.install}
          onOpenInBrowser={() => {
            void handleEnableGuestMode();
          }}
          onGoogleSignIn={handleGoogleSignIn}
          onNavigateLegal={(page) => navigateTo(page === 'privacy' ? '/privacy' : '/terms')}
          authLoading={authLoading}
          authError={authError}
        />
        {updateToast}
      </>
    );
  }

  const desktopNavItems: {
    id: AppScreen;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'home', label: 'Home & Chat', icon: Home },
    { id: 'voice', label: 'Voice Mode', icon: Mic },
    { id: 'image', label: 'Image Studio', icon: ImageIcon },
    { id: 'video', label: 'Video Studio', icon: Film },
    { id: 'music', label: 'Music Studio', icon: Music },
    { id: 'maps', label: 'Maps & Places', icon: MapPin },
    { id: 'spatial3d', label: '3D Spatial Lab', icon: Box },
    { id: 'game3d', label: 'Ghost Sentinel 3D', icon: Gamepad2 },
    { id: 'code', label: 'Code & Data Lab', icon: Code2 },
    { id: 'creator', label: 'Creator Toolkit', icon: TrendingUp },
    { id: 'contacts', label: 'Google Contacts', icon: Users },
    { id: 'history', label: 'History & Projects', icon: FolderKanban },
    { id: 'settings', label: 'Settings & Privacy', icon: Settings },
  ];

  const isChatView = screen === 'home' || screen === 'chat';
  const is3DViewport = screen === 'spatial3d' || screen === 'game3d';
  const isGameShell = screen === 'game3d';

  return (
    <div className="flex app-dvh flex-col overflow-hidden bg-[#0A0A0F] text-[#EDEDF5] md:flex-row">
      {/* Desktop Left Rail Navigation (hidden inside full-viewport Game Shell) */}
      {!isGameShell && (
        <aside className="no-print hidden w-64 shrink-0 flex-col border-r border-[#24242F] bg-[#0D0D14] md:flex">
          <div className="flex items-center gap-3 border-b border-[#24242F] px-5 py-4">
            <GhostLogo size={32} />
            <span className="font-display text-lg font-bold tracking-tight text-[#EDEDF5]">
              @GHOST AI
            </span>
          </div>

        <nav aria-label="Primary Navigation" className="flex-1 space-y-1 overflow-y-auto p-3">
          {desktopNavItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.id === 'home' ? isChatView : screen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  triggerHaptic(6);
                  setScreen(item.id);
                }}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors ${
                  active
                    ? 'ghost-gradient text-white ghost-glow'
                    : 'text-[#9A9AB0] hover:bg-[#14141C] hover:text-[#EDEDF5]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#24242F] p-4 text-xs text-[#9A9AB0] space-y-2.5">
          {pwa.isInstallable && !pwa.isInstalled && (
            <button
              type="button"
              onClick={() => void pwa.install()}
              className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border border-violet-500/40 bg-[#14141C] px-3 text-xs font-semibold text-[#EDEDF5] hover:border-cyan-400/50"
            >
              <Download className="h-3.5 w-3.5 text-cyan-400" />
              <span>Install @GHOST AI</span>
            </button>
          )}
          <div>
            <div className="truncate font-medium text-[#EDEDF5]">
              {user
                ? user.displayName || user.email
                : guestModeActive
                  ? 'Guest Mode (Local)'
                  : 'Not signed in'}
            </div>
            <div className="mt-0.5">Fast. Private. Limitless.</div>
          </div>
        </div>
      </aside>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Google Maps Demo Quota Exceeded Banner (Two-Tier Quota Defense) */}
        {gmpQuotaExceeded && !gmpBannerDismissed && (
          <div
            role="status"
            data-testid="gmp-quota-banner"
            className="no-print sticky top-0 z-50 flex items-center justify-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-xs text-amber-900 shadow-sm md:text-sm"
          >
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-amber-950 underline hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
            <button
              type="button"
              aria-label="Dismiss quota warning"
              onClick={() => setGmpBannerDismissed(true)}
              className="rounded-md p-1 text-amber-900 hover:bg-amber-200/60"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Compact Mobile Top Bar (52px + safe-area, hidden in Game Shell) */}
        {!isGameShell && (
          <header className="no-print flex min-h-[52px] shrink-0 items-center justify-between border-b border-[#24242F] bg-[#0A0A0F]/95 px-4 pt-safe md:hidden">
            <button
              type="button"
              onClick={() => setScreen('home')}
              className="flex items-center gap-2"
            >
              <GhostLogo size={26} glow={false} />
              <span className="font-display text-base font-bold text-[#EDEDF5]">@GHOST AI</span>
            </button>
            <button
              type="button"
              onClick={() => setScreen('settings')}
              aria-label="Open Settings"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#9A9AB0] hover:text-white"
            >
              <Settings className="h-5 w-5" />
            </button>
          </header>
        )}

        {/* Offline Banner */}
        {!isOnline && (
          <div
            role="status"
            className="no-print flex items-center justify-center gap-2 border-b border-amber-500/40 bg-amber-950/40 px-4 py-2 text-xs text-amber-200"
          >
            <WifiOff className="h-3.5 w-3.5" />
            <span>Offline mode — saved chat history remains readable.</span>
          </div>
        )}

        {/* Active Screen */}
        <main
          className={`min-h-0 flex-1 ${
            isChatView || is3DViewport ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {isChatView ? (
            <ChatWorkspace
              session={activeSession}
              ghostMode={ghostMode}
              onToggleGhostMode={handleToggleGhostMode}
              speedMode={speedMode}
              onChangeSpeedMode={setSpeedMode}
              preferredEngine={preferredEngine}
              claudeModel={claudeModel}
              onChangeEnginePreset={(nextEngine, nextModel) => {
                setPreferredEngine(nextEngine);
                setClaudeModel(nextModel);
              }}
              webSearch={webSearch}
              onToggleWebSearch={() => setWebSearch((w) => !w)}
              codeExecution={codeExecution}
              onToggleCodeExecution={() => setCodeExecution((c) => !c)}
              personas={allPersonas}
              activePersonaId={activePersonaId}
              onSelectPersona={setActivePersonaId}
              projects={projects}
              activeProjectId={activeProjectId}
              onSelectProject={setActiveProjectId}
              promptTemplates={allPrompts}
              memories={memories.map((m) => m.content)}
              onNavigate={(target) => setScreen(target)}
              onNewChat={handleNewChat}
              onSendMessage={handleSendMessage}
              onStopStreaming={handleStopStreaming}
              onRegenerateLast={handleRegenerateLast}
              isStreaming={isStreaming}
              streamingThought={streamingThought}
            />
          ) : (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center p-8 text-sm text-[#9A9AB0]">
                  Loading studio...
                </div>
              }
            >
              {screen === 'voice' && (
                <VoiceStudio onRequireAuth={() => setShowAuthGateModal(true)} />
              )}
              {screen === 'image' && (
                <ImageStudio
                  initialPrompt={imageSeedPrompt}
                  savedAssets={studioAssets}
                  onSaveAsset={(asset) => setStudioAssets((prev) => [asset, ...prev])}
                  onRequireAuth={() => setShowAuthGateModal(true)}
                />
              )}
              {screen === 'video' && (
                <VideoStudio
                  videoEnabled={videoEnabled}
                  onRequireAuth={() => setShowAuthGateModal(true)}
                />
              )}
              {screen === 'music' && (
                <MusicStudio
                  isSignedIn={Boolean(user)}
                  onRequireAuth={() => setShowAuthGateModal(true)}
                />
              )}
              {screen === 'maps' && (
                <MapsExplorer
                  isSignedIn={Boolean(user)}
                  onRequireAuth={() => setShowAuthGateModal(true)}
                />
              )}
              {screen === 'spatial3d' && <SpatialStudio3D />}
              {screen === 'game3d' && (
                <GhostGame3D
                  isSignedIn={Boolean(user)}
                  userDisplayName={user?.displayName || undefined}
                  initialAutostart={initialAutostart && initialScreenParam === 'game3d'}
                  onExitToApp={() => setScreen('home')}
                />
              )}
              {screen === 'code' && (
                <CodeDataLab onRequireAuth={() => setShowAuthGateModal(true)} />
              )}
              {screen === 'creator' && (
                <CreatorToolkit
                  onSendToImageStudio={(promptText) => {
                    setImageSeedPrompt(promptText);
                    setScreen('image');
                  }}
                  onRequireAuth={() => setShowAuthGateModal(true)}
                />
              )}
              {screen === 'contacts' && (
                <ContactsView
                  user={user}
                  onGoogleSignIn={handleGoogleSignIn}
                  authLoading={authLoading}
                  authError={authError}
                  onAskGhostWithContact={(summaryPrompt) => {
                    setScreen('chat');
                    void handleSendMessage({ prompt: summaryPrompt, attachments: [] });
                  }}
                />
              )}
              {screen === 'history' && (
                <HistoryProjectsView
                  chats={chats}
                  activeChatId={activeChatId}
                  onSelectChat={(id) => {
                    setGhostMode(false);
                    setActiveChatId(id);
                    setScreen('chat');
                  }}
                  onTogglePinChat={(id) => {
                    setChats((prev) =>
                      prev.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c))
                    );
                    const target = chats.find((c) => c.id === id);
                    if (user && target) {
                      void updateChatMetadataInFirestore(user.uid, id, {
                        pinned: !target.pinned,
                      });
                    }
                  }}
                  onRenameChat={(id, title) => {
                    setChats((prev) =>
                      prev.map((c) => (c.id === id ? { ...c, title } : c))
                    );
                    if (user) {
                      void updateChatMetadataInFirestore(user.uid, id, { title });
                    }
                  }}
                  onDeleteChat={(id) => {
                    setChats((prev) => prev.filter((c) => c.id !== id));
                    if (activeChatId === id) setActiveChatId(null);
                    if (user) void deleteChatFromFirestore(user.uid, id);
                  }}
                  projects={projects}
                  activeProjectId={activeProjectId}
                  onSelectProject={setActiveProjectId}
                  onCreateProject={(p) => {
                    const proj: Project = {
                      id: createId('proj'),
                      ...p,
                      createdAt: Date.now(),
                      updatedAt: Date.now(),
                    };
                    setProjects((prev) => [proj, ...prev]);
                    if (user) void upsertProjectToFirestore(user.uid, proj);
                  }}
                  onDeleteProject={(id) => {
                    setProjects((prev) => prev.filter((p) => p.id !== id));
                    if (activeProjectId === id) setActiveProjectId('');
                    if (user) void deleteProjectFromFirestore(user.uid, id);
                  }}
                  personas={allPersonas}
                  activePersonaId={activePersonaId}
                  onSelectPersona={setActivePersonaId}
                  onCreatePersona={(p) => {
                    const persona: Persona = {
                      id: createId('per'),
                      ...p,
                      createdAt: Date.now(),
                    };
                    setCustomPersonas((prev) => [persona, ...prev]);
                    if (user) void savePersonaToFirestore(user.uid, persona);
                  }}
                  promptTemplates={allPrompts}
                  onCreatePromptTemplate={(t) => {
                    const tpl: PromptTemplate = {
                      id: createId('tpl'),
                      ...t,
                      createdAt: Date.now(),
                    };
                    setCustomPrompts((prev) => [tpl, ...prev]);
                  }}
                  onUsePromptTemplate={(body) => {
                    setScreen('chat');
                    void handleSendMessage({ prompt: body, attachments: [] });
                  }}
                />
              )}
              {screen === 'settings' && (
                <SettingsPrivacyView
                  user={user}
                  guestModeActive={guestModeActive}
                  onEnableGuestMode={handleEnableGuestMode}
                  onExitGuestMode={handleExitGuestMode}
                  onGoogleSignIn={handleGoogleSignIn}
                  onSignOut={async () => {
                    await signOutUser();
                    setGuestModeActive(false);
                  }}
                  authLoading={authLoading}
                  authError={authError}
                  videoEnabled={videoEnabled}
                  defaultSpeedMode={defaultSpeedMode}
                  onChangeDefaultSpeedMode={(m) => {
                    setDefaultSpeedMode(m);
                    setSpeedMode(m);
                  }}
                  preferredEngine={preferredEngine}
                  onChangePreferredEngine={setPreferredEngine}
                  claudeModel={claudeModel}
                  onChangeClaudeModel={setClaudeModel}
                  anthropicConfigured={anthropicConfigured}
                  memories={memories}
                  onAddMemory={(m) => {
                    const item: MemoryItem = {
                      id: createId('mem'),
                      ...m,
                      createdAt: Date.now(),
                      updatedAt: Date.now(),
                    };
                    setMemories((prev) => [item, ...prev]);
                    if (user) void upsertMemoryToFirestore(user.uid, item);
                  }}
                  onDeleteMemory={(id) => {
                    setMemories((prev) => prev.filter((m) => m.id !== id));
                    if (user) void deleteMemoryFromFirestore(user.uid, id);
                  }}
                  pinEnabled={pinEnabled}
                  onConfigurePin={(enabled, hash) => {
                    setPinEnabled(enabled);
                    setPinHash(hash);
                    setUnlocked(true);
                  }}
                  onExportAllData={() => {
                    downloadTextFile(
                      'ghost-ai-backup.json',
                      JSON.stringify(
                        {
                          exportedAt: new Date().toISOString(),
                          chats,
                          projects,
                          memories,
                          customPersonas,
                          customPrompts,
                        },
                        null,
                        2
                      ),
                      'application/json'
                    );
                  }}
                  onDeleteAllData={async () => {
                    if (user) {
                      await deleteAllFirestoreDataForUser(user.uid);
                    }
                    clearLocalWorkspace();
                    setChats([]);
                    setActiveChatId(null);
                    setGhostSession(null);
                    setProjects([]);
                    setMemories([]);
                    setCustomPersonas([]);
                    setCustomPrompts([]);
                    setStudioAssets([]);
                  }}
                  installStatus={pwa.installStatus}
                  onInstallApp={pwa.install}
                  onNavigateLegal={(page) =>
                    navigateTo(page === 'privacy' ? '/privacy' : '/terms')
                  }
                  onNavigateAdminLaunch={() => navigateTo('/admin/launch')}
                />
              )}
            </Suspense>
          )}
        </main>

        {/* Mobile Bottom Navigation Bar (60px, 4 thumb-reachable tabs, hidden in Game Shell) */}
        {!isGameShell && (
          <nav
            aria-label="Mobile Navigation"
            className="no-print grid h-[60px] shrink-0 grid-cols-4 border-t border-[#24242F] bg-[#0D0D14]/95 pb-safe backdrop-blur-md md:hidden"
          >
            <button
              type="button"
              onClick={() => {
                triggerHaptic(6);
                setScreen('home');
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                isChatView ? 'text-cyan-300' : 'text-[#9A9AB0]'
              }`}
            >
              <Home className="h-5 w-5" />
              <span>Home</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(6);
                setShowStudiosSheet(true);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                [
                  'voice',
                  'image',
                  'video',
                  'music',
                  'maps',
                  'spatial3d',
                  'game3d',
                  'code',
                  'creator',
                  'contacts',
                ].includes(screen)
                  ? 'text-cyan-300'
                  : 'text-[#9A9AB0]'
              }`}
            >
              <Layers className="h-5 w-5" />
              <span>Studios</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(6);
                setScreen('history');
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                screen === 'history' ? 'text-cyan-300' : 'text-[#9A9AB0]'
              }`}
            >
              <History className="h-5 w-5" />
              <span>History</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(6);
                setScreen('settings');
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                screen === 'settings' ? 'text-cyan-300' : 'text-[#9A9AB0]'
              }`}
            >
              <Settings className="h-5 w-5" />
              <span>Settings</span>
            </button>
          </nav>
        )}
      </div>

      {/* Glass-Style Mobile Studios Bottom Sheet */}
      {showStudiosSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Studios Menu"
          className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-sm md:hidden"
          onClick={() => setShowStudiosSheet(false)}
        >
          <div
            className="max-h-[82vh] w-full overflow-y-auto rounded-t-3xl border-t border-[#24242F] bg-[#14141C]/95 p-5 pb-8 backdrop-blur-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-[#24242F]" />
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                AI Studios & Labs
              </h2>
              <button
                type="button"
                onClick={() => setShowStudiosSheet(false)}
                aria-label="Close studios menu"
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#9A9AB0]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              {(
                [
                  { id: 'voice', label: 'Voice Mode', sub: 'Live & Transcribe', icon: Mic },
                  { id: 'image', label: 'Image Studio', sub: 'Create & edit', icon: ImageIcon },
                  {
                    id: 'video',
                    label: 'Video Studio',
                    sub: videoEnabled ? 'Veo + Storyboard' : 'Motion storyboard',
                    icon: Film,
                  },
                  { id: 'music', label: 'Music Studio', sub: 'AI synth & WAV', icon: Music },
                  { id: 'maps', label: 'Maps & Places', sub: 'Explore & routes', icon: MapPin },
                  { id: 'spatial3d', label: '3D Spatial Lab', sub: 'Inspect 3D core', icon: Box },
                  { id: 'game3d', label: 'Ghost Sentinel 3D', sub: '3D arena game', icon: Gamepad2 },
                  { id: 'code', label: 'Code & Data', sub: 'Python + CSV charts', icon: Code2 },
                  {
                    id: 'creator',
                    label: 'Creator Toolkit',
                    sub: 'YouTube SEO & hooks',
                    icon: TrendingUp,
                  },
                  {
                    id: 'contacts',
                    label: 'Google Contacts',
                    sub: 'Browse & manage people',
                    icon: Users,
                  },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic(8);
                      setScreen(item.id);
                      setShowStudiosSheet(false);
                    }}
                    className="flex min-h-[68px] items-center gap-3 rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-left hover:border-violet-500/40"
                  >
                    <Icon className="h-5 w-5 shrink-0 text-cyan-400" />
                    <div>
                      <div className="text-xs font-semibold text-[#EDEDF5]">{item.label}</div>
                      <div className="text-[11px] text-[#9A9AB0]">{item.sub}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Guest Mode or Google Sign-In Modal */}
      {showAuthGateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-gate-title"
          data-testid="auth-gate-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm"
          onClick={() => setShowAuthGateModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-[#24242F] bg-[#14141C] p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto flex justify-center">
              <GhostLogo size={48} glow />
            </div>
            <h2
              id="auth-gate-title"
              className="mt-4 font-display text-xl font-bold text-[#EDEDF5]"
            >
              Start Chatting with @GHOST AI
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#9A9AB0]">
              Continue immediately in Guest Mode without Google, or sign in with Google to sync chats across devices and unlock higher daily quotas.
            </p>
            <SignInDiagnostics diagnosis={authError} className="mt-3" />
            <div className="mt-5 space-y-2.5">
              <button
                type="button"
                data-testid="continue-as-guest-btn"
                onClick={() => void handleEnableGuestMode()}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl ghost-gradient text-sm font-semibold text-white ghost-glow"
              >
                <span>Continue without Google (Guest Mode)</span>
              </button>
              <button
                type="button"
                disabled={authLoading}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-[#24242F] bg-[#1A1A24] text-sm font-semibold text-[#EDEDF5] hover:border-cyan-400/50 disabled:opacity-50"
              >
                <LogIn className="h-4 w-4 text-cyan-400" />
                <span>{authLoading ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAuthGateModal(false)}
                className="min-h-[40px] w-full rounded-2xl border border-transparent text-xs font-medium text-[#9A9AB0] hover:text-[#EDEDF5]"
              >
                Continue browsing
              </button>
            </div>
          </div>
        </div>
      )}

      {updateToast}
    </div>
  );
}
