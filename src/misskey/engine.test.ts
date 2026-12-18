import { describe, expect, it } from 'vitest';
import {
  exportActivityPubArchiveJson,
  exportMarkdownArchive,
  importActivityPubArchiveJson,
  importMarkdownArchive,
  matchesAntenna,
  toggleNoteClip,
  toggleNoteReaction,
  voteNotePoll,
} from './engine';
import { createStarterWorkspace } from './seed';
import type { Antenna } from './types';

describe('Misskey Local Studio Engine', () => {
  it('matches notes accurately against Antenna include/exclude rules and ignores drafts', () => {
    const workspace = createStarterWorkspace();
    const antenna: Antenna = {
      id: 'ant-test',
      name: 'MFM without Spoilers',
      description: 'Test',
      icon: '📡',
      includeKeywords: ['mfm', 'pixelart'],
      excludeKeywords: ['spoiler'],
    };

    const matched = workspace.notes.filter((note) => matchesAntenna(note, antenna));
    expect(matched.length).toBeGreaterThan(0);
    // Draft note contains #MFM but must never match published Antenna stream
    expect(matched.some((n) => n.status !== 'published')).toBe(false);
    // Poll note mentions "spoilers" in choice text -> excluded? Wait: check note text exclusion
    const draftNote = workspace.notes.find((n) => n.status === 'draft')!;
    expect(matchesAntenna(draftNote, antenna)).toBe(false);

    const strictAntenna: Antenna = {
      id: 'ant-case',
      name: 'Strict Case',
      description: 'Case sensitive test',
      icon: '🔍',
      includeKeywords: ['Misskey'],
      excludeKeywords: ['yuzu'],
      caseSensitive: true,
    };
    const welcomeNote = workspace.notes.find((n) => n.id === 'note-welcome-studio')!;
    const ramenNote = workspace.notes.find((n) => n.id === 'note-ramen-spoiler')!;
    expect(matchesAntenna(welcomeNote, strictAntenna)).toBe(true);
    expect(matchesAntenna(ramenNote, strictAntenna)).toBe(false);
  });

  it('toggles custom emoji reactions accurately and removes zero-count keys', () => {
    const workspace = createStarterWorkspace();
    const note = workspace.notes.find((n) => n.id === 'note-welcome-studio')!;

    // Add brand new emoji reaction
    const withFire = toggleNoteReaction(note, '🔥');
    expect(withFire.reactions['🔥']).toBe(1);
    expect(withFire.myReactions).toContain('🔥');

    // Toggle it back off -> removed cleanly
    const withoutFire = toggleNoteReaction(withFire, '🔥');
    expect(withoutFire.reactions['🔥']).toBeUndefined();
    expect(withoutFire.myReactions).not.toContain('🔥');

    // Toggle off an existing reaction where count > 1 (💚 starts at 18 and user already reacted)
    const toggledGreen = toggleNoteReaction(note, '💚');
    expect(toggledGreen.reactions['💚']).toBe(17);
    expect(toggledGreen.myReactions).not.toContain('💚');
  });

  it('handles single-choice poll voting (including switching) and multi-choice poll toggling', () => {
    const workspace = createStarterWorkspace();

    // Single-choice poll
    const singlePollNote = workspace.notes.find((n) => n.id === 'note-mfm-poll')!;
    const initialC1 = singlePollNote.poll!.choices[0].votes;
    const initialC2 = singlePollNote.poll!.choices[1].votes;

    const votedC1 = voteNotePoll(singlePollNote, 'c1');
    expect(votedC1.poll!.choices[0].votes).toBe(initialC1 + 1);
    expect(votedC1.poll!.choices[0].voted).toBe(true);

    // Clicking same choice in single-choice poll is idempotent
    const votedC1Again = voteNotePoll(votedC1, 'c1');
    expect(votedC1Again.poll!.choices[0].votes).toBe(initialC1 + 1);

    // Switching vote moves vote cleanly from c1 to c2
    const switchedC2 = voteNotePoll(votedC1, 'c2');
    expect(switchedC2.poll!.choices[0].votes).toBe(initialC1);
    expect(switchedC2.poll!.choices[0].voted).toBe(false);
    expect(switchedC2.poll!.choices[1].votes).toBe(initialC2 + 1);
    expect(switchedC2.poll!.choices[1].voted).toBe(true);

    // Multi-choice poll
    const multiPollNote = workspace.notes.find((n) => n.id === 'note-weekend-multi-poll')!;
    const initW1 = multiPollNote.poll!.choices[0].votes;
    const initW2 = multiPollNote.poll!.choices[1].votes;

    const pickedTwo = voteNotePoll(voteNotePoll(multiPollNote, 'w1'), 'w2');
    expect(pickedTwo.poll!.choices[0].votes).toBe(initW1 + 1);
    expect(pickedTwo.poll!.choices[1].votes).toBe(initW2 + 1);

    const unpickedW1 = voteNotePoll(pickedTwo, 'w1');
    expect(unpickedW1.poll!.choices[0].votes).toBe(initW1);
    expect(unpickedW1.poll!.choices[1].votes).toBe(initW2 + 1);
  });

  it('toggles clip folder membership cleanly', () => {
    const workspace = createStarterWorkspace();
    const note = workspace.notes.find((n) => n.id === 'note-calm-garden')!;
    expect(note.clipIds).toEqual([]);

    const clipped = toggleNoteClip(note, 'clip-fediverse-craft');
    expect(clipped.clipIds).toEqual(['clip-fediverse-craft']);

    const unclipped = toggleNoteClip(clipped, 'clip-fediverse-craft');
    expect(unclipped.clipIds).toEqual([]);
  });

  it('round-trips ActivityPub JSON archive and imports standard ActivityPub OrderedCollection with deduplication', () => {
    const source = createStarterWorkspace();
    const exportedJson = exportActivityPubArchiveJson(source);
    const parsed = JSON.parse(exportedJson);
    expect(parsed.type).toBe('OrderedCollection');
    expect(parsed.totalItems).toBe(source.notes.length);

    // Import into an empty workspace restores notes, antennas, and clips losslessly
    const emptyTarget = {
      ...source,
      notes: [],
      antennas: [],
      clips: [],
    };
    const restored = importActivityPubArchiveJson(exportedJson, emptyTarget);
    expect(restored.importedNotes).toBe(source.notes.length);
    expect(restored.importedAntennas).toBe(3);
    expect(restored.importedClips).toBe(3);

    // Re-importing same archive skips duplicates
    const deduped = importActivityPubArchiveJson(exportedJson, restored.state);
    expect(deduped.importedNotes).toBe(0);
    expect(deduped.importedAntennas).toBe(0);

    // Import standard ActivityPub OrderedCollection (without misskeyStudio metadata)
    const externalAp = JSON.stringify({
      '@context': 'https://www.w3.org/ns/activitystreams',
      type: 'OrderedCollection',
      orderedItems: [
        {
          id: 'https://remote.example/notes/ext-99',
          type: 'Note',
          summary: 'External CW',
          _misskey_content: 'Hello from $[sparkle remote Fediverse] #ActivityPub',
          published: '2026-12-18T12:00:00.000Z',
          tag: [{ type: 'Hashtag', name: '#ActivityPub' }],
        },
      ],
    });
    const importedAp = importActivityPubArchiveJson(externalAp, source);
    expect(importedAp.importedNotes).toBe(1);
    expect(importedAp.state.notes[0].id).toBe('ext-99');
    expect(importedAp.state.notes[0].cw).toBe('External CW');
  });

  it('exports and imports Markdown archive round-trip cleanly', () => {
    const source = createStarterWorkspace();
    const markdown = exportMarkdownArchive(source);
    expect(markdown).toContain('# Misskey Local Studio Archive');
    expect(markdown).toContain('note-welcome-studio');

    const emptyTarget = { ...source, notes: [] };
    const restored = importMarkdownArchive(markdown, emptyTarget);
    expect(restored.importedNotes).toBe(source.notes.length);
    expect(restored.state.notes.some((n) => n.id === 'note-welcome-studio')).toBe(true);
  });
});
