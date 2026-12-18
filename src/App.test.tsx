import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { NimiShellElement } from '@nimiplatform/app-shell';
import { App } from './App';
import { MISSKEY_STORAGE_KEY } from './misskey/seed';
import { attachPassiveNimiLifecycle } from './nimi/adapter';

describe('Misskey Local Studio UI, AI Publish Flow & Passive Lifecycle', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders 10 preloaded notes, navigation hooks, and zero nimi-model-pill before opening AI drawer', () => {
    const { container } = render(<App />);

    expect(screen.getByTestId('mk-note-count')).toHaveTextContent('10 notes');
    expect(screen.getByTestId('mk-nav-home')).toBeInTheDocument();
    expect(screen.getByTestId('mk-nav-antennas')).toBeInTheDocument();
    expect(screen.getByTestId('mk-nav-clips')).toBeInTheDocument();
    expect(screen.getByTestId('mk-open-ai-btn')).toBeInTheDocument();
    expect(container.querySelector('nimi-model-pill')).toBeNull();
  });

  it('navigates between Home, Antennas, Clips, and Drafts and supports live poll voting & reaction toggles', () => {
    render(<App />);

    // Vote in interactive poll on Home timeline
    const sparkleOption = screen.getByRole('button', {
      name: /Sparkle glow/i,
    });
    expect(sparkleOption).toHaveTextContent('(31)');
    fireEvent.click(sparkleOption);
    expect(sparkleOption).toHaveTextContent('(32)');

    // Toggle emoji reaction live
    const greenHeartBtn = screen.getByRole('button', {
      name: 'React with 💚 (18)',
    });
    fireEvent.click(greenHeartBtn);
    expect(
      screen.getByRole('button', { name: 'React with 💚 (17)' }),
    ).toBeInTheDocument();

    // Switch to Antennas & Clips
    fireEvent.click(screen.getByTestId('mk-nav-antennas'));
    expect(screen.getByText(/Antenna: MFM & Creative UI/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mk-nav-clips'));
    expect(screen.getByText(/Clip: Fediverse Craft/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mk-nav-home'));
    expect(screen.getByText('Home Timeline')).toBeInTheDocument();
  });

  it('opens AI Fediverse Studio drawer, loads sample brief, generates MFM note with 2048 maxTokens, and posts to live feed', async () => {
    const mockStream = vi.fn().mockImplementation(async ({ onDelta }) => {
      const fenced = [
        '```json',
        JSON.stringify({
          text: '$[sparkle ✨ Weekend Pixel Emoji Pack is out!] Try $[fg.color=86b300 fresh lime sprites] in your notes. #PixelArt #Misskey #Fediverse',
          cw: 'New pixel sprite drop',
          visibility: 'public',
          hashtags: ['pixelart', 'misskey', 'fediverse'],
          suggestedReactions: ['🐱', '✨', '💚'],
          threadReplies: [],
        }),
        '```',
      ].join('\n');
      onDelta(fenced, fenced);
      return { status: 'completed', text: fenced };
    });

    const { container } = render(<App streamTurnFn={mockStream} />);

    fireEvent.click(screen.getByTestId('mk-open-ai-btn'));
    expect(screen.getByTestId('mk-ai-drawer')).toBeInTheDocument();

    const pill = container.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe('fediverse_copilot');

    fireEvent.click(screen.getByTestId('mk-ai-sample-btn'));
    expect((screen.getByTestId('mk-ai-input') as HTMLTextAreaElement).value).toContain(
      'pixel-art emoji pack',
    );

    fireEvent.click(screen.getByTestId('mk-ai-generate-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('mk-ai-publish-btn')).toBeInTheDocument();
    });

    expect(mockStream).toHaveBeenCalledWith(
      expect.objectContaining({
        maxTokens: 2048,
      }),
    );

    fireEvent.click(screen.getByTestId('mk-ai-publish-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('mk-note-count')).toHaveTextContent('11 notes');
    });

    const persisted = JSON.parse(
      window.localStorage.getItem(MISSKEY_STORAGE_KEY) || '{}',
    );
    const published = (persisted.notes || []).filter(
      (n: { status: string }) => n.status === 'published',
    );
    expect(published).toHaveLength(11);
  });

  it('surfaces mk-ai-error cleanly when runtime connection is required', async () => {
    const mockStream = vi.fn().mockResolvedValue({ status: 'connection-required' });

    render(<App streamTurnFn={mockStream} />);
    fireEvent.click(screen.getByTestId('mk-open-ai-btn'));
    fireEvent.click(screen.getByTestId('mk-ai-sample-btn'));
    fireEvent.click(screen.getByTestId('mk-ai-generate-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('mk-ai-error')).toHaveTextContent(
        /Connect your Nimi PC/i,
      );
    });
  });

  it('retains all local notes, clips, and drafts on transient nimi:scope-change disconnect while aborting in-flight AI work', () => {
    const fakeShell = document.createElement('div') as unknown as NimiShellElement;
    const onAbort = vi.fn();
    const onCleared = vi.fn();

    const detach = attachPassiveNimiLifecycle(
      {
        onAbortInFlightWork: onAbort,
        onAccountSessionCleared: onCleared,
      },
      { shell: fakeShell },
    );

    render(<App />);
    expect(screen.getByTestId('mk-note-count')).toHaveTextContent('10 notes');

    // Transient disconnect: scope: null, retained: true
    fakeShell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, retained: true, reason: 'transient-disconnect' },
      }),
    );

    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(onCleared).not.toHaveBeenCalled();
    expect(screen.getByTestId('mk-note-count')).toHaveTextContent('10 notes');

    // Local notes, antennas, and clips stay persisted in localStorage
    const persisted = JSON.parse(
      window.localStorage.getItem(MISSKEY_STORAGE_KEY) || '{}',
    );
    expect(persisted.notes).toHaveLength(12);
    expect(persisted.clips).toHaveLength(3);
    expect(persisted.antennas).toHaveLength(3);

    detach();
  });

  it('supports CW collapse toggles and publishing a new MFM note directly from the composer', () => {
    render(<App />);

    // CW note body is collapsed initially and expands on click
    expect(screen.queryByText(/Analog drift \+ rain on the window/i)).toBeNull();
    const showButtons = screen.getAllByRole('button', { name: /Show content/i });
    fireEvent.click(showButtons[0]);
    expect(screen.getByText(/Analog drift \+ rain on the window/i)).toBeInTheDocument();

    // Compose and publish a new note locally
    const composer = screen.getByLabelText('Compose a note');
    fireEvent.change(composer, {
      target: { value: '$[sparkle Fresh local note] testing #Misskey' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Note$/i }));

    expect(screen.getByTestId('mk-note-count')).toHaveTextContent('11 notes');
    expect(screen.getByText('Fresh local note')).toBeInTheDocument();
  });
});
