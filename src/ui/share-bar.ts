/**
 * The two controls a shared build needs: copy a link out, paste one in.
 *
 * Kept apart from `advice-view.ts`, which builds DOM and nothing else. This has
 * click handlers, clipboard access and its own status line, and mixing that into
 * a pure renderer is how the renderer stops being testable without a DOM.
 *
 * There are two copy buttons, for the two kinds of link `encodeShare` makes: the
 * full build with its reasoning, and a much shorter "build-only" link that drops
 * the prose. Both reveal the link in a selectable field as well as writing it to
 * the clipboard. `navigator.clipboard` is unavailable over plain HTTP and can be
 * refused outright, so the visible field is not a fallback bolted on after a
 * failure — it is the path that always works, with the clipboard write as the
 * convenience on top.
 *
 * Import is deliberately a second door onto the same decoder. A link is the
 * primary way to share, but chat clients wrap and truncate long URLs, and the
 * thing a player rescues from that is a bare code.
 */

import { h } from './dom.ts';

export interface ShareBar {
  readonly element: HTMLElement;
  /** Shown only when there is a build on screen to link to. */
  setShareable(shareable: boolean): void;
}

/** Which kind of link to build: the whole thing, or the cards and Path only. */
export type ShareKind = 'full' | 'compact';

export interface ShareBarHandlers {
  /** The link to this build. Throws with a displayable message if it cannot be made. */
  linkToBuild: (kind: ShareKind) => Promise<string>;
  /** Renders the imported build. Returns the message to show; throws to report a bad code. */
  importCode: (code: string) => Promise<string>;
}

export function createShareBar(handlers: ShareBarHandlers): ShareBar {
  const copy = h('button', { type: 'button', class: 'ghost', text: 'Copy link to this build' });
  const copyCompact = h('button', {
    type: 'button',
    class: 'ghost',
    text: 'Copy build-only link',
    title: 'A much shorter link — the cards and Path, without the written reasoning',
  });
  const link = h('input', {
    class: 'field share-link',
    type: 'text',
    'aria-label': 'Link to this build',
    hidden: true,
  });
  link.readOnly = true;

  const paste = h('textarea', {
    class: 'field share-import',
    rows: '2',
    placeholder: 'Paste a build link or code…',
    'aria-label': 'A build link or code to import',
    spellcheck: 'false',
  });
  const importButton = h('button', { type: 'button', class: 'ghost', text: 'Import' });
  const status = h('p', { class: 'message', 'aria-live': 'polite' });

  const shareRow = h('div', { class: 'row share-row' }, [copy, copyCompact]);

  const element = h('section', { class: 'share' }, [
    shareRow,
    link,
    h('details', { class: 'share-import-box' }, [
      h('summary', { text: 'Open a build someone shared' }),
      h('p', {
        class: 'note',
        text:
          'Paste the whole link, or just the code from it. Every card is checked against this ' +
          'site’s card pool before anything is shown — a link from an older season is refused ' +
          'rather than read as if the card ids still meant the same spells.',
      }),
      paste,
      h('div', { class: 'row' }, [importButton]),
    ]),
    status,
  ]);

  shareRow.hidden = true;

  function say(text: string, kind: 'info' | 'error' = 'info'): void {
    status.textContent = text;
    status.className = kind === 'error' ? 'message error' : 'message';
  }

  function wireCopy(button: HTMLButtonElement, kind: ShareKind, onCopied: string): void {
    button.addEventListener('click', () => {
      // Both buttons off while either is working: they share the one link field
      // and status line, so letting the other fire mid-flight would race them.
      copy.disabled = true;
      copyCompact.disabled = true;
      void handlers
        .linkToBuild(kind)
        .then(async (url) => {
          link.value = url;
          link.hidden = false;
          link.select();
          try {
            await navigator.clipboard.writeText(url);
            say(onCopied);
          } catch {
            say(
              'Copy the link above — this browser would not let the page write to the clipboard.',
            );
          }
        })
        .catch((error: unknown) => {
          say(message(error), 'error');
        })
        .finally(() => {
          copy.disabled = false;
          copyCompact.disabled = false;
        });
    });
  }

  wireCopy(copy, 'full', 'Link copied. It carries the whole build — no server involved.');
  wireCopy(
    copyCompact,
    'compact',
    'Build-only link copied. Much shorter — it carries the cards and Path, but not the written ' +
      'reasoning.',
  );

  importButton.addEventListener('click', () => {
    const code = paste.value;
    if (code.trim().length === 0) {
      say('Paste a build link or code first.', 'error');
      return;
    }
    importButton.disabled = true;
    void handlers
      .importCode(code)
      .then((text) => {
        say(text);
        paste.value = '';
      })
      .catch((error: unknown) => {
        say(message(error), 'error');
      })
      .finally(() => {
        importButton.disabled = false;
      });
  });

  return {
    element,
    setShareable(shareable: boolean): void {
      shareRow.hidden = !shareable;
      if (!shareable) {
        link.hidden = true;
        link.value = '';
      }
    },
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
