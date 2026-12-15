import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLAUDE_FABLE_MODEL,
  CLAUDE_FAST_MODEL,
  CLAUDE_MYTHOS_MODEL,
  getClaudeDisplayLabel,
  isAnthropicConfigured,
  resolveClaudeModel,
  resolvePreferredEngine,
  resolveRequestedClaudeModel,
  streamAnthropicClaude,
  trimConversationHistory,
} from './aiEngines.ts';
import { formatGeminiError } from './gemini.ts';

test('trimConversationHistory caps turns and character budget while preserving newest context', () => {
  const longText = 'x'.repeat(5000);
  const history = [
    { role: 'assistant' as const, content: 'stale assistant intro' },
    { role: 'user' as const, content: longText },
    { role: 'assistant' as const, content: longText },
    { role: 'user' as const, content: 'son soru' },
    { role: 'assistant' as const, content: 'son cevap' },
    { role: 'user' as const, content: '   ' },
  ];

  const trimmed = trimConversationHistory(history, {
    maxTurns: 4,
    maxTotalChars: 4000,
    maxPerTurnChars: 1500,
  });

  assert.equal(trimmed.length >= 2, true);
  assert.equal(trimmed[0].role, 'user');
  assert.equal(trimmed[trimmed.length - 1].content, 'son cevap');
  assert.ok(trimmed.every((t) => t.content.length <= 1500));
});

test('resolvePreferredEngine and resolveClaudeModel support haiku-5-5, Mythos 5.2, and Fable 5.2 presets', () => {
  assert.equal(resolvePreferredEngine('claude'), 'claude');
  assert.equal(resolvePreferredEngine('gemini'), 'gemini');
  assert.equal(resolvePreferredEngine('unknown'), 'gemini');

  assert.equal(CLAUDE_FAST_MODEL, 'claude-haiku-5-5');
  assert.equal(resolveClaudeModel('fast', 20), 'claude-haiku-5-5');
  assert.equal(resolveClaudeModel('auto', 40), 'claude-haiku-5-5');
  assert.notEqual(resolveClaudeModel('deep', 40), 'claude-haiku-5-5');

  assert.equal(resolveRequestedClaudeModel('claude-Mythos 5.2'), CLAUDE_MYTHOS_MODEL);
  assert.equal(resolveRequestedClaudeModel('claude-mythos-5-2'), CLAUDE_MYTHOS_MODEL);
  assert.equal(resolveRequestedClaudeModel('Fable 5.2'), CLAUDE_FABLE_MODEL);
  assert.equal(resolveRequestedClaudeModel('claude-fable-5-2'), CLAUDE_FABLE_MODEL);
  assert.equal(resolveRequestedClaudeModel('arbitrary-untrusted-model'), undefined);

  assert.equal(resolveClaudeModel('fast', 20, 'claude-Mythos 5.2'), 'claude-mythos-5-2');
  assert.equal(resolveClaudeModel('deep', 500, 'Fable 5.2'), 'claude-fable-5-2');
  assert.equal(getClaudeDisplayLabel('claude-mythos-5-2'), 'claude-Mythos 5.2');
  assert.equal(getClaudeDisplayLabel('claude-fable-5-2'), 'Fable 5.2');
});

test('streamAnthropicClaude streams SSE deltas and retries transient upstream errors', async () => {
  let attempts = 0;
  const mockFetch: typeof fetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      return new Response('temporary overloaded', { status: 503 });
    }
    const ssePayload = [
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Merhaba "}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Ghost!"}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ].join('');
    return new Response(ssePayload, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };

  const deltas: string[] = [];
  const full = await streamAnthropicClaude({
    apiKey: 'sk-ant-test-placeholder',
    model: 'claude-haiku-5-5',
    systemInstruction: 'System',
    history: [{ role: 'user', content: 'önceki' }],
    prompt: 'şimdiki',
    fetchFn: mockFetch,
    onDelta: (d) => deltas.push(d),
  });

  assert.equal(attempts, 2);
  assert.deepEqual(deltas, ['Merhaba ', 'Ghost!']);
  assert.equal(full, 'Merhaba Ghost!');
});

test('isAnthropicConfigured rejects placeholder keys and formatGeminiError separates 503 from key errors', () => {
  const prev = process.env.ANTHROPIC_API_KEY;
  try {
    process.env.ANTHROPIC_API_KEY = 'ghost-placeholder';
    assert.equal(isAnthropicConfigured(), false);
    process.env.ANTHROPIC_API_KEY = 'sk-ant-api03-validformat-key-1234';
    assert.equal(isAnthropicConfigured(), true);
  } finally {
    if (prev === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prev;
  }

  const busy = formatGeminiError(new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'));
  assert.equal(busy.status, 503);
  assert.match(busy.message, /503 UNAVAILABLE/);

  const claudeAuth = formatGeminiError(new Error('Anthropic API error (401): invalid x-api-key'));
  assert.equal(claudeAuth.status, 403);
  assert.match(claudeAuth.message, /ANTHROPIC_API_KEY/);

  const dualUnavailable = formatGeminiError(
    new Error(
      'GEMINI_DUAL_UNAVAILABLE: Primary model (gemini-3.1-flash-lite) returned 503 UNAVAILABLE due to high demand, and fallback model (gemini-4-hydrogen) reached its 429 free-tier quota. Wait briefly or add a billing-enabled GEMINI_API_KEY or valid ANTHROPIC_API_KEY in Settings > Secrets.'
    )
  );
  assert.equal(dualUnavailable.status, 503);
  assert.equal(dualUnavailable.requiresPaidKey, true);
  assert.match(dualUnavailable.message, /503 UNAVAILABLE/);
  assert.match(dualUnavailable.message, /429/);
  assert.doesNotMatch(dualUnavailable.message, /Switch to Fast mode/i);
});
