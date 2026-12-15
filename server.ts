import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import compression from 'compression';
import express, { type Request, type Response } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { Modality, type LiveServerMessage, type Part } from '@google/genai';
import {
  BASE_GHOST_SYSTEM_INSTRUCTION,
  GHOST_SAFETY_SETTINGS,
  Type,
  formatGeminiError,
  getGeminiClient,
  mapThinkingLevel,
  withRetry,
} from './server/gemini.ts';
import {
  isGuestModeEnabled,
  issueGuestToken,
  requireAuthOrGuest,
  requireFirebaseAuth,
  verifyApiOrGuestToken,
} from './server/auth.ts';
import {
  CLAUDE_MODEL_PRESETS,
  getClaudeDisplayLabel,
  isAnthropicConfigured,
  resolveClaudeModel,
  resolvePreferredEngine,
  resolveRequestedClaudeModel,
  streamAnthropicClaude,
  trimConversationHistory,
} from './server/aiEngines.ts';
import {
  checkAndConsumeGlobalCap,
  checkAndConsumeQuota,
  getKillSwitchReason,
  getQuotaSummary,
  GLOBAL_CAPACITY_MESSAGE,
  isVideoStudioDisabled,
  isVideoStudioEnabled,
  type QuotaBucket,
} from './server/quotas.ts';
import {
  buildAndroidAssetLinksPayload,
  checkUserAndIpRateLimit,
  corsSameOriginMiddleware,
  extractValidHostCandidate,
  getCachedValue,
  getClientIp,
  httpsRedirectMiddleware,
  isAllowedOrigin,
  rateLimitMiddleware,
  sanitizeServerText,
  securityHeadersMiddleware,
  setCachedValue,
} from './server/security.ts';
import {
  isOwnerAuthorized,
  requireOwnerAccess,
  runLaunchReadinessReport,
} from './server/adminLaunch.ts';
import {
  MAX_PROMPT_CHARS,
  resolveSpeedMode,
  validateAttachmentMeta,
  wrapUntrustedDocument,
} from './src/utils/modelRouter.ts';
import { clampComposition } from './src/utils/musicSynth.ts';
import { requireSqlAuth } from './src/middleware/auth.ts';
import { isSqlConfigured } from './src/db/index.ts';
import {
  deleteUserSavedPlace,
  deleteUserStudioCreation,
  listTopGameScores,
  listUserSavedPlaces,
  listUserStudioCreations,
  recordUserGameScore,
  saveUserStudioCreation,
  upsertUserSavedPlace,
} from './src/db/workspaceStore.ts';
import type { Citation, SpeedMode } from './src/types/ghost.ts';

const PORT = Number(process.env.PORT) || 3000;

interface IncomingAttachment {
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'pdf' | 'audio' | 'csv' | 'text';
  base64?: string;
  textContent?: string;
}

interface IncomingHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

function buildPartsForMessage(prompt: string, attachments: IncomingAttachment[] = []): Part[] {
  const parts: Part[] = [];
  for (const att of attachments.slice(0, 5)) {
    const check = validateAttachmentMeta({
      name: att.name,
      mimeType: att.mimeType,
      size: att.size,
    });
    if (!check.valid) continue;

    if (att.textContent) {
      parts.push({ text: wrapUntrustedDocument(att.name, att.textContent) });
    } else if (att.base64) {
      const cleanBase64 = att.base64.includes(',') ? att.base64.split(',')[1] : att.base64;
      parts.push({
        inlineData: {
          mimeType: att.mimeType,
          data: cleanBase64,
        },
      });
    }
  }
  if (prompt) {
    parts.push({ text: prompt });
  }
  return parts;
}

