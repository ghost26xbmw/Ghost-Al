import https from 'node:https';
import type { SpeedMode } from '../src/types/ghost.ts';
import { computeBackoffMs, sanitizeControlChars } from '../src/utils/modelRouter.ts';

export type AiEngine = 'gemini' | 'claude';

export const CLAUDE_FAST_MODEL = 'claude-haiku-5-5';
const rawDeepModel = process.env.ANTHROPIC_DEEP_MODEL?.trim() ?? '';
export const CLAUDE_DEEP_MODEL = rawDeepModel.startsWith('claude-')
  ? rawDeepModel
  : 'claude-sonnet-4-5';

const rawMythosModel = process.env.ANTHROPIC_MYTHOS_MODEL?.trim() ?? '';
export const CLAUDE_MYTHOS_MODEL = rawMythosModel.startsWith('claude-')
  ? rawMythosModel
  : 'claude-mythos-5-2';

const rawFableModel = process.env.ANTHROPIC_FABLE_MODEL?.trim() ?? '';
export const CLAUDE_FABLE_MODEL =
  rawFableModel.startsWith('claude-') || rawFableModel.startsWith('fable-')
    ? rawFableModel
    : 'claude-fable-5-2';

export interface ClaudeModelPreset {
  id: string;
  label: string;
  apiModel: string;
}

export const CLAUDE_MODEL_PRESETS: ClaudeModelPreset[] = [
  { id: CLAUDE_FAST_MODEL, label: 'claude-haiku-5-5', apiModel: CLAUDE_FAST_MODEL },
  { id: 'claude-mythos-5-2', label: 'claude-Mythos 5.2', apiModel: CLAUDE_MYTHOS_MODEL },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', apiModel: CLAUDE_FABLE_MODEL },
  { id: CLAUDE_DEEP_MODEL, label: CLAUDE_DEEP_MODEL, apiModel: CLAUDE_DEEP_MODEL },
];

// Persistent keep-alive agent for outbound HTTPS proxy calls
export const outboundKeepAliveAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 24,
  maxFreeSockets: 8,
});

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Intelligently truncates chat history so redundant tokens are never sent:
 * preserves the most recent turns first within both a turn cap and char budget.
 */
export function trimConversationHistory(
  history: ConversationTurn[],
  options: { maxTurns?: number; maxTotalChars?: number; maxPerTurnChars?: number } = {}
): ConversationTurn[] {
  const maxTurns = options.maxTurns ?? 12;
  const maxTotalChars = options.maxTotalChars ?? 12_000;
  const maxPerTurnChars = options.maxPerTurnChars ?? 3_200;

  const cleaned = history
    .filter((m) => typeof m?.content === 'string' && m.content.trim().length > 0)
    .map((m) => {
      const text = sanitizeControlChars(m.content).trim();
      const bounded =
        text.length > maxPerTurnChars
          ? `${text.slice(0, maxPerTurnChars - 3).trimEnd()}...`
          : text;
      return {
        role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: bounded,
      };
    });

  const recent = cleaned.slice(-maxTurns);
  const selectedReverse: ConversationTurn[] = [];
  let charBudget = 0;

  for (let i = recent.length - 1; i >= 0; i--) {
    const turn = recent[i];
    if (charBudget + turn.content.length > maxTotalChars && selectedReverse.length > 0) {
      break;
    }
    selectedReverse.push(turn);
    charBudget += turn.content.length;
  }

  const ordered = selectedReverse.reverse();
  // Ensure history starts with a user turn when possible
  while (ordered.length > 0 && ordered[0].role === 'assistant') {
    ordered.shift();
  }
  return ordered;
}

export function resolvePreferredEngine(raw: unknown): AiEngine {
  return raw === 'claude' ? 'claude' : 'gemini';
}

