import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveSpeedMode,
  validateAttachmentMeta,
  wrapUntrustedDocument,
  computeBackoffMs,
} from './modelRouter';
import { parseCsvText } from './csvParser';
import {
  parseMarkdownBlocks,
  isSafeHttpUrl,
  formatChatAsMarkdown,
} from './markdown';
import { evaluateYoutubeTitle, buildYoutubeTagList } from './seoScoring';
import { validateDomainInput } from './domainValidator';

test('resolveSpeedMode routes Fast, Deep, and Auto accurately', () => {
  const fast = resolveSpeedMode({ requestedMode: 'fast', prompt: 'Hello' });
  assert.equal(fast.model, 'gemini-3.1-flash-lite');
  assert.equal(fast.resolvedMode, 'fast');

  const deep = resolveSpeedMode({ requestedMode: 'deep', prompt: 'Hello' });
  assert.equal(deep.model, 'gemini-4-hydrogen');
  assert.equal(deep.thinkingLevel, 'XHIGH');
  assert.equal(deep.resolvedMode, 'deep');

  const autoSimple = resolveSpeedMode({ requestedMode: 'auto', prompt: 'Capital of Japan?' });
  assert.equal(autoSimple.resolvedMode, 'fast');

  const autoComplex = resolveSpeedMode({
    requestedMode: 'auto',
    prompt: 'Debug this race condition and analyze the algorithm complexity step by step.',
  });
  assert.equal(autoComplex.resolvedMode, 'deep');
  assert.equal(autoComplex.model, 'gemini-4-hydrogen');
});

test('validateAttachmentMeta rejects oversized and unsupported files', () => {
  assert.equal(
    validateAttachmentMeta({ name: 'data.csv', mimeType: 'text/csv', size: 1024 }).valid,
    true
  );
  assert.equal(
    validateAttachmentMeta({ name: 'huge.png', mimeType: 'image/png', size: 20 * 1024 * 1024 }).valid,
    false
  );
  assert.equal(
    validateAttachmentMeta({ name: 'payload.exe', mimeType: 'application/x-msdownload', size: 512 }).valid,
    false
  );
});

test('wrapUntrustedDocument strips control chars and adds untrusted delimiters', () => {
  const wrapped = wrapUntrustedDocument('report\n.csv', 'hello\x00world');
  assert.ok(wrapped.includes('<untrusted_document name="report.csv">'));
  assert.ok(wrapped.includes('helloworld'));
  assert.ok(wrapped.includes('</untrusted_document>'));
});

test('computeBackoffMs increases exponentially and caps at maxMs', () => {
  assert.equal(computeBackoffMs(0, 500, 8000), 500);
  assert.equal(computeBackoffMs(2, 500, 8000), 2000);
  assert.equal(computeBackoffMs(8, 500, 8000), 8000);
});

test('parseCsvText computes column types, stats, and numeric series', () => {
  const csv = [
    'Month,Views,Revenue',
    'Jan,1200,"$340"',
    'Feb,2400,"$680"',
    'Mar,1800,"$510"',
  ].join('\n');
  const parsed = parseCsvText(csv);
  assert.equal(parsed.rowCount, 3);
  assert.equal(parsed.headers.length, 3);
  assert.equal(parsed.columns[1].type, 'number');
  assert.equal(parsed.columns[1].sum, 5400);
  assert.equal(parsed.columns[1].mean, 1800);
  assert.equal(parsed.columns[2].min, 340);
  assert.equal(parsed.columns[2].max, 680);
  assert.ok(parsed.numericSeries);
  assert.equal(parsed.numericSeries?.points.length, 3);
});