async function enforceKillSwitchAndQuota(
  req: Request,
  res: Response,
  bucket: QuotaBucket
): Promise<boolean> {
  const killReason = getKillSwitchReason(bucket);
  if (killReason) {
    res.status(503).json({ error: killReason, killSwitch: true });
    return false;
  }

  const uid = req.ghostUser?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Start Guest Mode or sign in with Google to use @GHOST AI.', authRequired: true });
    return false;
  }
  const isGuest = Boolean(req.ghostUser?.isGuest);

  const globalCap = await checkAndConsumeGlobalCap(bucket);
  res.setHeader('X-Global-Quota-Limit', String(globalCap.limit));
  res.setHeader('X-Global-Quota-Remaining', String(globalCap.remaining));
  if (!globalCap.allowed) {
    res.status(503).json({
      error: GLOBAL_CAPACITY_MESSAGE,
      globalCapExceeded: true,
    });
    return false;
  }

  const quota = await checkAndConsumeQuota(uid, bucket, req.rawFirebaseToken, Date.now(), isGuest);
  res.setHeader('X-Quota-Limit', String(quota.limit));
  res.setHeader('X-Quota-Remaining', String(quota.remaining));
  res.setHeader('X-Quota-Store', quota.storeBackend);
  if (!quota.allowed) {
    res.status(429).json({
      error: isGuest
        ? `Daily guest ${bucket} limit reached (${quota.limit}/day). Sign in with Google for higher limits, or wait until ${quota.resetAtIso}.`
        : `Daily ${bucket} quota reached (${quota.limit}/day). Resets at ${quota.resetAtIso}.`,
      quotaExceeded: true,
      isGuest,
    });
    return false;
  }
  return true;
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', true);
  app.disable('x-powered-by');

  app.use(httpsRedirectMiddleware);
  app.use(securityHeadersMiddleware);
  app.use(
    compression({
      filter: (req, res) => {
        if (req.path === '/api/chat/stream') return false;
        return compression.filter(req, res);
      },
    })
  );

  // Serve sw.js and manifest.webmanifest explicitly with Cache-Control: no-cache in all environments
  const staticRoot = isProd
    ? path.resolve(process.cwd(), 'dist')
    : path.resolve(process.cwd(), 'public');

  app.get('/sw.js', (_req, res) => {
    const swFile = path.join(staticRoot, 'sw.js');
    if (!fs.existsSync(swFile)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.sendFile(swFile);
  });

  app.get('/manifest.webmanifest', (_req, res) => {
    const manifestFile = path.join(staticRoot, 'manifest.webmanifest');
    if (!fs.existsSync(manifestFile)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.sendFile(manifestFile);
  });

  app.get('/.well-known/assetlinks.json', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json(buildAndroidAssetLinksPayload());
  });

  app.get('/downloads/ghost-ai.apk', (_req, res) => {
    const apkPath = path.resolve(
      process.cwd(),
      'android/app/build/outputs/apk/debug/app-debug.apk'
    );
    if (!fs.existsSync(apkPath)) {
      res.status(404).json({ error: 'APK has not been built on this server yet.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.download(apkPath, 'ghost-ai.apk');
  });

  // Public Health Endpoints (never expose secrets or user data)
  const healthPayload = () => ({
    ok: true,
    status: 'healthy',
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    hasAnthropicKey: isAnthropicConfigured(),
    claudeModels: CLAUDE_MODEL_PRESETS.map(({ id, label }) => ({ id, label })),
    killSwitchActive: process.env.GHOST_KILL_SWITCH === 'true',
    videoEnabled: isVideoStudioEnabled(),
    featureFlags: {
      videoEnabled: isVideoStudioEnabled(),
    },
    timestamp: Date.now(),
  });
  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(healthPayload());
  });

  // Strict same-origin CORS and JSON size limit on all /api routes
  app.use('/api', corsSameOriginMiddleware);
  app.use('/api', express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(healthPayload());
  });

  // Guest Session Token Issuance (no Google Sign-In required; strictly IP-HMAC scoped & rate-limited)
  app.post('/api/auth/guest', rateLimitMiddleware, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isGuestModeEnabled()) {
      res.status(403).json({ error: 'Guest mode is disabled by the administrator.' });
      return;
    }
    try {
      const issued = await issueGuestToken(getClientIp(req));
      res.json({
        token: issued.token,
        uid: issued.uid,
        expiresAtIso: issued.expiresAtIso,
        isGuest: true,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to start guest session.',
      });
    }
  });

  // Authenticated or Guest Usage & Quota Summary
  app.get('/api/usage', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    const uid = req.ghostUser!.uid;
    const isGuest = Boolean(req.ghostUser?.isGuest);
    const summary = await getQuotaSummary(uid, req.rawFirebaseToken, Date.now(), isGuest);
    const ownerCheck = isOwnerAuthorized(req.ghostUser, process.env.OWNER_EMAILS);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      storeBackend: summary.storeBackend,
      quotas: summary.quotas,
      isGuest,
      isOwner: ownerCheck.allowed,
      videoEnabled: isVideoStudioEnabled(),
      killSwitches: {
        global: process.env.GHOST_KILL_SWITCH === 'true',
        image: process.env.DISABLE_IMAGE_STUDIO === 'true',
        video: isVideoStudioDisabled(),
        voice: process.env.DISABLE_VOICE_MODE === 'true',
      },
    });
  });

  // Owner-only Launch Readiness Dashboard API (verified Firebase ID token + email_verified + OWNER_EMAILS + rate-limited)
  app.get('/api/admin/launch-readiness', requireFirebaseAuth, rateLimitMiddleware, requireOwnerAccess, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const report = await runLaunchReadinessReport({ req, port: PORT });
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to evaluate launch readiness checks.',
      });
    }
  });

  // Streaming Chat Endpoint (SSE)
  app.post('/api/chat/stream', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'chat'))) return;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const body = req.body ?? {};
      const prompt = sanitizeServerText(body.prompt, MAX_PROMPT_CHARS);
      const requestedMode: SpeedMode =
        body.speedMode === 'deep' || body.speedMode === 'auto' ? body.speedMode : 'fast';
      const webSearch = Boolean(body.webSearch);
      const codeExecution = Boolean(body.codeExecution);
      const personaPrompt = sanitizeServerText(body.personaPrompt, 4000);
      const projectInstructions = sanitizeServerText(body.projectInstructions, 4000);
      const memories: string[] = Array.isArray(body.memories)
        ? body.memories.slice(0, 20).map((m: unknown) => sanitizeServerText(m, 500))
        : [];
      const rawHistory: IncomingHistoryMessage[] = Array.isArray(body.history)
        ? body.history.map((m: IncomingHistoryMessage) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: sanitizeServerText(m.content, 12000),
          }))
        : [];
      const history = trimConversationHistory(rawHistory);
      const attachments: IncomingAttachment[] = Array.isArray(body.attachments)
        ? body.attachments.slice(0, 5)
        : [];
      const preferredEngine = resolvePreferredEngine(body.preferredEngine);
      const requestedClaudeModel = resolveRequestedClaudeModel(body.claudeModel);
      const allowFallback = body.allowFallback !== false;

      if (!prompt.trim() && attachments.length === 0) {
        sendEvent('error', { message: 'Please enter a message or attach a file.' });
        res.end();
        return;
      }

      const selection = resolveSpeedMode({
        requestedMode,
        prompt,
        hasAttachments: attachments.length > 0,
        webSearch,
        codeExecution,
      });

      const systemSections = [BASE_GHOST_SYSTEM_INSTRUCTION];
      if (personaPrompt) {
        systemSections.push(`Active Persona Instructions:\n${personaPrompt}`);
      }
      if (projectInstructions) {
        systemSections.push(`Active Project Instructions:\n${projectInstructions}`);
      }
      if (memories.length > 0) {
        systemSections.push(
          `User Long-Term Memory Context:\n${memories.map((m) => `- ${m}`).join('\n')}`
        );
      }
      const systemInstruction = systemSections.join('\n\n');

      const hasBinaryAttachment = attachments.some((a) => Boolean(a.base64));
      const claudeEligible = !webSearch && !codeExecution && !hasBinaryAttachment;

      const runGeminiModel = async (
        targetModel: 'gemini-3.1-flash-lite' | 'gemini-4-hydrogen',
        targetThinkingLevel: string,
        fallbackFrom?: 'claude',
        emitMetaImmediately = true
      ) => {
        let metaSent = false;
        const ensureMeta = () => {
          if (metaSent) return;
          metaSent = true;
          sendEvent('meta', {
            engine: 'gemini',
            fallbackFrom,
            resolvedMode: selection.resolvedMode,
            model: targetModel,
            reason: fallbackFrom
              ? `Yedek motor (Gemini): ${selection.reason}`
              : selection.reason,
          });
        };
        if (emitMetaImmediately) {
          ensureMeta();
        }

        const contents = [
          ...history.map((h) => ({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.content }],
          })),
          {
            role: 'user',
            parts: buildPartsForMessage(prompt, attachments),
          },
        ];

        const tools: Array<Record<string, unknown>> = [];
        if (webSearch) tools.push({ googleSearch: {} });
        if (codeExecution) tools.push({ codeExecution: {} });

        const config: Record<string, unknown> = {
          systemInstruction,
          safetySettings: GHOST_SAFETY_SETTINGS,
          maxOutputTokens: selection.resolvedMode === 'deep' ? 4096 : 2048,
        };
        if (tools.length > 0) {
          config.tools = tools;
        }
        if (targetModel === 'gemini-4-hydrogen') {
          config.thinkingConfig = {
            thinkingLevel: mapThinkingLevel(targetThinkingLevel === 'MINIMAL' ? 'LOW' : targetThinkingLevel),
          };
        }

        const ai = getGeminiClient();
        const stream = await withRetry(() =>
          ai.models.generateContentStream({
            model: targetModel,
            contents,
            config,
          })
        );

        let fullText = '';
        const citationsMap = new Map<string, Citation>();

        for await (const chunk of stream) {
          const candidate = chunk.candidates?.[0];
          const parts = candidate?.content?.parts ?? [];
          for (const part of parts) {
            if (part.thought && part.text) {
              ensureMeta();
              sendEvent('thought', { text: part.text });
            } else if (part.text) {
              ensureMeta();
              fullText += part.text;
              sendEvent('delta', { text: part.text });
            }
            if (part.executableCode?.code) {
              ensureMeta();
              sendEvent('code', {
                language: part.executableCode.language || 'PYTHON',
                code: part.executableCode.code,
              });
            }
            if (part.codeExecutionResult?.output) {
              ensureMeta();
              sendEvent('codeResult', {
                outcome: part.codeExecutionResult.outcome || 'OUTCOME_OK',
                output: part.codeExecutionResult.output,
              });
            }
          }

          const groundingChunks = candidate?.groundingMetadata?.groundingChunks;
          if (Array.isArray(groundingChunks)) {
            for (const gc of groundingChunks) {
              const uri = gc?.web?.uri;
              if (uri && !citationsMap.has(uri)) {
                citationsMap.set(uri, {
                  uri,
                  title: gc?.web?.title || uri,
                });
              }
            }
          }
        }
        ensureMeta();

        const citations = Array.from(citationsMap.values()).slice(0, 12);
        if (citations.length > 0) {
          sendEvent('citations', { citations });
        }

        if (fullText.trim().length > 20) {
          try {
            const sugResp = await ai.models.generateContent({
              model: targetModel,
              contents: `Based on this Q&A, return 3 short (max 6 words) follow-up questions in the exact same language as the answer.\nUser: ${prompt.slice(0, 300)}\nAnswer: ${fullText.slice(0, 600)}`,
              config: {
                maxOutputTokens: 256,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
            });
            const parsed = JSON.parse(sugResp.text ?? '[]');
            if (Array.isArray(parsed)) {
              sendEvent('suggestions', {
                suggestions: parsed.filter((s) => typeof s === 'string').slice(0, 3),
              });
            }
          } catch {
            // Follow-up suggestions are optional; ignore errors
          }
        }
      };

      const runGeminiStream = async (fallbackFrom?: 'claude') => {
        try {
          await runGeminiModel(selection.model, selection.thinkingLevel, fallbackFrom, false);
        } catch (primaryErr) {
          const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          const isModelBusyOrMissing =
            msg.includes('503') ||
            msg.includes('UNAVAILABLE') ||
            msg.includes('404') ||
            msg.includes('NOT_FOUND');
          const altModel =
            selection.model === 'gemini-3.1-flash-lite'
              ? 'gemini-4-hydrogen'
              : 'gemini-3.1-flash-lite';
          const altEligible =
            altModel === 'gemini-4-hydrogen' || (!webSearch && !codeExecution && !hasBinaryAttachment);
          if (allowFallback && isModelBusyOrMissing && altEligible) {
            try {
              await runGeminiModel(
                altModel,
                altModel === 'gemini-4-hydrogen' ? 'LOW' : 'MINIMAL',
                fallbackFrom,
                false
              );
            } catch (altErr) {
              const altMsg = altErr instanceof Error ? altErr.message : String(altErr);
              const primaryBusy = msg.includes('503') || msg.includes('UNAVAILABLE');
              const altQuota = altMsg.includes('429') || altMsg.includes('RESOURCE_EXHAUSTED');
              if (primaryBusy && altQuota) {
                throw new Error(
                  `GEMINI_DUAL_UNAVAILABLE: Primary model (${selection.model}) returned 503 UNAVAILABLE due to high demand, and fallback model (${altModel}) reached its 429 free-tier quota. Wait briefly or add a billing-enabled GEMINI_API_KEY or valid ANTHROPIC_API_KEY in Settings > Secrets.`
                );
              }
              throw altErr;
            }
          } else {
            throw primaryErr;
          }
        }
      };

      const runClaudeStream = async (fallbackFrom?: 'gemini') => {
        const claudeModel = resolveClaudeModel(requestedMode, prompt.length, requestedClaudeModel);
        const claudeModelLabel = getClaudeDisplayLabel(claudeModel);
        const textAttachmentBlocks = attachments
          .filter((a) => Boolean(a.textContent))
          .map((a) => wrapUntrustedDocument(a.name, a.textContent || ''))
          .join('\n\n');
        const combinedPrompt = textAttachmentBlocks
          ? `${textAttachmentBlocks}\n\n${prompt}`
          : prompt;

        let claudeMetaSent = false;
        const emitClaudeMeta = () => {
          if (claudeMetaSent) return;
          claudeMetaSent = true;
          sendEvent('meta', {
            engine: 'claude',
            fallbackFrom,
            resolvedMode: selection.resolvedMode,
            model: claudeModel,
            modelLabel: claudeModelLabel,
            reason: fallbackFrom
              ? `Yedek motor (${claudeModelLabel})`
              : `${claudeModelLabel} akışlı yanıt`,
          });
        };

        await streamAnthropicClaude({
          model: claudeModel,
          systemInstruction,
          history,
          prompt: combinedPrompt,
          maxTokens: selection.resolvedMode === 'deep' ? 4096 : 2048,
          onDelta: (text) => {
            emitClaudeMeta();
            sendEvent('delta', { text });
          },
        });
        emitClaudeMeta();
      };

      if (preferredEngine === 'claude') {
        if (!isAnthropicConfigured()) {
          if (!allowFallback) {
            throw new Error(
              'Anthropic API error (401): ANTHROPIC_API_KEY is not configured or invalid on the server.'
            );
          }
          await runGeminiStream('claude');
        } else if (claudeEligible) {
          try {
            await runClaudeStream();
          } catch (claudeErr) {
            if (!allowFallback) throw claudeErr;
            await runGeminiStream('claude');
          }
        } else if (allowFallback) {
          await runGeminiStream('claude');
        } else {
          throw new Error(
            'Web Search, Code Execution, and binary attachments require the Google Gemini engine.'
          );
        }
      } else {
        try {
          await runGeminiStream();
        } catch (geminiErr) {
          if (allowFallback && claudeEligible && isAnthropicConfigured()) {
            try {
              await runClaudeStream('gemini');
            } catch {
              throw geminiErr;
            }
          } else {
            throw geminiErr;
          }
        }
      }

      sendEvent('done', { ok: true });
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendEvent('error', {
        message: formatted.message,
        requiresPaidKey: formatted.requiresPaidKey,
      });
      res.end();
    }
  });

  // Code & Data Lab Endpoint
  app.post('/api/code/run', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'code'))) return;

    try {
      const body = req.body ?? {};
      const task = sanitizeServerText(body.task, 16000);
      const codeSnippet = sanitizeServerText(body.code, 16000);
      const csvSample = sanitizeServerText(body.csvSample, 16000);
      const mode = sanitizeServerText(body.mode, 32) || 'execute';

      if (!task && !codeSnippet && !csvSample) {
        res.status(400).json({ error: 'Provide a coding task, code snippet, or CSV dataset.' });
        return;
      }

      const promptParts: string[] = [];
      if (mode === 'debug') {
        promptParts.push('Debug and fix the following code, explaining the root cause concisely:');
      } else if (mode === 'explain') {
        promptParts.push('Explain how this code works, its time/space complexity, and any edge cases:');
      } else if (mode === 'analyze') {
        promptParts.push('Analyze this dataset using Python code execution and highlight key metrics, trends, and anomalies:');
      } else {
        promptParts.push('Write and execute Python code to solve the following task and report exact computed results:');
      }
      if (task) promptParts.push(`Task: ${task}`);
      if (codeSnippet) promptParts.push(wrapUntrustedDocument('code_input', codeSnippet));
      if (csvSample) promptParts.push(wrapUntrustedDocument('dataset.csv', csvSample));

      const ai = getGeminiClient();
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: promptParts.join('\n\n'),
          config: {
            systemInstruction: BASE_GHOST_SYSTEM_INSTRUCTION,
            safetySettings: GHOST_SAFETY_SETTINGS,
            maxOutputTokens: 4096,
            tools: [{ codeExecution: {} }],
            thinkingConfig: { thinkingLevel: mapThinkingLevel('HIGH') },
          },
        })
      );

      let text = '';
      const codeBlocks: { language: string; code: string }[] = [];
      const executionOutputs: { outcome: string; output: string }[] = [];

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.text) text += part.text;
        if (part.executableCode?.code) {
          codeBlocks.push({
            language: part.executableCode.language || 'PYTHON',
            code: part.executableCode.code,
          });
        }
        if (part.codeExecutionResult?.output) {
          executionOutputs.push({
            outcome: part.codeExecutionResult.outcome || 'OUTCOME_OK',
            output: part.codeExecutionResult.output,
          });
        }
      }

      res.json({
        text: text || response.text || '',
        codeBlocks,
        executionOutputs,
        modelUsed: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Creator Toolkit Endpoint
  app.post('/api/creator/analyze', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'creator'))) return;

    try {
      const body = req.body ?? {};
      const topic = sanitizeServerText(body.topic, 1000);
      const niche = sanitizeServerText(body.niche, 300) || 'Tech & AI';
      const competitorNotes = sanitizeServerText(body.competitorNotes, 8000);
      const useTrends = body.useTrends !== false;

      if (!topic) {
        res.status(400).json({ error: 'Enter a video topic or niche to analyze.' });
        return;
      }

      const cacheKey = `creator:${topic}:${niche}:${useTrends}:${competitorNotes.slice(0, 100)}`;
      const cached = getCachedValue<unknown>(cacheKey);
      if (cached) {
        res.json(cached);
        return;
      }

      const ai = getGeminiClient();
      let trendContext = '';
      const citations: Citation[] = [];

      if (useTrends) {
        try {
          const searchResp = await withRetry(() =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: `Research current YouTube audience trends, top search queries, and content angles in 2026 for the topic "${topic}" in the "${niche}" niche.${
                competitorNotes
                  ? `\nAlso factor in these pasted channel/competitor notes:\n${wrapUntrustedDocument('competitor_notes', competitorNotes)}`
                  : ''
              }`,
              config: {
                systemInstruction: BASE_GHOST_SYSTEM_INSTRUCTION,
                safetySettings: GHOST_SAFETY_SETTINGS,
                maxOutputTokens: 1536,
                tools: [{ googleSearch: {} }],
                thinkingConfig: { thinkingLevel: mapThinkingLevel('LOW') },
              },
            })
          );
          trendContext = searchResp.text ?? '';
          const chunks = searchResp.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
          for (const c of chunks) {
            if (c?.web?.uri && !citations.some((x) => x.uri === c.web?.uri)) {
              citations.push({ title: c.web.title || c.web.uri, uri: c.web.uri });
            }
          }
        } catch {
          // Proceed cleanly without live trend supplement if search fails
        }
      }

      const structuredResp = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            `Build a complete YouTube Creator Blueprint for topic: "${topic}" (Niche: "${niche}").`,
            trendContext ? `Live Web Trend Context:\n${trendContext}` : '',
            competitorNotes
              ? `User Pasted Channel / Competitor Data:\n${wrapUntrustedDocument('competitor_data', competitorNotes)}`
              : '',
            'Provide 4 high-CTR title options (each with hookAngle and realistic estimated CTR/SEO score 0-100), a full SEO-optimized description with timestamps placeholder, 12 tags, 4 keyword opportunities, 3 thumbnail concepts, a punchy 30-second opening script hook, a 5-beat script outline, and a 5-day content calendar.',
          ]
            .filter(Boolean)
            .join('\n\n'),
          config: {
            systemInstruction: BASE_GHOST_SYSTEM_INSTRUCTION,
            safetySettings: GHOST_SAFETY_SETTINGS,
            maxOutputTokens: 3072,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                titles: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      text: { type: Type.STRING },
                      hookAngle: { type: Type.STRING },
                      score: { type: Type.INTEGER },
                    },
                    required: ['text', 'hookAngle', 'score'],
                  },
                },
                description: { type: Type.STRING },
                tags: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                keywordMetrics: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      keyword: { type: Type.STRING },
                      searchIntent: { type: Type.STRING },
                      competitionLevel: { type: Type.STRING },
                      seoScore: { type: Type.INTEGER },
                    },
                    required: ['keyword', 'searchIntent', 'competitionLevel', 'seoScore'],
                  },
                },
                thumbnailConcepts: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      headline: { type: Type.STRING },
                      visualComposition: { type: Type.STRING },
                      colorContrast: { type: Type.STRING },
                    },
                    required: ['headline', 'visualComposition', 'colorContrast'],
                  },
                },
                scriptHook: { type: Type.STRING },
                scriptOutline: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                contentCalendar: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      day: { type: Type.STRING },
                      format: { type: Type.STRING },
                      topic: { type: Type.STRING },
                      goal: { type: Type.STRING },
                    },
                    required: ['day', 'format', 'topic', 'goal'],
                  },
                },
              },
              required: [
                'titles',
                'description',
                'tags',
                'keywordMetrics',
                'thumbnailConcepts',
                'scriptHook',
                'scriptOutline',
                'contentCalendar',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse(structuredResp.text ?? '{}');
      const result = { ...parsed, citations: citations.slice(0, 8) };
      setCachedValue(cacheKey, result, 180_000);
      res.json(result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Prompt Enhancer
  app.post('/api/studio/enhance-prompt', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'chat'))) return;

    try {
      const prompt = sanitizeServerText(req.body?.prompt, 2000);
      const medium = req.body?.medium === 'video' ? 'video' : 'image';
      const style = sanitizeServerText(req.body?.style, 80);

      if (!prompt.trim()) {
        res.status(400).json({ error: 'Enter a base prompt to enhance.' });
        return;
      }

      const cacheKey = `enhance:${medium}:${style}:${prompt}`;
      const cached = getCachedValue<{ enhancedPrompt: string }>(cacheKey);
      if (cached) {
        res.json(cached);
        return;
      }

      const ai = getGeminiClient();
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: `Rewrite and elevate this ${medium} generation prompt${
            style ? ` in a ${style} style` : ''
          } with crisp lighting, composition, camera/lens, and motion details. Output ONLY the enhanced prompt text in 1-2 tight sentences.\n\nOriginal: ${prompt}`,
          config: {
            safetySettings: GHOST_SAFETY_SETTINGS,
            maxOutputTokens: 512,
          },
        })
      );

      const enhancedPrompt = (response.text ?? prompt).trim();
      const payload = { enhancedPrompt };
      setCachedValue(cacheKey, payload, 120_000);
      res.json(payload);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Image Studio Concept & Optional Paid Imagen Route
  app.post('/api/studio/image', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'image'))) return;

    try {
      const body = req.body ?? {};
      const prompt = sanitizeServerText(body.prompt, 2000);
      const style = sanitizeServerText(body.style, 80) || 'Editorial Minimal';
      const aspectRatio = sanitizeServerText(body.aspectRatio, 16) || '1:1';
      const editInstruction = sanitizeServerText(body.editInstruction, 1000);
      const referenceImageBase64 = sanitizeServerText(body.referenceImageBase64, 5_500_000);
      const referenceMime = sanitizeServerText(body.referenceMime, 64) || 'image/png';
      const mode = body.mode === 'imagen' ? 'imagen' : 'concept';

      if (!prompt.trim() && !editInstruction.trim()) {
        res.status(400).json({ error: 'Describe the image you want to create or edit.' });
        return;
      }

      const ai = getGeminiClient();

      if (mode === 'imagen') {
        const parts: Part[] = [];
        if (referenceImageBase64) {
          const clean = referenceImageBase64.includes(',')
            ? referenceImageBase64.split(',')[1]
            : referenceImageBase64;
          parts.push({ inlineData: { data: clean, mimeType: referenceMime } });
        }
        parts.push({
          text: `${editInstruction ? `${editInstruction}. ` : ''}${prompt} (Style: ${style})`,
        });

        const imgResp = await ai.models.generateContent({
          model: 'gemini-3.1-flash-lite-image',
          contents: { parts },
          config: {
            imageConfig: { aspectRatio },
            safetySettings: GHOST_SAFETY_SETTINGS,
          },
        });

        for (const p of imgResp.candidates?.[0]?.content?.parts ?? []) {
          if (p.inlineData?.data) {
            const mime = p.inlineData.mimeType || 'image/png';
            res.json({
              mode: 'imagen',
              imageDataUrl: `data:${mime};base64,${p.inlineData.data}`,
              artDirection: prompt,
            });
            return;
          }
        }
      }

      const dims =
        aspectRatio === '16:9'
          ? { w: 800, h: 450 }
          : aspectRatio === '9:16'
            ? { w: 450, h: 800 }
            : aspectRatio === '4:3'
              ? { w: 800, h: 600 }
              : aspectRatio === '3:4'
                ? { w: 600, h: 800 }
                : { w: 720, h: 720 };

      const parts: Part[] = [];
      if (referenceImageBase64) {
        const clean = referenceImageBase64.includes(',')
          ? referenceImageBase64.split(',')[1]
          : referenceImageBase64;
        parts.push({ inlineData: { data: clean, mimeType: referenceMime } });
      }
      parts.push({
        text: `Create a striking, high-craft minimalist geometric SVG artwork (viewBox="0 0 ${dims.w} ${dims.h}") and art direction blueprint for:
Prompt: "${prompt}"
${editInstruction ? `Edit Request: "${editInstruction}"` : ''}
Style: "${style}"
Aspect Ratio: ${aspectRatio}
Return JSON with:
- title: concise 3-5 word title
- artDirection: 2-sentence art & lighting specification
- palette: array of 3 hex colors
- svgMarkup: a complete valid <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dims.w} ${dims.h}">...</svg> using rich gradients, layered geometric shapes, lighting glows, and clean composition (NO <script>, NO foreignObject, NO onload/onerror attributes).`,
      });

      const conceptResp = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            systemInstruction: BASE_GHOST_SYSTEM_INSTRUCTION,
            safetySettings: GHOST_SAFETY_SETTINGS,
            maxOutputTokens: 3072,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                artDirection: { type: Type.STRING },
                palette: { type: Type.ARRAY, items: { type: Type.STRING } },
                svgMarkup: { type: Type.STRING },
              },
              required: ['title', 'artDirection', 'palette', 'svgMarkup'],
            },
          },
        })
      );

      const parsed = JSON.parse(conceptResp.text ?? '{}');
      res.json({
        mode: 'concept',
        ...parsed,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        requiresPaidKey: formatted.requiresPaidKey,
      });
    }
  });

  // Video Studio Flow-Style Storyboard & Veo Endpoint
  app.post('/api/studio/video', requireFirebaseAuth, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'video'))) return;

    try {
      const body = req.body ?? {};
      const prompt = sanitizeServerText(body.prompt, 2000);
      const aspectRatio = body.aspectRatio === '9:16' ? '9:16' : '16:9';
      const duration = sanitizeServerText(body.duration, 8) || '10s';
      const mode = body.mode === 'veo' ? 'veo' : 'storyboard';
      const clipsCount = Math.min(Math.max(Number(body.clipsCount) || 3, 2), 6);

      if (!prompt.trim()) {
        res.status(400).json({ error: 'Describe the video scene or storyboard you want to build.' });
        return;
      }

      const ai = getGeminiClient();

      if (mode === 'veo') {
        const interaction = await ai.interactions.create({
          model: 'gemini-omni-1.2-flash',
          input: prompt,
          background: true,
          store: true,
          response_format: {
            type: 'video',
            aspect_ratio: aspectRatio,
            duration,
            resolution: '720p',
          },
        });
        res.json({
          mode: 'veo',
          interactionId: interaction.id,
          status: 'processing',
        });
        return;
      }

      const storyboardResp = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Design a ${clipsCount}-clip Flow-style chained video storyboard (${aspectRatio}, total ${duration}) for:
"${prompt}"

For each scene, provide:
- sceneNumber (1..${clipsCount})
- durationSec (integer 2-5)
- visualPrompt (cinematic shot description)
- cameraMotion (e.g. "Slow dolly push-in", "Aerial parallax pan")
- transition (e.g. "Match cut", "Cross dissolve")
- palette (array of 2 hex colors matching the scene mood)`,
          config: {
            systemInstruction: BASE_GHOST_SYSTEM_INSTRUCTION,
            safetySettings: GHOST_SAFETY_SETTINGS,
            maxOutputTokens: 2560,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                storyboard: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      sceneNumber: { type: Type.INTEGER },
                      durationSec: { type: Type.INTEGER },
                      visualPrompt: { type: Type.STRING },
                      cameraMotion: { type: Type.STRING },
                      transition: { type: Type.STRING },
                      palette: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: [
                      'sceneNumber',
                      'durationSec',
                      'visualPrompt',
                      'cameraMotion',
                      'transition',
                      'palette',
                    ],
                  },
                },
              },
              required: ['title', 'storyboard'],
            },
          },
        })
      );

      const parsed = JSON.parse(storyboardResp.text ?? '{}');
      res.json({
        mode: 'storyboard',
        ...parsed,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        requiresPaidKey: formatted.requiresPaidKey,
      });
    }
  });

  // Free-tier Motion Storyboard Choreography Endpoint (gemini-4-hydrogen)
  app.post('/api/studio/storyboard', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'creator'))) return;

    try {
      const body = req.body ?? {};
      const prompt = sanitizeServerText(body.prompt, 2000);
      const aspectRatio = body.aspectRatio === '9:16' ? '9:16' : '16:9';
      const duration = sanitizeServerText(body.duration, 8) || '10s';
      const clipsCount = Math.min(Math.max(Number(body.clipsCount) || 3, 2), 6);

      if (!prompt.trim()) {
        res.status(400).json({ error: 'Describe the motion scene or storyboard you want to build.' });
        return;
      }

      const ai = getGeminiClient();
      const storyboardResp = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Design a ${clipsCount}-clip Flow-style chained video storyboard (${aspectRatio}, total ${duration}) for:
"${prompt}"

For each scene, provide:
- sceneNumber (1..${clipsCount})
- durationSec (integer 2-5)
- visualPrompt (cinematic shot description)
- cameraMotion (e.g. "Slow dolly push-in", "Aerial parallax pan")
- transition (e.g. "Match cut", "Cross dissolve")
- palette (array of 2 hex colors matching the scene mood)`,
          config: {
            systemInstruction: BASE_GHOST_SYSTEM_INSTRUCTION,
            safetySettings: GHOST_SAFETY_SETTINGS,
            maxOutputTokens: 2560,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                storyboard: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      sceneNumber: { type: Type.INTEGER },
                      durationSec: { type: Type.INTEGER },
                      visualPrompt: { type: Type.STRING },
                      cameraMotion: { type: Type.STRING },
                      transition: { type: Type.STRING },
                      palette: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: [
                      'sceneNumber',
                      'durationSec',
                      'visualPrompt',
                      'cameraMotion',
                      'transition',
                      'palette',
                    ],
                  },
                },
              },
              required: ['title', 'storyboard'],
            },
          },
        })
      );

      const parsed = JSON.parse(storyboardResp.text ?? '{}');
      res.json({
        mode: 'storyboard',
        ...parsed,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Audio Transcription Endpoint (gemini-3.5-transcribe)
  app.post('/api/audio/transcribe', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'voice'))) return;

    try {
      const body = req.body ?? {};
      const audioBase64 = sanitizeServerText(body.audioBase64, 7_500_000);
      const mimeType = sanitizeServerText(body.mimeType, 64) || 'audio/webm';
      const includeTimestamps = Boolean(body.includeTimestamps);
      const customNote = sanitizeServerText(body.prompt, 500);

      if (!audioBase64) {
        res.status(400).json({ error: 'Record or upload an audio clip to transcribe.' });
        return;
      }

      const cleanBase64 = audioBase64.includes(',') ? audioBase64.split(',')[1] : audioBase64;
      const ai = getGeminiClient();
      const instruction = [
        'Provide an accurate verbatim transcription of the spoken audio in its original language.',
        includeTimestamps ? 'Include brief [MM:SS] timestamps at speaker or topic shifts.' : '',
        customNote ? `Additional request: ${customNote}` : '',
        'After the transcript, add a short "---SUMMARY---" section with 2-3 bullet points in the same language.',
      ]
        .filter(Boolean)
        .join(' ');

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              { inlineData: { data: cleanBase64, mimeType } },
              { text: instruction },
            ],
          },
          config: {
            safetySettings: GHOST_SAFETY_SETTINGS,
            maxOutputTokens: 4096,
          },
        })
      );

      const rawText = (response.text ?? '').trim();
      const [transcriptPart, summaryPart] = rawText.split('---SUMMARY---');
      res.json({
        transcript: (transcriptPart ?? rawText).trim(),
        summary: summaryPart ? summaryPart.trim() : '',
        modelUsed: 'gemini-3.5-transcribe',
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // AI Music Composition & Synthesizer Blueprint Endpoint (gemini-4-hydrogen)
  app.post('/api/studio/music', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'creator'))) return;

    try {
      const body = req.body ?? {};
      const prompt = sanitizeServerText(body.prompt, 1500);
      const genre = sanitizeServerText(body.genre, 60) || 'Electronic Synth';
      const mood = sanitizeServerText(body.mood, 60) || 'Atmospheric';
      const requestedBpm = Number(body.bpm) || 110;
      const instrumental = Boolean(body.instrumental);
      const refBase64 = sanitizeServerText(body.referenceImageBase64, 5_500_000);
      const refMime = sanitizeServerText(body.referenceMime, 64) || 'image/jpeg';

      if (!prompt.trim() && !refBase64) {
        res.status(400).json({ error: 'Describe the track mood, style, or upload a cover image.' });
        return;
      }

      const ai = getGeminiClient();
      const parts: Part[] = [];
      if (refBase64) {
        const clean = refBase64.includes(',') ? refBase64.split(',')[1] : refBase64;
        parts.push({ inlineData: { data: clean, mimeType: refMime } });
      }
      parts.push({
        text: `Compose a musical synthesizer arrangement and lyrics blueprint.
Prompt: "${prompt || 'Music inspired by this image'}"
Genre: ${genre}
Mood: ${mood}
Target BPM: ${Math.min(176, Math.max(62, requestedBpm))}
Instrumental Only: ${instrumental ? 'yes' : 'no'}

Return strict JSON with:
- title: memorable 2-4 word track title
- genre: concise genre string
- mood: concise mood string
- bpm: integer between 62 and 176
- musicalKey: e.g. "A Minor"
- chords: 4 chord symbols (e.g. ["Am7","Fmaj7","C","G"])
- melodyMidi: array of 8 to 16 MIDI integers between 55 and 84 forming a catchy musical motif
- bassMidi: array of 4 MIDI integers between 33 and 52 matching the chord roots
- drumStyle: one of "cyber", "lofi", "ambient", "cinematic"
- lyrics: ${instrumental ? '"[Instrumental]"' : 'verse and chorus lyrics matching the prompt language'}`,
      });

      const compResp = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            systemInstruction: BASE_GHOST_SYSTEM_INSTRUCTION,
            safetySettings: GHOST_SAFETY_SETTINGS,
            maxOutputTokens: 2048,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                genre: { type: Type.STRING },
                mood: { type: Type.STRING },
                bpm: { type: Type.INTEGER },
                musicalKey: { type: Type.STRING },
                chords: { type: Type.ARRAY, items: { type: Type.STRING } },
                melodyMidi: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                bassMidi: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                drumStyle: { type: Type.STRING },
                lyrics: { type: Type.STRING },
              },
              required: [
                'title',
                'genre',
                'mood',
                'bpm',
                'musicalKey',
                'chords',
                'melodyMidi',
                'bassMidi',
                'drumStyle',
                'lyrics',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse(compResp.text ?? '{}');
      res.json({
        composition: clampComposition(parsed),
        modelUsed: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Google Maps Grounding with Gemini (gemini-4-hydrogen + googleMaps tool)
  app.post('/api/maps/grounding', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    if (!(await enforceKillSwitchAndQuota(req, res, 'chat'))) return;

    try {
      const body = req.body ?? {};
      const query = sanitizeServerText(body.query, 1000);
      const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : undefined;
      const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : undefined;

      if (!query.trim()) {
        res.status(400).json({ error: 'Enter a place, neighborhood, or route question.' });
        return;
      }

      const ai = getGeminiClient();
      const config: Record<string, unknown> = {
        systemInstruction: BASE_GHOST_SYSTEM_INSTRUCTION,
        safetySettings: GHOST_SAFETY_SETTINGS,
        tools: [{ googleMaps: {} }],
        thinkingConfig: { thinkingLevel: mapThinkingLevel('LOW') },
      };
      if (lat !== undefined && lng !== undefined) {
        config.toolConfig = {
          retrievalConfig: {
            latLng: { latitude: lat, longitude: lng },
          },
        };
      }

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: query,
          config,
        })
      );

      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const places: Array<{
        title: string;
        uri: string;
        placeId?: string;
        snippets: string[];
      }> = [];
      const seenUris = new Set<string>();

      for (const chunk of groundingChunks) {
        const mapsInfo = (chunk as { maps?: { uri?: string; title?: string; placeId?: string; placeAnswerSources?: { reviewSnippets?: Array<{ content?: string }> } } }).maps;
        if (mapsInfo?.uri && !seenUris.has(mapsInfo.uri)) {
          seenUris.add(mapsInfo.uri);
          const snippets = Array.isArray(mapsInfo.placeAnswerSources?.reviewSnippets)
            ? mapsInfo.placeAnswerSources.reviewSnippets
                .map((r) => r?.content || '')
                .filter(Boolean)
                .slice(0, 2)
            : [];
          places.push({
            title: mapsInfo.title || 'Google Maps Place',
            uri: mapsInfo.uri,
            placeId: mapsInfo.placeId,
            snippets,
          });
        }
      }

      res.json({
        text: (response.text ?? '').trim(),
        places,
        modelUsed: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Cloud SQL Persistence Endpoints (Saved Places, 3D Game High Scores, Studio Creations)
  app.get('/api/sql/places', requireSqlAuth, rateLimitMiddleware, async (req, res) => {
    if (!isSqlConfigured()) {
      res.json({ places: [] });
      return;
    }
    try {
      const places = await listUserSavedPlaces(req.ghostUser!.uid);
      res.json({ places });
    } catch {
      res.json({ places: [] });
    }
  });

  app.post('/api/sql/places', requireSqlAuth, rateLimitMiddleware, async (req, res) => {
    try {
      const body = req.body ?? {};
      const placeId = sanitizeServerText(body.placeId, 200).trim();
      const title = sanitizeServerText(body.title, 160).trim();
      const address = sanitizeServerText(body.address, 300).trim();
      const category = sanitizeServerText(body.category, 60).trim() || 'Saved';
      const note = sanitizeServerText(body.note, 500).trim();
      const lat = Number(body.lat);
      const lng = Number(body.lng);

      if (!placeId || !title || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        res.status(400).json({ error: 'Valid placeId, title, lat, and lng are required.' });
        return;
      }

      if (!isSqlConfigured()) {
        res.status(200).json({ place: null, localOnly: true });
        return;
      }

      const place = await upsertUserSavedPlace({
        uid: req.ghostUser!.uid,
        email: req.ghostUser?.email ?? null,
        name: null,
        placeId,
        title,
        address,
        category,
        note,
        lat,
        lng,
      });
      res.status(201).json({ place });
    } catch {
      res.status(500).json({ error: 'Unable to save place right now.' });
    }
  });

  app.delete('/api/sql/places/:id', requireSqlAuth, rateLimitMiddleware, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid place id.' });
      return;
    }
    if (!isSqlConfigured()) {
      res.json({ deleted: false });
      return;
    }
    try {
      const deleted = await deleteUserSavedPlace(req.ghostUser!.uid, id);
      res.json({ deleted });
    } catch {
      res.status(500).json({ error: 'Unable to delete place.' });
    }
  });

  app.get('/api/sql/scores', rateLimitMiddleware, async (_req, res) => {
    if (!isSqlConfigured()) {
      res.json({ scores: [] });
      return;
    }
    try {
      const scores = await listTopGameScores(15);
      res.json({ scores });
    } catch {
      res.json({ scores: [] });
    }
  });

  app.post('/api/sql/scores', requireAuthOrGuest, rateLimitMiddleware, async (req, res) => {
    try {
      const body = req.body ?? {};
      const playerName =
        sanitizeServerText(body.playerName, 40).trim() ||
        (req.ghostUser?.isGuest ? 'Guest Pilot' : 'Ghost Pilot');
      const score = Number(body.score);
      const waveReached = Number(body.waveReached) || 1;
      const accuracyPct = Number(body.accuracyPct) || 0;
      const durationSec = Number(body.durationSec) || 0;
      const victory = Boolean(body.victory);

      if (!Number.isFinite(score) || score < 0) {
        res.status(400).json({ error: 'Valid score is required.' });
        return;
      }

      if (!isSqlConfigured()) {
        res.status(200).json({ entry: null, localOnly: true });
        return;
      }

      const entry = await recordUserGameScore({
        uid: req.ghostUser!.uid,
        isGuest: Boolean(req.ghostUser?.isGuest),
        email: req.ghostUser?.email ?? null,
        playerName,
        score,
        waveReached,
        accuracyPct,
        durationSec,
        victory,
      });
      res.status(201).json({ entry });
    } catch {
      res.status(500).json({ error: 'Unable to record score.' });
    }
  });

  app.get('/api/sql/creations', requireSqlAuth, rateLimitMiddleware, async (req, res) => {
    if (!isSqlConfigured()) {
      res.json({ creations: [] });
      return;
    }
    try {
      const kind = typeof req.query.kind === 'string' ? sanitizeServerText(req.query.kind, 32) : undefined;
      const creations = await listUserStudioCreations(req.ghostUser!.uid, kind);
      res.json({ creations });
    } catch {
      res.json({ creations: [] });
    }
  });

  app.post('/api/sql/creations', requireSqlAuth, rateLimitMiddleware, async (req, res) => {
    try {
      const body = req.body ?? {};
      const kind =
        body.kind === 'music' || body.kind === 'transcript' || body.kind === 'scene' || body.kind === 'video'
          ? body.kind
          : 'music';
      const title = sanitizeServerText(body.title, 160).trim() || 'Untitled Creation';
      const prompt = sanitizeServerText(body.prompt, 1500).trim();
      const metadataJson = sanitizeServerText(
        typeof body.metadata === 'string' ? body.metadata : JSON.stringify(body.metadata ?? {}),
        16000
      );

      if (!isSqlConfigured()) {
        res.status(200).json({ creation: null, localOnly: true });
        return;
      }

      const creation = await saveUserStudioCreation({
        uid: req.ghostUser!.uid,
        email: req.ghostUser?.email ?? null,
        kind,
        title,
        prompt,
        metadataJson,
      });
      res.status(201).json({ creation });
    } catch {
      res.status(500).json({ error: 'Unable to save creation.' });
    }
  });

  app.delete('/api/sql/creations/:id', requireSqlAuth, rateLimitMiddleware, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid creation id.' });
      return;
    }
    if (!isSqlConfigured()) {
      res.json({ deleted: false });
      return;
    }
    try {
      const deleted = await deleteUserStudioCreation(req.ghostUser!.uid, id);
      res.json({ deleted });
    } catch {
      res.status(500).json({ error: 'Unable to delete creation.' });
    }
  });

  // WebSocket Bridge for Gemini Live API (Authenticated + Quota Protected)
  const wss = new WebSocketServer({ server, path: '/ws/live' });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const origin = req.headers.origin || '';
    const forwardedHost = req.headers['x-forwarded-host'];
    const hosts = [
      Array.isArray(forwardedHost) ? forwardedHost.join(',') : forwardedHost,
      req.headers.host,
    ];
    if (origin && !isAllowedOrigin(origin, hosts)) {
      clientWs.close(4403, 'Origin not permitted');
      return;
    }

    const safeWsHost =
      extractValidHostCandidate([hosts[0], hosts[1]]) || `localhost:${PORT}`;
    const url = new URL(req.url || '/ws/live', `http://${safeWsHost}`);
    const token = url.searchParams.get('token') || '';
    if (!token) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            message: 'Start Guest Mode or sign in with Google to start Live Voice Mode.',
            authRequired: true,
          })
        );
      }
      clientWs.close(4401, 'Authentication required');
      return;
    }

    let verifiedUid = '';
    let verifiedIsGuest = false;
    try {
      const verified = await verifyApiOrGuestToken(token);
      verifiedUid = verified.uid;
      verifiedIsGuest = Boolean(verified.isGuest);
    } catch {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            message: 'Session expired. Refresh Guest Mode or sign in with Google again.',
            authRequired: true,
          })
        );
      }
      clientWs.close(4401, 'Invalid token');
      return;
    }

    const killReason = getKillSwitchReason('voice');
    if (killReason) {
      clientWs.send(JSON.stringify({ type: 'error', message: killReason }));
      clientWs.close(4503, 'Feature paused');
      return;
    }

    const clientIp =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    const firebaseTokenOnly = verifiedIsGuest ? undefined : token;
    const rateCheck = await checkUserAndIpRateLimit({
      uid: verifiedUid,
      idToken: firebaseTokenOnly,
      ip: clientIp,
      isGuest: verifiedIsGuest,
    });
    if (!rateCheck.allowed) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: rateCheck.reason || 'Rate limit exceeded. Please wait a minute.',
        })
      );
      clientWs.close(4429, 'Rate limit exceeded');
      return;
    }

    const globalCap = await checkAndConsumeGlobalCap('voice');
    if (!globalCap.allowed) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: GLOBAL_CAPACITY_MESSAGE,
        })
      );
      clientWs.close(4503, 'At capacity');
      return;
    }

    const quota = await checkAndConsumeQuota(
      verifiedUid,
      'voice',
      firebaseTokenOnly,
      Date.now(),
      verifiedIsGuest
    );
    if (!quota.allowed) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: verifiedIsGuest
            ? `Daily guest voice limit reached (${quota.limit}/day). Sign in with Google for higher limits, or wait until ${quota.resetAtIso}.`
            : `Daily voice session quota reached (${quota.limit}/day). Resets at ${quota.resetAtIso}.`,
        })
      );
      clientWs.close(4429, 'Quota exceeded');
      return;
    }

    let liveSession: Awaited<ReturnType<ReturnType<typeof getGeminiClient>['live']['connect']>> | null = null;
    const voiceName = url.searchParams.get('voice') || 'Zephyr';
    const allowedVoices = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
    const safeVoice = allowedVoices.includes(voiceName) ? voiceName : 'Zephyr';

    try {
      const ai = getGeminiClient();
      liveSession = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: safeVoice } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: `${BASE_GHOST_SYSTEM_INSTRUCTION}\nYou are currently in real-time Voice Mode. Keep spoken responses crisp, natural, and conversational. Detect and reply in the user's spoken language.`,
        },
        callbacks: {
          onopen: () => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'ready' }));
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WebSocket.OPEN) return;
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ type: 'inputTranscript', text: content.inputTranscription.text })
              );
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ type: 'outputTranscript', text: content.outputTranscription.text })
              );
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ type: 'audio', data: part.inlineData.data }));
              }
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ type: 'interrupted' }));
            }
            if (content?.turnComplete) {
              clientWs.send(JSON.stringify({ type: 'turnComplete' }));
            }
          },
          onerror: () => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({ type: 'error', message: 'Live voice connection encountered an error.' })
              );
            }
          },
          onclose: () => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'closed' }));
            }
          },
        },
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'error', message: formatted.message }));
        clientWs.close();
      }
      return;
    }

    clientWs.on('message', (raw) => {
      if (!liveSession) return;
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length <= 200_000) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string') {
          liveSession.sendRealtimeInput({
            text: sanitizeServerText(msg.text, 2000),
          });
        }
      } catch {
        // Ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      try {
        liveSession?.close();
      } catch {
        // Ignore close errors
      }
      liveSession = null;
    });
  });

  // Vite dev middleware or optimized static dist serving
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const assetsDir = path.join(distDir, 'assets');

    // Long-lived immutable caching for hashed Vite assets
    app.use(
      '/assets',
      express.static(assetsDir, {
        maxAge: '1y',
        immutable: true,
        redirect: false,
      })
    );

    // Other static assets in dist/ (icons, offline.html, robots.txt)
    app.use(
      express.static(distDir, {
        index: false,
        redirect: false,
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      })
    );

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`@GHOST AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start @GHOST AI server:', err);
  process.exit(1);
});
