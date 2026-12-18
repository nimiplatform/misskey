import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk/app';
import { extractHashtagsFromMfm, stripMfmToPlainText } from '@/misskey/mfm';
import { normalizeVisibility, type MisskeyNote, type NoteVisibility } from '@/misskey/types';

export const COPILOT_MAX_TOKENS = 2048;

export type CopilotMode = 'draft-note' | 'timeline-digest';

export interface ParsedMfmNoteDraft {
  readonly text: string;
  readonly cw?: string;
  readonly visibility: NoteVisibility;
  readonly hashtags: readonly string[];
  readonly suggestedReactions: readonly string[];
  readonly threadReplies: readonly string[];
}

export interface ParsedTimelineDigest {
  readonly headline: string;
  readonly summary: string;
  readonly highlights: readonly string[];
  readonly trendingTags: readonly string[];
  readonly suggestedReactions: readonly string[];
}

export const SAMPLE_DRAFT_BRIEF =
  'Announce our cozy weekend pixel-art emoji pack for the local Fediverse community—include a warm MFM sparkle opener, lime accent highlight, optional playful spoiler, and an inviting question for replies.';

export const SAMPLE_DIGEST_BRIEF =
  'Highlight the warmest creative builds, MFM experiments, and IndieWeb reflections from this timeline so I can post a friendly weekly recap note.';

/**
 * Robustly extracts a JSON object string from fenced Markdown blocks (```json ... ```)
 * or prose-wrapped responses.
 */
export function extractJsonCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Try all fenced code blocks first, preferring explicit json blocks.
  const fenceRegex = /```(json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  let fallbackFence = '';
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    const lang = (match[1] ?? '').toLowerCase();
    const content = match[2].trim();
    if (!content) continue;
    if (lang === 'json' && content.startsWith('{')) {
      return content;
    }
    if (!fallbackFence && content.startsWith('{')) {
      fallbackFence = content;
    }
  }
  if (fallbackFence) return fallbackFence;

  // Fallback: locate outermost balanced braces.
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return trimmed.slice(start, end + 1);
  }
  return trimmed;
}

function normalizeTagList(value: unknown, limit = 6): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .map((item) => String(item ?? '').trim().replace(/^#/, '').replace(/\s+/g, ''))
        .filter(Boolean)
        .map((tag) => tag.toLowerCase()),
    ),
  ].slice(0, limit);
}

function normalizeEmojiList(value: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  const cleaned = [
    ...new Set(
      value
        .map((item) => String(item ?? '').trim())
        .filter((item) => item.length > 0 && item.length <= 8),
    ),
  ].slice(0, 6);
  return cleaned.length > 0 ? cleaned : [...fallback];
}

function normalizeStringArray(value: unknown, limit = 6): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
    .slice(0, limit);
}

export function buildMfmNoteDraftMessages(
  brief: string,
  recentHashtags: readonly string[] = [],
): NimiLocalAppTextMessage[] {
  const systemPrompt = [
    'You are the Misskey AI Fediverse Studio assistant.',
    'Write a joyful, authentic Misskey note (and optional short thread follow-ups if requested) using tasteful MFM (Misskey Flavored Markup).',
    'Supported MFM syntax: **bold**, *italic*, `code`, ?<inline spoiler>?, $[fg.color=86b300 accented text], $[sparkle glowing text], $[jelly playful bounce], $[shake jitter], and #Hashtags.',
    'Keep MFM expressive yet readable—use 1–3 tasteful flourishes instead of clutter.',
    'Return ONLY valid JSON inside a ```json fenced block with keys:',
    '  "text": string (the complete ready-to-post MFM note including relevant #Hashtags),',
    '  "cw": string (short Content Warning label if appropriate, else ""),',
    '  "visibility": "public" | "home" | "followers" | "specified",',
    '  "hashtags": string[] (3-5 lowercase hashtags without #),',
    '  "suggestedReactions": string[] (3-5 fitting single emoji characters like ["✨","💚","🎉"]),',
    '  "threadReplies": string[] (0-2 optional concise follow-up notes if the brief calls for a thread).',
  ].join('\n');

  const tagContext =
    recentHashtags.length > 0
      ? `Active community hashtags: ${recentHashtags.map((t) => `#${t}`).join(', ')}`
      : 'Active community hashtags: #Misskey, #Fediverse, #MFM';

  const userPrompt = [
    tagContext,
    '',
    'User Note Brief:',
    brief.trim(),
  ].join('\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: userPrompt },
  ];
}

