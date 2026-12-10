// The prologue's room, greybox: a table, the people across it, the things on it. Like the
// night renderer, the world draws at native size into a render texture behind the post
// filter, and every word draws after it at device resolution.
import { Application, Container, Graphics, RenderTexture, Sprite } from 'pixi.js';
import type { Fit } from '../layout/fit';
import type { Box } from '../layout/boxes';
import { sceneLayout, seatX, type SceneLayout } from '../layout/scene-boxes';
import type { Bundle } from '../content-runtime/schema';
import type { Scene, SceneUtterance } from '../sim/scene';
import type { PostChain } from './post';
import { TextPool } from './textpool';

export interface SceneView {
  time: number;
  paused: boolean;
  /** Wall time of the last refused signature (no name yet), or -Infinity. */
  refusedAt: number;
}

const CREAM = '#f2e9d8';
const AMBER = '#ffd27a';
const DIM = '#8a7a96';
const INK = '#2a1a24';
const COATS = [0x5a5f6e, 0x6a5a4a, 0x3d4658, 0x55604e];
const SHIRTS = [0xd8d4c8, 0xe6dcc4, 0xcfd8e2, 0xd8d0c0];

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mixBox = (a: Box, b: Box, k: number): Box => ({ x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), w: mix(a.w, b.w, k), h: mix(a.h, b.h, k) });

export class SceneRenderer {
  private app: Application;
  private post: PostChain;
  private world = new Graphics();
  private rt: RenderTexture | null = null;
  private view = new Sprite();
  private ui = new Container();
  private ug = new Graphics();
  private overlay = new Graphics();
  private text = new TextPool();
  /** Words over the fades: the date card, the pause. */
  private top = new TextPool();
  private fit: Fit | null = null;
  private L: SceneLayout | null = null;
  fx = true;

  constructor(app: Application, post: PostChain) {
    this.app = app;
    this.post = post;
    this.ui.addChild(this.ug, this.text.layer, this.overlay, this.top.layer);
    app.stage.addChild(this.view, this.ui);
    this.visible = false;
  }

  set visible(on: boolean) {
    this.view.visible = on;
    this.ui.visible = on;
  }

  get layout(): SceneLayout | null {
    return this.L;
  }

  setPost(post: PostChain): void {
    this.post = post;
    this.view.filters = this.fx ? [post.filter] : [];
  }

  resize(f: Fit): void {
    this.fit = f;
    this.rt?.destroy(true);
    this.rt = RenderTexture.create({ width: f.W, height: f.H, scaleMode: 'nearest' });
    this.view.texture = this.rt;
    this.view.scale.set(f.scale);
    this.view.position.set(f.x, f.y);
    this.view.filters = this.fx ? [this.post.filter] : [];
    this.L = sceneLayout(f.W, f.H, f.mode === 'phone');
    this.text.clear();
    this.top.clear();
    this.ui.addChildAt(this.text.layer, 1);
    this.ui.addChild(this.top.layer);
  }

  private X(x: number): number {
    const f = this.fit as Fit;
    return f.x + x * f.scale;
  }
  private Y(y: number): number {
    const f = this.fit as Fit;
    return f.y + y * f.scale;
  }
  private S(n: number): number {
    return n * (this.fit as Fit).scale;
  }

  private t(key: string, str: string, x: number, y: number, size: number, fill = CREAM, o: { ax?: number; ay?: number; alpha?: number; wrap?: number; align?: 'left' | 'center' | 'right' } = {}): void {
    const opts: { ax?: number; ay?: number; alpha?: number; wrap?: number; align?: 'left' | 'center' | 'right' } = {};
    if (o.ax !== undefined) opts.ax = o.ax;
    if (o.ay !== undefined) opts.ay = o.ay;
    if (o.alpha !== undefined) opts.alpha = o.alpha;
    if (o.wrap !== undefined) opts.wrap = this.S(o.wrap);
    if (o.align !== undefined) opts.align = o.align;
    this.text.draw(key, str, this.X(x), this.Y(y), this.S(size), fill, opts);
  }

  // ------------------------------------------------------------------- frame

  draw(scene: Scene, bundle: Bundle, v: SceneView): void {
    const f = this.fit;
    const L = this.L;
    if (!f || !L || !this.rt || f.mode === 'rotate') return;
    this.text.begin();
    this.top.begin();
    this.ug.clear();
    this.overlay.clear();
    this.world.clear();
    this.post.setTime(v.time);
    const seated = Object.keys(bundle.strings.prologue.speakers).filter((k) => k !== 'you');
    this.room(scene, bundle, L, seated, v);
    this.app.renderer.render({ container: this.world, target: this.rt });
    this.words(scene, bundle, L, seated, v);
    this.cells(scene, bundle, L, v);
    this.curtains(scene, bundle, L, v);
    this.text.end();
    this.top.end();
  }

