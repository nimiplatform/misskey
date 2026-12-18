import React, { useMemo, useState } from 'react';
import { parseMfm, sanitizeHexColor, type MfmNode } from '@/misskey/mfm';

interface MfmRendererProps {
  readonly text: string;
  readonly onSelectHashtag?: (tag: string) => void;
  readonly className?: string;
}

function MfmSpoiler({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  const [revealed, setRevealed] = useState(false);

  return (
    <span
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((prev) => !prev);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          setRevealed((prev) => !prev);
        }
      }}
      aria-expanded={revealed}
      title={revealed ? 'Hide spoiler' : 'Click to reveal spoiler'}
      className="inline rounded-md px-1.5 py-0.5 text-left transition-all cursor-pointer"
      style={{
        backgroundColor: revealed ? 'var(--mk-accent-soft)' : 'var(--mk-fg)',
        color: revealed ? 'var(--mk-fg)' : 'transparent',
        userSelect: revealed ? 'text' : 'none',
      }}
    >
      {children}
    </span>
  );
}

function MfmBlur({ children }: { readonly children: React.ReactNode }) {
  const [clear, setClear] = useState(false);
  return (
    <span
      onClick={() => setClear((prev) => !prev)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setClear((prev) => !prev);
        }
      }}
      title={clear ? 'Click to blur' : 'Click to unblur'}
      className="inline-block cursor-pointer transition-all"
      style={{ filter: clear ? 'none' : 'blur(5px)' }}
    >
      {children}
    </span>
  );
}

