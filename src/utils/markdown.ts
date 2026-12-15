import type { ChatSession } from '../types/ghost';

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'paragraph'; text: string };

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const language = fenceMatch[1] || 'text';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].startsWith('```')) {
        i++;
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Blank line
    if (line.trim() === '') {
      i++;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    // Unordered or ordered list
    const isUl = /^\s*[-*]\s+/.test(line);
    const isOl = /^\s*\d+\.\s+/.test(line);
    if (isUl || isOl) {
      const ordered = isOl;
      const items: string[] = [];
      while (
        i < lines.length &&
        (ordered ? /^\s*\d+\.\s+/.test(lines[i]) : /^\s*[-*]\s+/.test(lines[i]))
      ) {
        items.push(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph (gather consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].startsWith('```') &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatChatAsMarkdown(session: ChatSession): string {
  const lines: string[] = [
    `# ${session.title}`,
    `Exported from @GHOST AI · ${new Date(session.updatedAt).toISOString()}`,
    '',
  ];

  for (const msg of session.messages) {
    const roleLabel = msg.role === 'user' ? 'You' : '@GHOST AI';
    const meta = msg.modelUsed ? ` (${msg.speedMode ?? 'fast'} · ${msg.modelUsed})` : '';
    lines.push(`## ${roleLabel}${meta}`);
    lines.push('');
    lines.push(msg.content);
    if (msg.citations && msg.citations.length > 0) {
      lines.push('');
      lines.push('**Sources:**');
      for (const c of msg.citations) {
        if (isSafeHttpUrl(c.uri)) {
          lines.push(`- [${c.title || c.uri}](${c.uri})`);
        }
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function formatChatAsPlainText(session: ChatSession): string {
  const lines: string[] = [session.title, '='.repeat(Math.min(48, session.title.length)), ''];
  for (const msg of session.messages) {
    const roleLabel = msg.role === 'user' ? 'YOU' : '@GHOST AI';
    lines.push(`[${roleLabel}]`);
    lines.push(msg.content);
    lines.push('');
  }
  return lines.join('\n');
}