  /** The last time an act played, or null. */
  private last(scene: Scene, id: string | undefined): number | null {
    if (!id) return null;
    for (let i = scene.acts.length - 1; i >= 0; i--) if ((scene.acts[i] as { id: string }).id === id) return (scene.acts[i] as { t: number }).t;
    return null;
  }

  /** 0..1: how far the letter is lifted off the table toward the player. */
  private lift(scene: Scene, bundle: Bundle): number {
    const at = this.last(scene, bundle.tuning.prologue.props['letter']?.['sign']);
    if (at === null) return 0;
    const up = ease((scene.now - at) / 0.5);
    if (scene.signedAt === null) return up;
    return up * (1 - ease((scene.now - scene.signedAt - 0.5) / 0.5));
  }

  // -------------------------------------------------------------------- world

  private room(scene: Scene, bundle: Bundle, L: SceneLayout, seated: readonly string[], v: SceneView): void {
    const g = this.world;
    const props = bundle.tuning.prologue.props;
    const now = scene.now;
    // Wall, the tube light, the table.
    g.rect(0, 0, L.W, L.tableY).fill({ color: 0x33333d });
    g.rect(0, 0, L.W, 14).fill({ color: 0x2a2a33 });
    const flick = 0.9 + 0.1 * Math.sin(v.time * 37) * Math.sin(v.time * 5.3);
    g.rect(L.W * 0.2, 8, L.W * 0.6, 4).fill({ color: 0xeaf2e6, alpha: flick });
    g.rect(L.W * 0.2 - 4, 12, L.W * 0.6 + 8, 2).fill({ color: 0x9aa39a, alpha: 0.5 });
    g.rect(0, L.tableY, L.W, L.floorY - L.tableY).fill({ color: 0x5a5148 });
    g.rect(0, L.tableY, L.W, 3).fill({ color: 0x7a7064 });
    if (L.phone) g.rect(0, L.floorY, L.W, L.H - L.floorY).fill({ color: 0x1a1222 });

    // The people across the table.
    const speaking = scene.speaking;
    const k = L.phone ? 0.62 : 1;
    seated.forEach((who, i) => {
      const cx = seatX(L, seated, who);
      const tell = [...scene.tells].reverse().find((t) => t.who === who);
      const nod = tell && now - tell.t < 0.7 ? Math.sin(((now - tell.t) / 0.7) * Math.PI) * 3 * k : 0;
      const talking = !!speaking && speaking.speaker === who && speaking.words.some((w) => w.start <= now && now < w.end);
      const guarded = (scene.faces[who] ?? 'neutral') !== 'neutral';
      const hy = L.shoulderY - 62 * k + nod;
      g.roundRect(cx - 36 * k, L.shoulderY - 36 * k, 72 * k, L.tableY - L.shoulderY + 36 * k, 12 * k).fill({ color: COATS[i % COATS.length] as number });
      g.rect(cx - 9 * k, L.shoulderY - 36 * k, 18 * k, 30 * k).fill({ color: SHIRTS[i % SHIRTS.length] as number });
      g.rect(cx - 8 * k, hy + 18 * k, 16 * k, 12 * k).fill({ color: 0x9c8a80 });
      g.ellipse(cx, hy, 17 * k, 21 * k).fill({ color: 0xb09a8e });
      g.rect(cx - 17 * k, hy - 22 * k, 34 * k, 8 * k).fill({ color: 0x2a2228 });
      // Eyes: a guarded face narrows them.
      const eh = guarded ? 1 : 2.5 * k;
      g.rect(cx - 9 * k, hy - 4 * k, 5 * k, eh).fill({ color: 0x2a2228 });
      g.rect(cx + 4 * k, hy - 4 * k, 5 * k, eh).fill({ color: 0x2a2228 });
      if (guarded) g.rect(cx - 10 * k, hy - 7 * k, 20 * k, 1).fill({ color: 0x2a2228 });
      const open = talking && Math.sin(v.time * 20) > 0 ? 3 * k : 1;
      g.rect(cx - 5 * k, hy + 9 * k, 10 * k, open).fill({ color: 0x3a2a30 });
    });

    // The cup.
    const cupAt = this.last(scene, props['cup']?.['lift']);
    const cupUp = cupAt !== null && now - cupAt < 1.1 ? Math.sin(((now - cupAt) / 1.1) * Math.PI) * 22 * k : 0;
    g.rect(L.cup.x, L.cup.y - cupUp, L.cup.w, L.cup.h).fill({ color: 0xe8e2d8 });
    g.rect(L.cup.x, L.cup.y - cupUp, L.cup.w, 2).fill({ color: 0x8a6a4a });

    // The notebook: written in, then turned to show.
    const shown = this.last(scene, props['notebook']?.['show']);
    const showK = shown === null ? 0 : ease((now - shown) / 0.4) * (1 - ease((now - shown - 3.2) / 0.5));
    const nbBig: Box = { x: L.W / 2 - 40, y: L.tableY + 10, w: 80, h: 56 };
    const nb = mixBox(L.notebook, nbBig, showK);
    g.rect(nb.x, nb.y, nb.w, nb.h).fill({ color: 0x23262e });
    g.rect(nb.x + 2, nb.y + 2, nb.w - 4, nb.h - 4).fill({ color: 0xdcd6c4 });
    for (let r = 0; r < 4; r++) g.rect(nb.x + 5, nb.y + 5 + (r * (nb.h - 10)) / 4, (nb.w - 10) * (r === 3 ? 0.5 : 0.9), 1).fill({ color: 0x55586a });
    const wrote = this.last(scene, props['notebook']?.['write']);
    if (wrote !== null && now - wrote < 1.0 && showK < 0.05) {
      const px = nb.x + 6 + ((now - wrote) % 0.25) * 4 * (nb.w - 12);
      g.rect(px, nb.y - 8, 2, 12).fill({ color: 0x1a1a22 });
    }

    // The photo, pushed across; face down once it has been turned.
    const photoIn = this.last(scene, props['photo']?.['in']);
    if (photoIn !== null) {
      const from: Box = { x: seatX(L, seated, seated[2] ?? '') - L.photo.w / 2, y: L.tableY + 4, w: L.photo.w, h: L.photo.h };
      const b = mixBox(from, L.photo, ease((now - photoIn) / 0.5));
      const down = this.last(scene, props['photo']?.['down']);
      const flip = down === null ? 0 : clamp01((now - down) / 0.35);
      const squash = Math.abs(1 - 2 * flip);
      const w = Math.max(2, b.w * squash);
      const x = b.x + (b.w - w) / 2;
      const o = scene.options;
      if (o?.hold) {
        const pulse = 0.5 + 0.5 * Math.sin(v.time * 5);
        g.rect(x - 3, b.y - 3, w + 6, b.h + 6).stroke({ color: 0xffd27a, width: 1, alpha: 0.35 + 0.5 * pulse });
      }
      if (flip < 0.5) {
        g.rect(x, b.y, w, b.h).fill({ color: 0xf0ece2 });
        g.rect(x + w * 0.08, b.y + 3, w * 0.84, b.h - 9).fill({ color: 0x6a6f78 });
        g.roundRect(x + w * 0.28, b.y + b.h * 0.3, w * 0.44, b.h * 0.36, 3).fill({ color: 0x2a2a30 });
      } else {
        g.rect(x, b.y, w, b.h).fill({ color: 0xcfc8b8 });
        g.rect(x + 2, b.y + 2, Math.max(0, w - 4), b.h - 4).stroke({ color: 0xb4ac9a, width: 1 });
      }
    }

    // The letter: slid across, lifted to sign, set down signed.
    const letterIn = this.last(scene, props['letter']?.['in']);
    if (letterIn !== null) {
      const from: Box = { x: seatX(L, seated, seated[0] ?? '') - L.letter.w / 2, y: L.tableY + 4, w: L.letter.w, h: L.letter.h };
      const rest = mixBox(from, L.letter, ease((now - letterIn) / 0.6));
      const b = mixBox(rest, L.paper, this.lift(scene, bundle));
      g.rect(b.x + 2, b.y + 3, b.w, b.h).fill({ color: 0x000000, alpha: 0.25 });
      g.rect(b.x, b.y, b.w, b.h).fill({ color: 0xf2ecd9 });
      // The typed lines: a letterhead, a salutation, the body, and where the name goes.
      const rows = 9;
      g.rect(b.x + b.w * 0.3, b.y + b.h * 0.05, b.w * 0.4, Math.max(1, b.h * 0.02)).fill({ color: 0x55586a });
      for (let r = 0; r < rows; r++) {
        const y = b.y + b.h * (0.26 + (0.52 * r) / rows);
        g.rect(b.x + b.w * 0.07, y, b.w * (r === rows - 1 ? 0.4 : 0.86), Math.max(1, b.h * 0.012)).fill({ color: 0x8a8a94 });
      }
      g.rect(b.x + b.w * 0.07, b.y + b.h * 0.93, b.w * 0.5, 1).fill({ color: 0x2a1a24 });
      if (scene.signed && this.lift(scene, bundle) < 0.5) {
        // Back on the table the signature is a run of marks on the line (up close it is written out).
        const sx = b.x + b.w * 0.09;
        const sy = b.y + b.h * 0.9;
        const n = Math.max(3, [...scene.name].length);
        for (let i = 0; i < n; i++) g.rect(sx + (i * b.w * 0.42) / n, sy - (i % 2 ? 0.03 : 0.015) * b.h, Math.max(1, (b.w * 0.3) / n), Math.max(1, b.h * 0.012)).fill({ color: 0x1c2a5a });
      }
    }
  }

