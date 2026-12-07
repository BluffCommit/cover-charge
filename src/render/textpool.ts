// Immediate-mode text for the device-resolution UI layer. Callers ask for text
// by key every frame; Text objects are reused and only re-rendered on change.
import { CanvasTextMetrics, Container, Text, TextStyle } from 'pixi.js';

export const FONT = 'Pixelify Sans';

interface Slot {
  text: Text;
  used: boolean;
  str: string;
  size: number;
  fill: string;
  wrap: number;
}

export interface TextOpts {
  /** 0 left, 0.5 centre, 1 right. */
  ax?: number;
  ay?: number;
  alpha?: number;
  /** Word-wrap width in CSS px (0 = none). */
  wrap?: number;
  align?: 'left' | 'center' | 'right';
}

export class TextPool {
  readonly layer = new Container();
  private slots = new Map<string, Slot>();
  private styles = new Map<string, TextStyle>();
  private widths = new Map<string, number>();

  style(size: number, fill = '#f2e9d8'): TextStyle {
    const key = `${size.toFixed(2)}|${fill}`;
    let s = this.styles.get(key);
    if (!s) {
      s = new TextStyle({ fontFamily: FONT, fontSize: size, fill });
      this.styles.set(key, s);
    }
    return s;
  }

  /** Width in CSS px of a string at a CSS font size. */
  measure(str: string, size: number): number {
    const key = `${size.toFixed(2)}|${str}`;
    let w = this.widths.get(key);
    if (w === undefined) {
      w = CanvasTextMetrics.measureText(str, this.style(size)).width;
      if (this.widths.size > 4000) this.widths.clear();
      this.widths.set(key, w);
    }
    return w;
  }

  begin(): void {
    for (const s of this.slots.values()) s.used = false;
  }

  /** Draw `str` at CSS px (x, y) with a CSS font size. Returns the Text. */
  draw(key: string, str: string, x: number, y: number, size: number, fill = '#f2e9d8', o: TextOpts = {}): Text {
    let s = this.slots.get(key);
    const wrap = o.wrap ?? 0;
    if (!s) {
      const text = new Text({ text: str, style: this.makeStyle(size, fill, wrap, o.align) });
      this.layer.addChild(text);
      s = { text, used: true, str, size, fill, wrap };
      this.slots.set(key, s);
    } else if (s.size !== size || s.fill !== fill || s.wrap !== wrap) {
      s.text.style = this.makeStyle(size, fill, wrap, o.align);
      s.size = size;
      s.fill = fill;
      s.wrap = wrap;
    }
    if (s.str !== str) {
      s.text.text = str;
      s.str = str;
    }
    s.used = true;
    s.text.visible = true;
    s.text.alpha = o.alpha ?? 1;
    s.text.anchor.set(o.ax ?? 0, o.ay ?? 0);
    s.text.position.set(Math.round(x), Math.round(y));
    return s.text;
  }

  private makeStyle(size: number, fill: string, wrap: number, align?: 'left' | 'center' | 'right'): TextStyle {
    if (!wrap && !align) return this.style(size, fill);
    return new TextStyle({ fontFamily: FONT, fontSize: size, fill, wordWrap: wrap > 0, wordWrapWidth: wrap, align: align ?? 'left' });
  }

  end(): void {
    for (const [k, s] of this.slots) {
      if (!s.used) {
        s.text.visible = false;
        // Drop long-unused one-off texts so the pool does not grow without bound.
        if (this.slots.size > 600) {
          s.text.destroy();
          this.slots.delete(k);
        }
      }
    }
  }

  clear(): void {
    for (const s of this.slots.values()) s.text.destroy();
    this.slots.clear();
    this.layer.removeChildren();
  }
}