export function parseMfmNoteDraftResponse(
  rawText: string,
  fallbackBrief: string,
): ParsedMfmNoteDraft {
  const trimmed = rawText.trim();
  const defaultReactions = ['✨', '💚', '🎉'];

  if (!trimmed) {
    return {
      text: fallbackBrief.trim(),
      visibility: 'public',
      hashtags: extractHashtagsFromMfm(fallbackBrief),
      suggestedReactions: defaultReactions,
      threadReplies: [],
    };
  }

  const candidate = extractJsonCandidate(trimmed);
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const text =
        typeof parsed.text === 'string' && parsed.text.trim()
          ? parsed.text.trim()
          : typeof parsed.note === 'string' && parsed.note.trim()
            ? parsed.note.trim()
            : '';

      if (text) {
        const cw =
          typeof parsed.cw === 'string' && parsed.cw.trim()
            ? parsed.cw.trim()
            : undefined;
        const hashtags = [
          ...new Set([
            ...extractHashtagsFromMfm(text),
            ...normalizeTagList(parsed.hashtags, 6),
          ]),
        ];
        return {
          text,
          cw,
          visibility: normalizeVisibility(parsed.visibility),
          hashtags,
          suggestedReactions: normalizeEmojiList(
            parsed.suggestedReactions,
            defaultReactions,
          ),
          threadReplies: normalizeStringArray(parsed.threadReplies, 3),
        };
      }
    }
  } catch {
    // Graceful plain-text / MFM fallback below.
  }

  const cleanedText = trimmed
    .replace(/^```(?:json|markdown|md|mfm)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  return {
    text: cleanedText || fallbackBrief.trim(),
    visibility: 'public',
    hashtags: extractHashtagsFromMfm(cleanedText),
    suggestedReactions: defaultReactions,
    threadReplies: [],
  };
}

export function buildTimelineDigestMessages(
  scopeLabel: string,
  notes: readonly MisskeyNote[],
  angle = '',
): NimiLocalAppTextMessage[] {
  const excerpt = notes
    .filter((note) => note.status === 'published')
    .slice(0, 18)
    .map((note) => {
      const plain = stripMfmToPlainText(note.text).replace(/\s+/g, ' ').slice(0, 220);
      const cwPart = note.cw ? ` [CW: ${note.cw}]` : '';
      const reactionCount = Object.values(note.reactions).reduce((a, b) => a + b, 0);
      const tagsPart = note.tags.length > 0 ? ` (${note.tags.map((t) => `#${t}`).join(' ')})` : '';
      return `- ${note.author.displayName} (${note.author.handle})${cwPart} [${reactionCount} reactions]: ${plain}${tagsPart}`;
    });

  const systemPrompt = [
    'You are the Misskey AI Fediverse Studio Timeline Digest assistant.',
    'Summarize the provided Fediverse timeline or Antenna notes into a friendly, grounded digest.',
    'Only reference posts, topics, handles, and hashtags actually present in the provided notes.',
    'Return ONLY valid JSON inside a ```json fenced block with keys:',
    '  "headline": string (bright concise digest headline),',
    '  "summary": string (2-3 crisp sentences capturing the mood and themes of the feed),',
    '  "highlights": string[] (3-5 grounded bullet points citing specific topics or handles),',
    '  "trendingTags": string[] (3-6 lowercase hashtags without #),',
    '  "suggestedReactions": string[] (3-4 fitting emoji characters).',
  ].join('\n');

  const userPrompt = [
    `Active Stream: ${scopeLabel}`,
    angle.trim()
      ? `Digest Focus: ${angle.trim()}`
      : 'Digest Focus: Highlight standout creative posts, polls, and conversations.',
    '',
    `Notes (${excerpt.length} items):`,
    ...excerpt,
  ].join('\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: userPrompt },
  ];
}

export function parseTimelineDigestResponse(
  rawText: string,
  fallbackScope: string,
  sourceNotes: readonly MisskeyNote[] = [],
): ParsedTimelineDigest {
  const trimmed = rawText.trim();
  const fallbackReactions = ['📡', '✨', '💚'];
  const fallbackTags = [
    ...new Set(sourceNotes.flatMap((n) => n.tags.map((t) => t.toLowerCase()))),
  ].slice(0, 5);

  if (!trimmed) {
    return {
      headline: `${fallbackScope} Digest`,
      summary: '',
      highlights: [],
      trendingTags: fallbackTags,
      suggestedReactions: fallbackReactions,
    };
  }

  const candidate = extractJsonCandidate(trimmed);
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const headline =
        typeof parsed.headline === 'string' && parsed.headline.trim()
          ? parsed.headline.trim()
          : `${fallbackScope} Digest`;
      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : '';
      const highlights = normalizeStringArray(parsed.highlights, 6);
      const trendingTags = normalizeTagList(parsed.trendingTags, 6);
      if (summary || highlights.length > 0) {
        return {
          headline,
          summary,
          highlights,
          trendingTags: trendingTags.length > 0 ? trendingTags : fallbackTags,
          suggestedReactions: normalizeEmojiList(
            parsed.suggestedReactions,
            fallbackReactions,
          ),
        };
      }
    }
  } catch {
    // Graceful Markdown/plain-text fallback below.
  }

  const lines = trimmed.split(/\r?\n/).map((line) => line.trim());
  let headline = `${fallbackScope} Digest`;
  const highlights: string[] = [];
  const paragraphs: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith('```')) continue;
    if (/^#{1,3}\s+/.test(line) && headline === `${fallbackScope} Digest`) {
      headline = line.replace(/^#{1,3}\s+/, '').trim();
    } else if (/^[-*•]\s+/.test(line)) {
      highlights.push(line.replace(/^[-*•]\s+/, '').trim());
    } else {
      paragraphs.push(line);
    }
  }

  return {
    headline,
    summary: paragraphs.join(' ') || trimmed,
    highlights: highlights.slice(0, 6),
    trendingTags: fallbackTags,
    suggestedReactions: fallbackReactions,
  };
}

export function digestToPublishableMfm(digest: ParsedTimelineDigest): string {
  const parts: string[] = [`$[sparkle ✨ **${digest.headline}**]`];
  if (digest.summary) {
    parts.push('', digest.summary);
  }
  if (digest.highlights.length > 0) {
    parts.push('', ...digest.highlights.map((item) => `• ${item}`));
  }
  if (digest.trendingTags.length > 0) {
    parts.push('', digest.trendingTags.map((tag) => `#${tag}`).join(' '));
  }
  return parts.join('\n').trim();
}
