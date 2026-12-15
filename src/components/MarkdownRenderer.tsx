import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Terminal } from 'lucide-react';
import { isSafeHttpUrl, parseMarkdownBlocks } from '../utils/markdown';
import { triggerHaptic } from '../lib/clientUtils';
import type { Citation } from '../types/ghost';

interface MarkdownRendererProps {
  content: string;
  executedCode?: string;
  executionOutput?: string;
  citations?: Citation[];
}

function renderInlineSegments(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Match [label](url), `code`, or **bold**
  const tokenRegex = /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`b-${keyCounter++}`} className="font-semibold text-[#EDEDF5]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`c-${keyCounter++}`}
          className="rounded bg-[#1E1E2A] px-1.5 py-0.5 font-mono text-[13px] text-cyan-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeHttpUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={`a-${keyCounter++}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cyan-400 underline decoration-cyan-400/40 underline-offset-2 hover:text-cyan-300"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(linkMatch ? linkMatch[1] : token);
      }
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

const CodeBlockCard: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      triggerHaptic(8);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-2xl border border-[#24242F] bg-[#0D0D14]">
      <div className="flex items-center justify-between border-b border-[#24242F] bg-[#14141C] px-3.5 py-2">
        <span className="font-mono text-xs text-[#9A9AB0]">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${language || 'code'} block`}
          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-[#EDEDF5] transition-colors hover:bg-[#24242F]"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-cyan-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5 text-[#9A9AB0]" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-relaxed text-[#EDEDF5]">
        <code>{code}</code>
      </pre>
    </div>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  executedCode,
  executionOutput,
  citations,
}) => {
  const blocks = parseMarkdownBlocks(content);
  const safeCitations = (citations ?? []).filter((c) => isSafeHttpUrl(c.uri));

  return (
    <div className="space-y-2.5 text-[15px] leading-relaxed text-[#EDEDF5]">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          const Tag = block.level === 1 ? 'h2' : block.level === 2 ? 'h3' : 'h4';
          const sizeCls =
            block.level === 1
              ? 'text-lg font-semibold mt-3'
              : block.level === 2
                ? 'text-base font-semibold mt-2.5'
                : 'text-sm font-semibold mt-2';
          return (
            <Tag key={idx} className={`${sizeCls} font-display text-[#EDEDF5]`}>
              {renderInlineSegments(block.text)}
            </Tag>
          );
        }

        if (block.type === 'code') {
          return <CodeBlockCard key={idx} language={block.language} code={block.code} />;
        }

        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag
              key={idx}
              className={`space-y-1.5 pl-5 ${
                block.ordered ? 'list-decimal' : 'list-disc'
              } text-[#D9D9E8]`}
            >
              {block.items.map((item, i) => (
                <li key={i}>{renderInlineSegments(item)}</li>
              ))}
            </ListTag>
          );
        }

        return (
          <p key={idx} className="whitespace-pre-wrap text-[#E2E2EE]">
            {renderInlineSegments(block.text)}
          </p>
        );
      })}

      {executedCode && <CodeBlockCard language="python (executed)" code={executedCode} />}

      {executionOutput && (
        <div className="my-2.5 overflow-hidden rounded-2xl border border-[#24242F] bg-[#0D0D14]">
          <div className="flex items-center gap-2 border-b border-[#24242F] bg-[#14141C] px-3.5 py-2 text-xs text-cyan-300">
            <Terminal className="h-3.5 w-3.5" />
            <span className="font-mono">Execution Output</span>
          </div>
          <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-[#EDEDF5]">
            {executionOutput}
          </pre>
        </div>
      )}

      {safeCitations.length > 0 && (
        <div className="mt-3 border-t border-[#24242F] pt-2.5">
          <div className="mb-1.5 text-xs font-medium text-[#9A9AB0]">Sources</div>
          <div className="flex flex-wrap gap-2">
            {safeCitations.map((cite, idx) => (
              <a
                key={`${cite.uri}-${idx}`}
                href={cite.uri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[36px] max-w-[240px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#14141C] px-3 py-1.5 text-xs text-[#EDEDF5] transition-colors hover:border-cyan-500/50 hover:text-cyan-300"
              >
                <span className="truncate">{cite.title || cite.uri}</span>
                <ExternalLink className="h-3 w-3 shrink-0 text-[#9A9AB0]" />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
