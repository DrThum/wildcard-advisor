/**
 * The smallest element helper that keeps the rest of the UI readable.
 *
 * Everything here builds nodes and sets `textContent`; nothing assembles markup
 * from strings. Card names, descriptions and the model's own prose all come
 * from outside this codebase, so `innerHTML` would be an injection surface for
 * no benefit -- and the placeholder shell's template literals are exactly what
 * this replaces.
 */

type Child = Node | string | null | undefined | false;

interface Attrs {
  readonly class?: string;
  readonly text?: string;
  readonly type?: string;
  readonly id?: string;
  readonly title?: string;
  readonly href?: string;
  readonly value?: string;
  readonly placeholder?: string;
  readonly for?: string;
  readonly rows?: string;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly open?: boolean;
  readonly autocomplete?: string;
  readonly rel?: string;
  readonly target?: string;
  readonly spellcheck?: string;
  readonly 'aria-label'?: string;
  readonly 'aria-live'?: string;
  readonly 'data-spell'?: string;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: readonly Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (key === 'text') node.textContent = String(value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }

  return node;
}

export function clear(node: HTMLElement): void {
  node.replaceChildren();
}

/** Throws rather than returning null: a missing mount point is a build bug. */
export function must<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`missing element: ${selector}`);
  return found;
}
