export type SpeedMode = 'fast' | 'deep' | 'auto';
export type ResolvedModelMode = 'fast' | 'deep';
export type AiEngine = 'gemini' | 'claude';
export type ClaudeModelOption =
  | 'auto'
  | 'claude-haiku-5-5'
  | 'claude-mythos-5-2'
  | 'claude-fable-5-2'
  | 'claude-sonnet-4-5';

export const CLAUDE_MODEL_OPTIONS: Array<{
  id: ClaudeModelOption;
  label: string;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Auto (Haiku 5.5 / Sonnet 4.5)',
    description: 'Uses claude-haiku-5-5 for fast turns and deep model for complex prompts.',
  },
  {
    id: 'claude-haiku-5-5',
    label: 'claude-haiku-5-5',
    description: 'Low-latency streaming default.',
  },
  {
    id: 'claude-mythos-5-2',
    label: 'claude-Mythos 5.2',
    description: 'Mythos 5.2 Claude model preset.',
  },
  {
    id: 'claude-fable-5-2',
    label: 'Fable 5.2',
    description: 'Fable 5.2 creative & narrative model preset.',
  },
  {
    id: 'claude-sonnet-4-5',
    label: 'claude-sonnet-4-5',
    description: 'Deep analysis and long-context reasoning.',
  },
];

export type AppScreen =
  | 'home'
  | 'chat'
  | 'voice'
  | 'image'
  | 'video'
  | 'music'
  | 'maps'
  | 'spatial3d'
  | 'game3d'
  | 'code'
  | 'creator'
  | 'contacts'
  | 'history'
  | 'settings';

export interface Citation {
  title: string;
  uri: string;
}

export interface AttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'pdf' | 'audio' | 'csv' | 'text';
  base64?: string;
  textContent?: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  speedMode?: ResolvedModelMode;
  modelUsed?: string;
  reasoningSummary?: string;
  executedCode?: string;
  executionOutput?: string;
  citations?: Citation[];
  suggestions?: string[];
  attachments?: AttachmentItem[];
  isError?: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  pinned: boolean;
  projectId?: string;
  personaId?: string;
  lastMode: SpeedMode;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface Project {
  id: string;
  name: string;
  description: string;
  instructions: string;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryItem {
  id: string;
  category: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface Persona {
  id: string;
  name: string;
  role: string;
  systemPrompt: string;
  isBuiltIn?: boolean;
  createdAt: number;
}

export interface PromptTemplate {
  id: string;
  title: string;
  category: string;
  body: string;
  isBuiltIn?: boolean;
  createdAt: number;
}

export interface StudioAsset {
  id: string;
  kind: 'image' | 'video' | 'creator';
  title: string;
  prompt: string;
  aspectRatio?: string;
  style?: string;
  summary?: string;
  mediaDataUrl?: string;
  svgMarkup?: string;
  createdAt: number;
}

export interface VideoJob {
  id: string;
  prompt: string;
  aspectRatio: string;
  duration: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progress: number;
  mode: 'storyboard' | 'veo';
  storyboard?: StoryboardScene[];
  videoUrl?: string;
  error?: string;
  createdAt: number;
}

export interface StoryboardScene {
  sceneNumber: number;
  durationSec: number;
  visualPrompt: string;
  cameraMotion: string;
  transition: string;
  palette: [string, string];
}

export interface CreatorAnalysisResult {
  titles: { text: string; hookAngle: string; score: number }[];
  description: string;
  tags: string[];
  keywordMetrics: {
    keyword: string;
    searchIntent: string;
    competitionLevel: string;
    seoScore: number;
  }[];
  thumbnailConcepts: {
    headline: string;
    visualComposition: string;
    colorContrast: string;
  }[];
  scriptHook: string;
  scriptOutline: string[];
  contentCalendar: {
    day: string;
    format: string;
    topic: string;
    goal: string;
  }[];
  citations: Citation[];
}