  // -------------------------------------------------------------------- words

  private shown(u: SceneUtterance, now: number): string {
    return u.words.filter((w) => w.start <= now).map((w) => w.text).join(' ');
  }

  private words(scene: Scene, bundle: Bundle, L: SceneLayout, seated: readonly string[], v: SceneView): void {
    const st = bundle.strings.prologue;
    const now = scene.now;
    const lifted = this.lift(scene, bundle);
    const speaking = scene.speaking;
    // Name tags.
    const tagSize = L.phone ? 9 : 6;
    seated.forEach((who) => {
      const on = !!speaking && speaking.speaker === who;
      this.t(`tag.${who}`, st.speakers[who] ?? who, seatX(L, seated, who), L.phone ? 76 : 62, tagSize, on ? AMBER : DIM, { ax: 0.5, alpha: lifted > 0.5 ? 0 : 1 });
    });

    // The line: theirs over the room (in the strip on a phone), yours under it.
    const u = scene.caption;
    if (u && lifted <= 0.5) {
      const str = this.shown(u, now);
      const mine = u.speaker === 'you';
      const b = mine ? L.self : L.caption;
      const fade = scene.options || scene.wait ? 1 : 1 - clamp01((now - u.end - 2.5) / 0.6);
      if (str && fade > 0) {
        if (L.phone) {
          this.t('cap.who', st.speakers[u.speaker] ?? u.speaker, b.x + 10, b.y + 8, 10, mine ? DIM : AMBER, { alpha: fade });
          this.t('cap', str, b.x + 10, b.y + 24, 14, CREAM, { wrap: b.w - 20, alpha: fade });
        } else if (mine) {
          this.t('cap', str, b.x + b.w / 2, b.y + b.h / 2, 9, CREAM, { ax: 0.5, ay: 0.5, wrap: b.w, align: 'center', alpha: fade });
        } else {
          this.t('cap', str, b.x + b.w / 2, b.y + b.h / 2, 10, CREAM, { ax: 0.5, ay: 0.5, wrap: b.w - 160, align: 'center', alpha: fade });
        }
      }
    }

    // The letter, up close: the salutation, and where to sign.
    if (lifted > 0.9) {
      const letter = st.letter;
      const mode = L.phone ? 'phone' : 'desktop';
      const size = L.phone ? 14 : 9;
      if (scene.signed) {
        const dear = letter.dear.replace('{sal}', scene.f ? letter.ms : letter.mr).replace('{name}', scene.name);
        this.t('letter.dear', dear, L.dear.x, L.dear.y + L.dear.h / 2, size, INK, { ay: 0.5 });
        this.t('letter.signed', letter.signed.replace('{name}', scene.name), L.sign.x + 4, L.sign.y + L.sign.h / 2, size * 1.2, '#1c2a5a', { ay: 0.5 });
      } else if (scene.wait) {
        const refused = v.time - v.refusedAt < 0.6;
        if (refused) this.ug.rect(this.X(L.dear.x - 3), this.Y(L.dear.y - 3), this.S(L.dear.w + 6), this.S(L.dear.h + 6)).stroke({ color: 0xc8503c, width: 2, alpha: 0.9 });
        const k = scene.hold?.target === scene.wait.target ? scene.holdProgress() : 0;
        const pulse = 0.5 + 0.5 * Math.sin(v.time * 4);
        this.ug.rect(this.X(L.sign.x), this.Y(L.sign.y), this.S(L.sign.w), this.S(L.sign.h)).fill({ color: 0x1c2a5a, alpha: 0.08 + 0.06 * pulse });
        this.ug.rect(this.X(L.sign.x), this.Y(L.sign.y), this.S(L.sign.w * k), this.S(L.sign.h)).fill({ color: 0x1c2a5a, alpha: 0.35 });
        this.ug.rect(this.X(L.sign.x), this.Y(L.sign.y), this.S(L.sign.w), this.S(L.sign.h)).stroke({ color: 0x1c2a5a, width: 1, alpha: 0.6 });
        this.t('letter.sign', letter.sign[mode], L.sign.x + L.sign.w / 2, L.sign.y + L.sign.h / 2, L.phone ? 12 : 7.5, INK, { ax: 0.5, ay: 0.5 });
      }
    }
  }