function renderMfmNode(
  node: MfmNode,
  key: string,
  onSelectHashtag?: (tag: string) => void,
): React.ReactNode {
  switch (node.type) {
    case 'text':
      return <React.Fragment key={key}>{node.text}</React.Fragment>;
    case 'newline':
      return <br key={key} />;
    case 'bold':
      return (
        <strong key={key} className="font-semibold">
          {node.children.map((child, idx) =>
            renderMfmNode(child, `${key}-b-${idx}`, onSelectHashtag),
          )}
        </strong>
      );
    case 'italic':
      return (
        <em key={key} className="italic">
          {node.children.map((child, idx) =>
            renderMfmNode(child, `${key}-i-${idx}`, onSelectHashtag),
          )}
        </em>
      );
    case 'strike':
      return (
        <del key={key} className="line-through opacity-75">
          {node.children.map((child, idx) =>
            renderMfmNode(child, `${key}-s-${idx}`, onSelectHashtag),
          )}
        </del>
      );
    case 'inlineCode':
      return (
        <code
          key={key}
          className="rounded-md px-1.5 py-0.5 font-mono text-[0.86em]"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            border: '1px solid var(--mk-divider)',
            color: 'var(--mk-accent-deep)',
          }}
        >
          {node.code}
        </code>
      );
    case 'codeBlock':
      return (
        <pre
          key={key}
          className="my-2 overflow-x-auto rounded-xl p-3 font-mono text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            border: '1px solid var(--mk-divider)',
            color: 'var(--mk-fg)',
          }}
        >
          {node.lang && (
            <div
              className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--mk-fg-muted)' }}
            >
              {node.lang}
            </div>
          )}
          <code>{node.code}</code>
        </pre>
      );
    case 'quote':
      return (
        <blockquote
          key={key}
          className="my-2 rounded-r-xl border-l-[3px] py-1.5 pl-3 pr-2 text-[0.94em]"
          style={{
            borderColor: 'var(--mk-accent)',
            backgroundColor: 'var(--mk-accent-soft)',
            color: 'var(--mk-fg-secondary)',
          }}
        >
          {node.children.map((child, idx) =>
            renderMfmNode(child, `${key}-q-${idx}`, onSelectHashtag),
          )}
        </blockquote>
      );
    case 'spoiler':
      return (
        <MfmSpoiler key={key}>
          {node.children.map((child, idx) =>
            renderMfmNode(child, `${key}-sp-${idx}`, onSelectHashtag),
          )}
        </MfmSpoiler>
      );
    case 'hashtag':
      return (
        <span
          key={key}
          role={onSelectHashtag ? 'button' : undefined}
          tabIndex={onSelectHashtag ? 0 : undefined}
          onClick={(e) => {
            if (!onSelectHashtag) return;
            e.stopPropagation();
            onSelectHashtag(node.tag.toLowerCase());
          }}
          onKeyDown={(e) => {
            if (!onSelectHashtag) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              onSelectHashtag(node.tag.toLowerCase());
            }
          }}
          className="inline rounded-md px-1 py-0.5 font-medium transition-colors hover:underline cursor-pointer"
          style={{
            color: 'var(--mk-hashtag)',
            backgroundColor: 'var(--mk-hashtag-soft)',
          }}
        >
          #{node.tag}
        </span>
      );
    case 'mention':
      return (
        <span
          key={key}
          className="inline rounded-md px-1 py-0.5 font-medium"
          style={{
            color: 'var(--mk-accent-deep)',
            backgroundColor: 'var(--mk-accent-soft)',
          }}
        >
          {node.raw}
        </span>
      );
    case 'url':
      return (
        <a
          key={key}
          href={node.url}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all underline decoration-dotted underline-offset-2"
          style={{ color: 'var(--mk-link)' }}
        >
          {node.url}
        </a>
      );
    case 'fn': {
      const content = node.children.map((child, idx) =>
        renderMfmNode(child, `${key}-fn-${idx}`, onSelectHashtag),
      );
      const fnName = node.name.toLowerCase();

      if (fnName === 'fg') {
        const color = sanitizeHexColor(node.args.color) ?? 'var(--mk-accent)';
        return (
          <span key={key} className="font-semibold" style={{ color }}>
            {content}
          </span>
        );
      }

      if (fnName === 'bg') {
        const bg = sanitizeHexColor(node.args.color) ?? 'var(--mk-accent-soft)';
        return (
          <span
            key={key}
            className="rounded px-1.5 py-0.5"
            style={{ backgroundColor: bg, color: '#ffffff' }}
          >
            {content}
          </span>
        );
      }

      if (fnName === 'jelly') {
        return (
          <span key={key} className="mk-mfm-jelly font-medium">
            {content}
          </span>
        );
      }

      if (fnName === 'shake') {
        return (
          <span key={key} className="mk-mfm-shake font-medium">
            {content}
          </span>
        );
      }

      if (fnName === 'sparkle') {
        return (
          <span
            key={key}
            className="mk-mfm-sparkle font-semibold"
            style={{ color: 'var(--mk-accent-deep)' }}
          >
            {content}
          </span>
        );
      }

      if (fnName === 'bounce' || fnName === 'tada') {
        return (
          <span key={key} className="mk-mfm-bounce font-medium">
            {content}
          </span>
        );
      }

      if (fnName === 'rainbow') {
        return (
          <span key={key} className="mk-mfm-rainbow font-semibold">
            {content}
          </span>
        );
      }

      if (fnName === 'x2') {
        return (
          <span key={key} className="text-[1.25em] font-semibold">
            {content}
          </span>
        );
      }

      if (fnName === 'blur') {
        return <MfmBlur key={key}>{content}</MfmBlur>;
      }

      return <span key={key}>{content}</span>;
    }
  }
}

export function MfmRenderer({ text, onSelectHashtag, className }: MfmRendererProps) {
  const nodes = useMemo(() => parseMfm(text), [text]);

  return (
    <span
      className={`block ${
        className ??
        'text-[15px] leading-relaxed break-words whitespace-normal'
      }`}
      style={{ color: 'var(--mk-fg)' }}
    >
      {nodes.map((node, index) =>
        renderMfmNode(node, `mfm-${index}`, onSelectHashtag),
      )}
    </span>
  );
}
