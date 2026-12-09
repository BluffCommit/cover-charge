// The top of the letter, where it is filled in: "Dear [Mr.] [Ms.] [name]:". A real text
// field (so a phone brings up its keyboard) laid over the canvas on the letter's salutation
// row. The salutation is the only place the game asks; nothing here is a menu.
import type { Box } from '../layout/boxes';
import type { Fit } from '../layout/fit';

export interface LetterStrings {
  dear: string;
  mr: string;
  ms: string;
  nameHint: string;
}

export class LetterForm {
  readonly el: HTMLDivElement;
  private input: HTMLInputElement;
  private mr: HTMLButtonElement;
  private ms: HTMLButtonElement;
  private f: boolean | null = null;
  private onChange: (name: string, f: boolean | null) => void;
  private shownKey = '';

  constructor(parent: HTMLElement, s: LetterStrings, nameMax: number, onChange: (name: string, f: boolean | null) => void) {
    this.onChange = onChange;
    this.el = document.createElement('div');
    this.el.id = 'letter';
    this.el.hidden = true;
    // "Dear {sal} {name}:" -> text, the two salutations, text, the field, text.
    const [before = '', rest = ''] = s.dear.split('{sal}');
    const [between = '', after = ''] = rest.split('{name}');
    const span = (text: string) => {
      const e = document.createElement('span');
      e.textContent = text;
      return e;
    };
    const button = (label: string, f: boolean) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => this.pick(f));
      return b;
    };
    this.mr = button(s.mr, false);
    this.ms = button(s.ms, true);
    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.maxLength = nameMax;
    this.input.placeholder = s.nameHint;
    this.input.setAttribute('aria-label', s.nameHint);
    this.input.autocomplete = 'off';
    this.input.autocapitalize = 'words';
    this.input.spellcheck = false;
    this.input.enterKeyHint = 'done';
    this.input.addEventListener('input', () => this.changed());
    this.el.append(span(before.trimEnd()), this.mr, this.ms, span(between.trim()), this.input, span(after.trim()));
    parent.appendChild(this.el);
  }

  private pick(f: boolean): void {
    this.f = f;
    this.mr.setAttribute('aria-pressed', String(!f));
    this.ms.setAttribute('aria-pressed', String(f));
    this.changed();
    if (!this.input.value.trim()) this.input.focus();
  }

  private changed(): void {
    this.onChange(this.input.value, this.f);
  }

  get shown(): boolean {
    return !this.el.hidden;
  }

  get typing(): boolean {
    return document.activeElement === this.input;
  }

  doneTyping(): void {
    if (this.typing) this.input.blur();
  }

  /** Lay the form over a native box of the canvas. */
  show(b: Box, f: Fit): void {
    const key = `${b.x},${b.y},${b.w},${b.h},${f.x},${f.y},${f.scale}`;
    if (this.shown && key === this.shownKey) return;
    this.shownKey = key;
    const st = this.el.style;
    st.left = `${f.x + b.x * f.scale}px`;
    st.top = `${f.y + b.y * f.scale}px`;
    st.width = `${b.w * f.scale}px`;
    st.height = `${b.h * f.scale}px`;
    st.fontSize = `${Math.max(12, (f.mode === 'phone' ? 14 : 9) * f.scale)}px`;
    this.el.hidden = false;
  }

  hide(): void {
    if (!this.shown) return;
    this.doneTyping();
    this.el.hidden = true;
  }

  /** The signature was refused: the row is not filled in. */
  refuse(): void {
    this.el.classList.remove('refused');
    void this.el.offsetWidth;
    this.el.classList.add('refused');
  }

  reset(): void {
    this.input.value = '';
    this.f = null;
    this.mr.setAttribute('aria-pressed', 'false');
    this.ms.setAttribute('aria-pressed', 'false');
  }
}