  private cells(scene: Scene, bundle: Bundle, L: SceneLayout, v: SceneView): void {
    const o = scene.options;
    if (!o) return;
    const ui = bundle.strings.ui;
    const size = L.phone ? 12 : 7.5;
    const keySize = L.phone ? 11 : 6;
    const g = this.ug;
    const mode = L.phone ? 'phone' : 'desktop';
    o.cells.forEach((cell, i) => {
      // A strip's silence always sits in the last cell.
      const c = L.cells[cell.silence ? L.cells.length - 1 : i];
      if (!c) return;
      g.rect(this.X(c.x), this.Y(c.y), this.S(c.w), this.S(c.h)).fill({ color: 0xf2ead6, alpha: 0.95 });
      if (o.hold) {
        g.rect(this.X(c.x), this.Y(c.y), this.S(c.w * (scene.hold ? scene.holdProgress() : 0)), this.S(c.h)).fill({ color: 0xffd27a, alpha: 0.8 });
      }
      g.rect(this.X(c.x), this.Y(c.y), this.S(c.w), this.S(c.h)).stroke({ color: 0xb8a88a, width: 1 });
      const key = o.hold ? ui.hold[mode] : L.phone ? '' : cell.key;
      const kw = key ? this.text.measure(key, this.S(keySize)) / (this.fit as Fit).scale + 6 : L.phone ? 4 : 12;
      this.t(`cell.k.${i}`, key, c.x + 4, c.y + c.h / 2, keySize, '#7a3a52', { ay: 0.5 });
      this.t(`cell.t.${i}`, cell.silence ? ui.optionSilence : cell.text, c.x + 4 + kw, c.y + c.h / 2, size, INK, { ay: 0.5, wrap: c.w - kw - 8 });
    });
    if (o.timer && !o.hold) {
      const k = clamp01((o.until - scene.now) / (o.until - o.shownAt));
      const first = L.cells[0] as Box;
      const last = L.cells[L.cells.length - 1] as Box;
      g.rect(this.X(first.x), this.Y(last.y + last.h + 1), this.S((last.x + last.w - first.x) * k), this.S(1.5)).fill({ color: 0xefe6cf, alpha: 0.7 });
    }
    void v;
  }