export function resolveRequestedClaudeModel(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[\s._]+/g, '-');
  if (!normalized || normalized === 'auto') return undefined;

  if (normalized === 'claude-haiku-5-5' || normalized === 'haiku-5-5') {
    return CLAUDE_FAST_MODEL;
  }
  if (normalized === 'claude-mythos-5-2' || normalized === 'mythos-5-2') {
    return CLAUDE_MYTHOS_MODEL;
  }
  if (
    normalized === 'claude-fable-5-2' ||
    normalized === 'fable-5-2'
  ) {
    return CLAUDE_FABLE_MODEL;
  }
  if (normalized === 'claude-sonnet-4-5' || normalized === 'sonnet-4-5' || normalized === CLAUDE_DEEP_MODEL) {
    return CLAUDE_DEEP_MODEL;
  }
  return undefined;
}

export function getClaudeDisplayLabel(modelId: string): string {
  if (modelId === CLAUDE_MYTHOS_MODEL || modelId === 'claude-mythos-5-2') {
    return 'claude-Mythos 5.2';
  }
  if (modelId === CLAUDE_FABLE_MODEL || modelId === 'claude-fable-5-2') {
    return 'Fable 5.2';
  }
  return modelId;
}

export function resolveClaudeModel(
  requestedMode: SpeedMode,
  promptLength = 0,
  requestedModel?: unknown
): string {
  const explicit = resolveRequestedClaudeModel(requestedModel);
  if (explicit) return explicit;
  if (requestedMode === 'deep') return CLAUDE_DEEP_MODEL;
  if (requestedMode === 'auto' && promptLength > 320) return CLAUDE_DEEP_MODEL;
  return CLAUDE_FAST_MODEL;
}

export function isAnthropicConfigured(): boolean {
  const key = process.env.ANTHROPIC_API_KEY?.trim() ?? '';
  return key.startsWith('sk-ant-') && key.length >= 20;
}

export interface ClaudeStreamParams {
  apiKey?: string;
  model: string;
  systemInstruction: string;
  history: ConversationTurn[];
  prompt: string;
  maxTokens?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  onDelta: (text: string) => void;
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 529;
}

export async function streamAnthropicClaude(params: ClaudeStreamParams): Promise<string> {
  const apiKey = (params.apiKey ?? process.env.ANTHROPIC_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured on the server.');
  }

  const fetchImpl = params.fetchFn ?? fetch;
  const timeoutMs = params.timeoutMs ?? 45_000;
  const messages = [
    ...params.history.map((h) => ({
      role: h.role,
      content: h.content,
    })),
    {
      role: 'user' as const,
      content: params.prompt,
    },
  ];

  const payload = JSON.stringify({
    model: params.model,
    max_tokens: params.maxTokens ?? 2048,
    stream: true,
    system: params.systemInstruction,
    messages,
  });

  let lastError: unknown;
  for (let attempt = 0; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let emittedAnyDelta = false;

    try {
      const resp = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          Connection: 'keep-alive',
        },
        body: payload,
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        const errText = await resp.text().catch(() => '');
        const err = new Error(`Anthropic API error (${resp.status}): ${errText.slice(0, 200)}`);
        if (isTransientStatus(resp.status) && attempt < 2) {
          lastError = err;
          await new Promise((r) => setTimeout(r, computeBackoffMs(attempt, 350, 2000)));
          continue;
        }
        throw err;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          let eventType = '';
          let dataLine = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (!dataLine || dataLine === '[DONE]') continue;

          try {
            const parsed = JSON.parse(dataLine) as {
              type?: string;
              delta?: { type?: string; text?: string };
              error?: { message?: string };
            };
            const effectiveType = eventType || parsed.type || '';
            if (
              effectiveType === 'content_block_delta' &&
              parsed.delta?.type === 'text_delta' &&
              typeof parsed.delta.text === 'string' &&
              parsed.delta.text.length > 0
            ) {
              emittedAnyDelta = true;
              fullText += parsed.delta.text;
              params.onDelta(parsed.delta.text);
            } else if (effectiveType === 'error') {
              throw new Error(parsed.error?.message || 'Anthropic stream failed.');
            }
          } catch (parseErr) {
            if (eventType === 'error') throw parseErr;
          }
        }
      }

      return fullText;
    } catch (err) {
      lastError = err;
      if (emittedAnyDelta || attempt === 2) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, computeBackoffMs(attempt, 350, 2000)));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}
