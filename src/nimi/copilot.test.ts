import { describe, expect, it, vi } from 'vitest';
import {
  buildMfmNoteDraftMessages,
  buildTimelineDigestMessages,
  COPILOT_MAX_TOKENS,
  digestToPublishableMfm,
  extractJsonCandidate,
  parseMfmNoteDraftResponse,
  parseTimelineDigestResponse,
  SAMPLE_DRAFT_BRIEF,
} from './copilot';
import { SLOT_FEDIVERSE_COPILOT, streamFediverseTurn } from './adapter';
import { createStarterNotes } from '@/misskey/seed';

describe('AI Fediverse Studio Copilot Helpers', () => {
  it('configures generous 2048 maxTokens and builds grounded MFM draft & digest prompts', () => {
    expect(COPILOT_MAX_TOKENS).toBe(2048);

    const draftMsgs = buildMfmNoteDraftMessages(SAMPLE_DRAFT_BRIEF, ['misskey', 'mfm']);
    expect(draftMsgs).toHaveLength(2);
    expect(draftMsgs[0].role).toBe('system');
    expect(draftMsgs[1].text).toContain('#misskey');

    const digestMsgs = buildTimelineDigestMessages('Home Timeline', createStarterNotes());
    expect(digestMsgs).toHaveLength(2);
    expect(digestMsgs[1].text).toContain('Active Stream: Home Timeline');
  });

  it('extracts fenced JSON robustly even when surrounded by conversational prose', () => {
    const raw = [
      'Here is your Misskey note draft:',
      '```json',
      JSON.stringify({
        text: '$[sparkle ✨ Pixel Emoji Pack v4 is live!] Drop a reply with your favorite sprite. #PixelArt #Misskey',
        cw: '',
        visibility: 'public',
        hashtags: ['pixelart', 'misskey', 'fediverse'],
        suggestedReactions: ['🐱', '✨', '💚'],
        threadReplies: ['Bonus tip: try `$[jelly 🐱]` for extra bounce!'],
      }),
      '```',
      'Hope you enjoy posting it!',
    ].join('\n');

    expect(extractJsonCandidate(raw).startsWith('{')).toBe(true);

    const parsed = parseMfmNoteDraftResponse(raw, 'fallback');
    expect(parsed.text).toContain('$[sparkle');
    expect(parsed.cw).toBeUndefined();
    expect(parsed.visibility).toBe('public');
    expect(parsed.hashtags).toContain('pixelart');
    expect(parsed.hashtags).toContain('fediverse');
    expect(parsed.suggestedReactions).toEqual(['🐱', '✨', '💚']);
    expect(parsed.threadReplies).toHaveLength(1);
  });

  it('falls back gracefully when draft output is plain MFM text instead of JSON', () => {
    const parsed = parseMfmNoteDraftResponse(
      '$[jelly Cozy Sunday check-in!] Brewing tea and tagging #CalmWeb #Misskey',
      'fallback brief',
    );
    expect(parsed.text).toContain('$[jelly Cozy Sunday check-in!]');
    expect(parsed.hashtags).toEqual(['calmweb', 'misskey']);
    expect(parsed.suggestedReactions.length).toBeGreaterThan(0);
  });

  it('parses Timeline Digest JSON and Markdown fallbacks and formats publishable MFM', () => {
    const digestRaw = `\`\`\`json
    {
      "headline": "Cozy Weekend Fediverse Highlights",
      "summary": "MFM typography experiments, pixel cat emojis, and modular synth notes lit up the studio.",
      "highlights": [
        "Mikan Design polled favorite MFM flourishes",
        "Yuzu Pixelworks dropped 24 mint-green pixel reaction sprites"
      ],
      "trendingTags": ["mfm", "pixelart", "fediverse"],
      "suggestedReactions": ["📡", "✨", "💚"]
    }
    \`\`\``;

    const parsed = parseTimelineDigestResponse(digestRaw, 'Home Timeline');
    expect(parsed.headline).toBe('Cozy Weekend Fediverse Highlights');
    expect(parsed.highlights).toHaveLength(2);
    expect(parsed.trendingTags).toEqual(['mfm', 'pixelart', 'fediverse']);

    const publishable = digestToPublishableMfm(parsed);
    expect(publishable).toContain('$[sparkle ✨ **Cozy Weekend Fediverse Highlights**]');
    expect(publishable).toContain('#mfm #pixelart #fediverse');

    // Markdown fallback
    const mdFallback = parseTimelineDigestResponse(
      '## Weekly Recap\nGreat vibes across the local studio.\n- Pixel emoji drop\n- Ramen walk',
      'Home Timeline',
      createStarterNotes(),
    );
    expect(mdFallback.headline).toBe('Weekly Recap');
    expect(mdFallback.highlights).toEqual(['Pixel emoji drop', 'Ramen walk']);
  });

  it('calls requireNimiRuntime with AI Fediverse Studio and fediverse_copilot slotId and streams text', async () => {
    const scopeController = new AbortController();
    const cancel = vi.fn().mockResolvedValue(undefined);
    const streamTurn = vi.fn().mockResolvedValue({
      cancel,
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: '{"text":"Hello ' };
        yield { type: 'delta', text: '#Misskey"}' };
        yield { type: 'completed' };
      },
    });
    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: scopeController.signal,
        client: { ai: { text: { streamTurn } } },
      },
    });

    const deltas: string[] = [];
    const result = await streamFediverseTurn({
      feature: 'AI Fediverse Studio',
      messages: [{ role: 'user', text: 'Draft a greeting' }],
      onDelta: (chunk) => deltas.push(chunk),
      requireRuntimeFn,
    });

    expect(requireRuntimeFn).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: 'AI Fediverse Studio',
        slotId: SLOT_FEDIVERSE_COPILOT,
      }),
    );
    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: SLOT_FEDIVERSE_COPILOT },
        maxTokens: 2048,
      }),
    );
    expect(result).toEqual({ status: 'completed', text: '{"text":"Hello #Misskey"}' });
    expect(deltas).toEqual(['{"text":"Hello ', '#Misskey"}']);
  });
});