  private curtains(scene: Scene, bundle: Bundle, L: SceneLayout, v: SceneView): void {
    const o = this.overlay;
    const p = bundle.tuning.prologue;
    const now = scene.now;
    const cover = (alpha: number) => o.rect(this.X(0), this.Y(0), this.S(L.W), this.S(L.H)).fill({ color: 0x000000, alpha });
    if (now < 0) {
      cover(now < -p.fade ? 1 : -now / p.fade);
      if (now < -p.fade) this.top.draw('card', bundle.strings.prologue.dateCard, this.X(L.W / 2), this.Y(L.H / 2), this.S(L.phone ? 22 : 16), CREAM, { ax: 0.5, ay: 0.5 });
    }
    if (scene.endFrom !== null) cover(clamp01((now - scene.endFrom) / Math.max(0.01, p.endHold)));
    if (v.paused) {
      o.rect(this.X(0), this.Y(0), this.S(L.W), this.S(L.H)).fill({ color: 0x0c0810, alpha: 0.6 });
      const st = bundle.strings.ui;
      this.top.draw('paused', st.paused, this.X(L.W / 2), this.Y(L.H / 2 - 10), this.S(L.phone ? 22 : 16), CREAM, { ax: 0.5, ay: 0.5 });
      this.top.draw('resume', L.phone ? st.resume.phone : st.resume.desktop, this.X(L.W / 2), this.Y(L.H / 2 + 14), this.S(L.phone ? 12 : 8), DIM, { ax: 0.5, ay: 0.5 });
    }
  }
}