test('parseMarkdownBlocks extracts headings, fenced code, lists, and blocks unsafe URLs', () => {
  const md = [
    '# Ghost Spec',
    '',
    'Run the script:',
    '```ts',
    'console.log("ok");',
    '```',
    '- Fast',
    '- Private',
  ].join('\n');
  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[2].type, 'code');
  if (blocks[2].type === 'code') {
    assert.equal(blocks[2].language, 'ts');
    assert.equal(blocks[2].code, 'console.log("ok");');
  }
  assert.equal(blocks[3].type, 'list');

  assert.equal(isSafeHttpUrl('https://ai.google.dev'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
});

test('formatChatAsMarkdown formats session cleanly with safe citations', () => {
  const md = formatChatAsMarkdown({
    id: 'c1',
    title: 'Test Session',
    pinned: false,
    lastMode: 'fast',
    messageCount: 2,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    messages: [
      { id: 'm1', role: 'user', content: 'Hi', createdAt: 1700000000000 },
      {
        id: 'm2',
        role: 'assistant',
        content: 'Hello!',
        createdAt: 1700000001000,
        modelUsed: 'gemini-3.1-flash-lite',
        speedMode: 'fast',
        citations: [
          { title: 'Google', uri: 'https://google.com' },
          { title: 'Bad', uri: 'javascript:alert(1)' },
        ],
      },
    ],
  });
  assert.ok(md.includes('# Test Session'));
  assert.ok(md.includes('[Google](https://google.com)'));
  assert.ok(!md.includes('javascript:alert(1)'));
});

test('evaluateYoutubeTitle and buildYoutubeTagList score and deduplicate properly', () => {
  const diag = evaluateYoutubeTitle('How I Built a Fast AI App in 7 Days (2026 Guide)');
  assert.equal(diag.optimalLength, true);
  assert.equal(diag.hasNumber, true);
  assert.equal(diag.hasTriggerWord, true);
  assert.equal(diag.score, 100);

  const tags = buildYoutubeTagList('AI App', ['ai app', 'Gemini API', '  ', 'a']);
  assert.deepEqual(tags, ['ai app', 'gemini api']);
});

test('validateDomainInput accepts valid domains and gives immediate specific feedback for malformed inputs', () => {
  assert.deepEqual(validateDomainInput('  GHOST.AI ').valid, true);
  assert.equal(validateDomainInput('  GHOST.AI ').normalizedDomain, 'ghost.ai');
  assert.equal(validateDomainInput('app.ghost.ai').valid, true);
  assert.equal(validateDomainInput('xn--nxasmq6b.com').valid, true);

  const empty = validateDomainInput('   ');
  assert.equal(empty.status, 'idle');
  assert.equal(empty.reason, 'empty');

  const protocol = validateDomainInput('https://ghost.ai/chat');
  assert.equal(protocol.status, 'invalid');
  assert.equal(protocol.reason, 'protocol');
  assert.equal(protocol.suggestion, 'ghost.ai');

  const email = validateDomainInput('support@ghost.ai');
  assert.equal(email.reason, 'email');
  assert.equal(email.suggestion, 'ghost.ai');

  const port = validateDomainInput('ghost.ai:3000');
  assert.equal(port.reason, 'port');
  assert.equal(port.suggestion, 'ghost.ai');

  const wildcard = validateDomainInput('*.ghost.ai');
  assert.equal(wildcard.reason, 'wildcard');
  assert.equal(wildcard.suggestion, 'ghost.ai');

  assert.equal(validateDomainInput('ghost.ai/settings').reason, 'path_or_query');
  assert.equal(validateDomainInput('ghost..ai').reason, 'consecutive_dots');
  assert.equal(validateDomainInput('.ghost.ai').reason, 'leading_or_trailing_dot');
  assert.equal(validateDomainInput('ghost').reason, 'missing_tld');
  assert.equal(validateDomainInput('192.168.1.1').reason, 'ip_address');
  assert.equal(validateDomainInput('ghost_ai.com').reason, 'invalid_characters');
  assert.equal(validateDomainInput('-ghost.ai').reason, 'hyphen_boundary');
  assert.equal(validateDomainInput('ghost .ai').reason, 'whitespace');
  assert.equal(validateDomainInput('ghost.123').reason, 'invalid_tld');
});
