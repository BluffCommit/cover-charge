// Night one greybox renderer. The world (plate, busts,
// grey shapes) renders at native size into a render texture behind the post
// filter; all words, chalk and crisp marks render after it at device resolution.
import { Application, Container, Graphics, Rectangle, RenderTexture, Sprite, Texture } from 'pixi.js';
import type { Fit } from '../layout/fit';
import { BAR_COLOR, PHONE_W, PHONE_WINDOW_ROWS } from '../layout/fit';
import {
  COUNTER_Y, D, END_SLOT, PHONE_DY, STATION_C, STATION_KEYS, phoneBoxes, phoneLayout,
  type Box, type PhoneBoxes, type PhoneLayout, type StationKey,
} from '../layout/boxes';
import type { Customer, Shift, Utterance } from '../sim/shift';
import { ragPose } from '../sim/listen';
import type { ChalkId } from '../content-runtime/ids';
import { PostChain, PRESET_CLOSE, PRESET_LASTCALL, PRESET_TUE, lerpPreset, type PostPreset } from './post';
import { TextPool } from './textpool';

export interface Textures {
  plate: Texture;
  bustA: Texture;
  bustB: Texture;
}

export type CloseFocus = 'register' | 'tip_jar' | 'tape' | 'napkin_slot' | 'candidate';

export interface ViewState {
  fit: Fit;
  /** Phone camera window left edge, desktop x. */
  camL: number;
  /** Wall seconds, for idle animation only. */
  time: number;
  started: boolean;
  paused: boolean;
  focus: CloseFocus | null;
  candidateFocus: number;
  reducedMotion: boolean;
  /** Plays the end-of-night card after close. */
  ended: boolean;
}

const CREAM = '#f2e9d8';
const CHALK = '#efe6cf';
const PINK = '#ff6fb1';
const AMBER = '#ffd27a';
const CYAN = '#9fe3ff';
const DIM = '#8a7a96';
const BOTTLE_COLORS: Record<string, number> = {
  rum: 0xc8873a, vodka: 0xdfe8ee, gin: 0xbfe3d6, lime: 0xa8cc4a, sugar: 0xefe3c0, cola: 0x4a2414, tonic: 0xd8ecf2, soda: 0xe8f4f8,
};
const GENERIC_COATS = [0x3a5a8c, 0x8c6a3a, 0x2f2f38, 0x6a8c7a, 0x9a4a6a, 0xc8b89a, 0x4a3a5a];
const GENERIC_SHIRTS = [0xe8e2d8, 0xf0c8a0, 0xa8c8e8, 0xe8e2d8, 0xf6e0b0, 0x5a6a7a, 0xd8c8e8];
const TINTS = [0xffffff, 0xf3d6c6, 0xd9e2ff, 0xffe3b8, 0xcff2dc, 0xead0f3, 0xffd0d0];

const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
/** The tin's ready pulse, 0..1, about 1.6 beats a second. */
const tinPulse = (time: number) => 0.5 + 0.5 * Math.sin(time * Math.PI * 3.2);

export class NightRenderer {
  private app: Application;
  private tex: Textures;
  post: PostChain;
  private world = new Container();
  private plate = new Sprite();
  private bustLayer = new Container();
  private shapes = new Graphics();
  private counter = new Sprite();
  private wg = new Graphics();
  private rt: RenderTexture | null = null;
  private view = new Sprite();
  private ui = new Container();
  private ug = new Graphics();
  private overlay = new Graphics();
  private text = new TextPool();
  /** Words that sit over the fades: the cards, the pause, the gate. */
  private top = new TextPool();
  private busts = new Map<string, Sprite>();
  private fit: Fit | null = null;
  private pl: PhoneLayout | null = null;
  private pb: PhoneBoxes | null = null;
  /** While the close napkin is up, crisp text anchored under it is not drawn (it sits above the world layer). */
  private cover: Array<Box & { keep: string }> = [];
  private plateCamL = NaN;
  private presetKey = '';
  private floats: Array<{ str: string; x: number; y: number; at: number }> = [];
  private seen = new Map<string, { n: number; tips: number }>();
  private seenFor: Shift | null = null;
  fx = true;

  constructor(app: Application, tex: Textures, post: PostChain) {
    this.app = app;
    this.tex = tex;
    this.post = post;
    this.world.addChild(this.plate, this.bustLayer, this.shapes, this.counter, this.wg);
    this.ui.addChild(this.ug, this.text.layer, this.overlay, this.top.layer);
    app.stage.addChild(this.view, this.ui);
  }

  set visible(on: boolean) {
    this.view.visible = on;
    this.ui.visible = on;
  }

  /** Swap the post chain (the tier changed); the night's grade is applied again on the next frame. */
  setPost(post: PostChain): void {
    this.post = post;
    this.presetKey = '';
    this.view.filters = this.fx ? [post.filter] : [];
    if (this.fit) post.setScale(this.fit.scale * (window.devicePixelRatio || 1));
  }

  resize(f: Fit): void {
    this.fit = f;
    this.rt?.destroy(true);
    this.rt = RenderTexture.create({ width: f.W, height: f.H, scaleMode: 'nearest' });
    this.view.texture = this.rt;
    this.view.scale.set(f.scale);
    this.view.position.set(f.x, f.y);
    this.view.filters = this.fx ? [this.post.filter] : [];
    this.post.setScale(f.scale * (window.devicePixelRatio || 1));
    this.pl = f.mode === 'phone' ? phoneLayout(f.H) : null;
    this.pb = this.pl ? phoneBoxes(this.pl) : null;
    this.plateCamL = NaN;
    if (f.mode === 'desktop') {
      this.plate.texture = new Texture({ source: this.tex.plate.source, frame: new Rectangle(24, 12, 640, 360) });
      this.counter.texture = new Texture({ source: this.tex.plate.source, frame: new Rectangle(24, 12 + COUNTER_Y, 640, 360 - COUNTER_Y) });
      this.counter.position.set(0, COUNTER_Y);
    }
    this.text.clear();
    this.top.clear();
    this.ui.addChildAt(this.text.layer, 1);
    this.ui.addChild(this.top.layer);
  }

  get phone(): PhoneBoxes | null {
    return this.pb;
  }

  get layout(): PhoneLayout | null {
    return this.pl;
  }

  // ------------------------------------------------------------ coordinates

  /** Native -> CSS px. */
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
  /** World x of a desktop x (phone: camera-relative). */
  private wx(x: number, v: ViewState): number {
    return this.pb ? x - v.camL : x;
  }
  private wy(y: number): number {
    return this.pb ? y + PHONE_DY : y;
  }

  private t(key: string, str: string, x: number, y: number, size: number, fill = CREAM, o: { ax?: number; ay?: number; alpha?: number; wrap?: number } = {}): void {
    const opts: { ax?: number; ay?: number; alpha?: number; wrap?: number } = {};
    if (o.ax !== undefined) opts.ax = o.ax;
    if (o.ay !== undefined) opts.ay = o.ay;
    if (o.alpha !== undefined) opts.alpha = o.alpha;
    if (o.wrap !== undefined) opts.wrap = this.S(o.wrap);
    for (const c of this.cover) {
      if (key.startsWith(c.keep) || key === 'chalk.napkin_slot') continue;
      if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) return;
    }
    this.text.draw(key, str, this.X(x), this.Y(y), this.S(size), fill, opts);
  }

  /** Text over the fades (the overlay would cover the ordinary text layer). */
  private tt(key: string, str: string, x: number, y: number, size: number, fill = CREAM, o: { ax?: number; ay?: number; alpha?: number; wrap?: number } = {}): void {
    const opts: { ax?: number; ay?: number; alpha?: number; wrap?: number } = {};
    if (o.ax !== undefined) opts.ax = o.ax;
    if (o.ay !== undefined) opts.ay = o.ay;
    if (o.alpha !== undefined) opts.alpha = o.alpha;
    if (o.wrap !== undefined) opts.wrap = this.S(o.wrap);
    this.top.draw(key, str, this.X(x), this.Y(y), this.S(size), fill, opts);
  }

  // ------------------------------------------------------------------- frame

  draw(sim: Shift | null, v: ViewState): void {
    const f = this.fit;
    if (!f || !this.rt || f.mode === 'rotate') return;
    this.text.begin();
    this.top.begin();
    this.ug.clear();
    this.overlay.clear();
    this.wg.clear();
    this.shapes.clear();
    this.post.setTime(v.time);
    if (sim) this.grade(sim);

    if (this.pb) this.drawPhone(sim, v);
    else this.drawDesktop(sim, v);

    this.app.renderer.render({ container: this.world, target: this.rt });
    this.drawOverlays(sim, v);
    this.text.end();
    this.top.end();
  }

  private grade(sim: Shift): void {
    let p: PostPreset;
    let key: string;
    const t = sim.now;
    if (t < 270) {
      p = PRESET_TUE;
      key = 'tue';
    } else if (t < 300) {
      p = lerpPreset(PRESET_TUE, PRESET_LASTCALL, (t - 270) / 30);
      key = `lc${Math.round(t * 4)}`;
    } else {
      p = lerpPreset(PRESET_LASTCALL, PRESET_CLOSE, (t - 300) / sim.tuning.close.grade);
      key = t < 302 ? `cl${Math.round(t * 20)}` : 'close';
    }
    if (key !== this.presetKey) {
      this.presetKey = key;
      this.post.apply(p);
    }
  }

  // ----------------------------------------------------------------- desktop

  private drawDesktop(sim: Shift | null, v: ViewState): void {
    this.plate.visible = true;
    this.counter.visible = true;
    this.plate.position.set(0, 0);
    this.drawBusts(sim, v);
    if (!sim) return;
    const g = this.wg;
    const now = sim.now;
    const listening = !!sim.listen && sim.inPlay;

    // Chits with patience bars and the Learning card.
    for (const c of sim.seated()) {
      const rid = this.chitRecipe(sim, c);
      if (!rid || !c.seat) continue;
      const b = D.chit(c.seat);
      g.rect(b.x, b.y, b.w, b.h).fill({ color: 0xf2e9d8, alpha: 0.92 });
      const frac = c.patienceMax ? c.patience / c.patienceMax : 0;
      g.rect(b.x, b.y + b.h + 1, b.w, 2).fill({ color: 0x241a2c, alpha: 0.9 });
      g.rect(b.x, b.y + b.h + 1, b.w * frac, 2).fill(frac > 0.6 ? 0x7fd08a : frac > 0.3 ? 0xe8c25a : 0xe05a5a);
    }

    // Glass rack, garnish tray, tip jar, register.
    this.drawRack(g, D.rack);
    this.drawTray(g, D.tray);
    this.drawJar(g, D.jar, sim);
    this.drawRegister(g, D.register, sim, v);

    // Build zone and meter.
    g.roundRect(D.build.x - 4, D.build.y + 4, D.build.w + 8, D.build.h - 2, 4).fill({ color: 0x120d18, alpha: 0.72 });
    g.rect(D.build.x, D.build.y + 60, D.build.w, 16).fill({ color: 0x2a1e24, alpha: 0.9 });
    this.drawVessels(g, sim, v, D.build, D.coupe, 1);
    this.drawMeter(g, sim, D.meter);

    // The rail.
    g.rect(D.rail.x, D.rail.y + 4, D.rail.w, D.rail.h - 4).fill({ color: 0x150f1a, alpha: 0.92 });
    g.rect(D.rail.x, D.rail.y + 4, D.rail.w, 2).fill({ color: 0x5a4a66 });
    for (let i = 1; i <= 8; i++) this.drawBottle(g, sim, D.slot(i), i, 1, v);
    // A stream from the lifted bottle to the glass.
    if (sim.pour) {
      const s = D.slot(sim.pour.slot);
      const col = BOTTLE_COLORS[sim.bottleAt(sim.pour.slot)?.id ?? ''] ?? 0xffffff;
      g.moveTo(s.x + s.w / 2, s.y + 8).lineTo(D.build.x + D.build.w / 2, D.build.y + 26).stroke({ color: col, width: 2, alpha: 0.85 });
    }

    // Wili's arm, just after a glass lands.
    if (sim.build && now - sim.build.setAt < 0.45) {
      const k = clamp01((now - sim.build.setAt) / 0.45);
      const x1 = lerp(D.build.x + 10, D.rack.x, k);
      g.rect(0, 250, x1, 9).fill({ color: 0x8a7f86 });
      g.rect(x1 - 6, 246, 10, 14).fill({ color: 0xd2a07a });
    }

    // Options napkin cells.
    if (sim.options) this.drawOptionCells(g, sim, D.options, 1);

    // Listen focus: everything but the target washes and dims; the target's rim brightens.
    if (listening) {
      const ch = sim.listen?.channel;
      const target = ch && ch !== 'staff' ? D.bust(ch) : null;
      this.dimAround(g, { x: 0, y: 0, w: 640, h: 360 }, target, 0.38);
      if (target) g.rect(target.x + 20, target.y + 6, target.w - 40, target.h - 10).stroke({ color: 0xbff6ff, width: 1, alpha: 0.7 });
      g.rect(D.rail.x, D.rail.y, D.rail.w, D.rail.h).fill({ color: 0x0c0810, alpha: 0.35 });
      g.rect(D.build.x - 32, D.build.y, D.build.w + 50, D.build.h).fill({ color: 0x0c0810, alpha: 0.3 });
    }
    this.drawRag(g, sim, v, D.rag);

    if (sim.close) this.drawCloseWorld(g, sim, v, false);
  }

  /**
   * The listening pose, greybox: a hand on the bar rag, wiping the rail lip while Listen is held.
   * A refused pour stops it and presses it flat. Reduced motion: a still hand on the rag.
   */
  private drawRag(g: Graphics, sim: Shift, v: ViewState, b: Box): void {
    const pose = ragPose(sim.rag, sim.now, sim.ragParams);
    if (!pose || !sim.inPlay) return;
    const span = b.w / 2 - 16;
    const cx = b.x + b.w / 2 + (v.reducedMotion ? 0 : pose.x) * span;
    const y = b.y + (1 - pose.k) * 8;
    const a = pose.k;
    // The cloth, a fold, and the hand on it.
    g.roundRect(cx - 15, y + 3, 30, b.h - 3, 2).fill({ color: pose.pressed ? 0xd6cdb8 : 0xece4d0, alpha: a });
    g.rect(cx - 15, y + 3 + (b.h - 3) / 2, 30, 1).fill({ color: 0xa89c86, alpha: 0.6 * a });
    if (pose.pressed) g.roundRect(cx - 11, y + 2, 22, 5, 2).fill({ color: 0xc79a78, alpha: a });
    else g.roundRect(cx - 8, y - 1, 16, 8, 3).fill({ color: 0xc79a78, alpha: a });
    g.rect(cx - 5, y + (pose.pressed ? 6 : 6), 10, b.h + 6).fill({ color: 0x2e2630, alpha: 0.9 * a });
  }

  /** How a seated face sits on a station that has gone quiet: down to the glass, one sip, a lifted glass for a hold. */
  private settlePose(sim: Shift, c: Customer): { down: number; sip: number; lift: number } | null {
    const L = sim.tuning.listen;
    const seat = c.seat;
    if (!L || !seat || (c.state !== 'waiting' && c.state !== 'staying')) return null;
    const st = sim.settled[seat];
    const since = st ? sim.now - st.since : 0;
    const down = st ? clamp01(since / 0.3) : 1 - clamp01((sim.now - sim.unsettledAt[seat]) / Math.max(0.01, L.settleTurn));
    const sip = st && since > 0.5 && since < 1.9 ? Math.sin((Math.PI * (since - 0.5)) / 1.4) : 0;
    const q = sim.quiet;
    const lift = q && q.channel === seat ? clamp01((sim.now - q.at) / Math.max(0.01, L.quietAnswer)) : 0;
    if (down <= 0 && lift <= 0) return null;
    return { down, sip, lift };
  }

  /** A glass on the bar in front of a settled face, carried to the mouth by `raise` (0..1). */
  private settledGlass(g: Graphics, hx: number, hy: number, baseY: number, raise: number, alpha: number): void {
    const gx = lerp(hx + 22, hx + 7, raise);
    const gy = lerp(baseY - 20, hy + 4, raise);
    g.rect(gx - 4, gy, 8, 11).fill({ color: 0xcfe3ea, alpha: 0.85 * alpha });
    g.rect(gx - 3, gy + 5, 6, 5).fill({ color: 0x6a4a2a, alpha: 0.8 * alpha });
    if (raise > 0.05) g.roundRect(gx - 6, gy + 6, 12, 7, 3).fill({ color: 0xb09a8e, alpha });
  }

  private chitRecipe(sim: Shift, c: Customer): string | null {
    if (c.state === 'waiting' && c.served < c.orders.length) return sim.currentRecipe(c);
    if (c.inFlight) return sim.flight?.recipeId ?? null;
    return null;
  }

  private drawBusts(sim: Shift | null, v: ViewState): void {
    const used = new Set<string>();
    const sh = this.shapes;
    const baseY = (this.pb ? COUNTER_Y + PHONE_DY : COUNTER_Y) + 8;
    if (sim) {
      for (const c of sim.customers) {
        if (!c.seat || c.state === 'queued' || c.state === 'gone') continue;
        const cx = this.wx(STATION_C[c.seat], v);
        const tIn = clamp01((sim.now - c.arriveAt) / sim.tuning.helpers.sit);
        const tOut = c.leftAt !== null ? clamp01((sim.now - c.leftAt) / (sim.phase === 'close' ? sim.tuning.close.leave : sim.tuning.helpers.walkOff)) : 0;
        const alpha = Math.min(tIn, 1 - tOut);
        const slide = (1 - tIn) * 40 - tOut * 40;
        const talking = sim.playing(c.seat).some((u) => u.cid === c.id || (u.channel === c.seat && !u.bark && c.arrival.npc === 'valet_pair'));
        const bob = talking ? Math.round(Math.sin(v.time * 18) * 0.8) : Math.round(Math.sin(v.time * 1.3 + c.look) * 0.6);
        const quietPose = this.settlePose(sim, c);
        // The talk indicator: the same squiggles the bands show, over whoever is talking where the
        // player can overhear (the valets and bar talk alike), out when the last word ends.
        const mark = sim.talkingAt(c.seat) ? alpha : 0;
        if (c.arrival.npc === 'valet_pair') {
          this.drawValets(sh, cx + slide, baseY + bob, alpha, talking, v.time, quietPose);
          if (mark > 0) this.drawTalkMark(sh, cx + slide, baseY - 150, mark, v);
          continue;
        }
        // Greybox: generic customers are flat figures until their busts are generated
        // (the spike portrait is a named character and must not appear as a stranger).
        if (c.arrival.npc === 'generic' || c.arrival.npc === 'generic_older') {
          const older = c.arrival.npc === 'generic_older';
          const coat = older ? 0xd8d0c0 : (GENERIC_COATS[c.look % GENERIC_COATS.length] as number);
          const shirt = older ? 0x6a7a8a : (GENERIC_SHIRTS[c.look % GENERIC_SHIRTS.length] as number);
          const rock = c.walkedOut && tOut > 0 ? Math.round(Math.sin(tOut * 20) * 3 * (1 - tOut)) : 0;
          this.drawStaff(sh, Math.round(cx + slide + ((c.look % 7) - 3)) + rock, baseY + bob + (c.look % 3), coat, shirt, talking, v.time, alpha, quietPose);
          if (mark > 0) this.drawTalkMark(sh, Math.round(cx + slide + ((c.look % 7) - 3)), baseY - 158, mark, v);
          continue;
        }
        used.add(c.id);
        let sp = this.busts.get(c.id);
        if (!sp) {
          sp = new Sprite(c.arrival.npc === 'generic_older' ? this.tex.bustB : this.tex.bustA);
          sp.anchor.set(0.5, 1);
          sp.tint = c.arrival.npc === 'generic_older' ? 0xffffff : (TINTS[c.look % TINTS.length] as number);
          if (c.look % 2 === 1 && c.arrival.npc !== 'generic_older') sp.scale.x = -1;
          this.bustLayer.addChild(sp);
          this.busts.set(c.id, sp);
        }
        sp.visible = true;
        sp.alpha = alpha;
        if (mark > 0) this.drawTalkMark(sh, Math.round(cx + slide + ((c.look % 7) - 3)), baseY - 158, mark, v);
        sp.position.set(Math.round(cx + slide + ((c.look % 7) - 3)), baseY + bob + (c.look % 3));
        // The walkout's stool rocks.
        if (c.walkedOut && tOut > 0) sp.rotation = Math.sin(tOut * 20) * 0.05 * (1 - tOut);
        else sp.rotation = 0;
      }
      // Lalo, and Vidal at close, in the end slot.
      const close = sim.close;
      const ex = this.wx(END_SLOT.x + END_SLOT.w / 2, v);
      const vidalIn = close && sim.now >= close.at + sim.tuning.close.vidalEnter;
      const laloX = vidalIn ? ex + 34 : ex;
      const laloTalk = sim.playing('staff').some((u) => u.speaker === 'lalo');
      this.drawStaff(sh, laloX, baseY, 0x3a3238, 0xe8e2d8, laloTalk, v.time);
      if (vidalIn && close) {
        const k = clamp01((sim.now - close.at - sim.tuning.close.vidalEnter) / 0.6);
        const vidTalk = sim.playing('staff').some((u) => u.speaker === 'vidal');
        this.drawStaff(sh, ex - 30 + (1 - k) * -40, baseY, 0x5a2a44, 0xd8c0c8, vidTalk, v.time, k);
      }
    }
    for (const [id, sp] of this.busts) {
      if (!used.has(id)) {
        sp.visible = false;
        if (sim && sim.customer(id)?.state === 'gone') {
          sp.destroy();
          this.busts.delete(id);
        }
      }
    }
  }

  /** A dark tab with three squiggles, pointing down at the talker. Reduced motion holds it still. */
  private drawTalkMark(g: Graphics, cx: number, y: number, alpha: number, v: ViewState): void {
    const w = 40;
    const h = 15;
    g.roundRect(cx - w / 2, y, w, h, 4).fill({ color: BAR_COLOR, alpha: 0.78 * alpha });
    g.moveTo(cx - 4, y + h).lineTo(cx, y + h + 5).lineTo(cx + 4, y + h).fill({ color: BAR_COLOR, alpha: 0.78 * alpha });
    for (let i = 0; i < 3; i++) {
      const lit = v.reducedMotion ? 1 : Math.sin(v.time * 9 - i * 1.4) > 0 ? 1 : 0.45;
      const gx = cx - 15 + i * 11;
      const gy = y + h / 2;
      const a = 2.2;
      g.moveTo(gx, gy).lineTo(gx + a, gy - a).lineTo(gx + 2 * a, gy + a).lineTo(gx + 3 * a, gy - a).lineTo(gx + 4 * a, gy)
        .stroke({ color: 0xc8a8d8, width: 1.4, alpha: 0.9 * lit * alpha });
    }
  }

  private drawValets(g: Graphics, cx: number, baseY: number, alpha: number, talking: boolean, time: number, quiet: { down: number; sip: number; lift: number } | null = null): void {
    const heads: Array<[number, number]> = [
      [cx - 30, baseY - 112],
      [cx + 30, baseY - 106],
    ];
    heads.forEach(([hx, hy0], i) => {
      // Settled: heads down to the glasses. The far one takes the sip; the nearer one answers a hold.
      const hy = hy0 + (quiet ? Math.round(5 * quiet.down) : 0);
      g.roundRect(hx - 32, hy0 + 26, 64, 90, 14).fill({ color: 0xa8303a, alpha });
      if (quiet) this.settledGlass(g, hx, hy, baseY, i === 0 ? quiet.sip : quiet.lift, alpha * Math.max(quiet.down, quiet.lift));
      g.rect(hx - 6, hy + 26, 12, 30).fill({ color: 0xe8e2d8, alpha });
      g.rect(hx - 8, hy + 18, 16, 12).fill({ color: 0x8c8288, alpha });
      g.ellipse(hx, hy, 17, 21).fill({ color: 0x9c9298, alpha });
      g.rect(hx - 17, hy - 22, 34, 9).fill({ color: 0x4a4048, alpha });
      const open = talking && Math.sin(time * 20 + i * 2) > 0 ? 3 : 1;
      g.rect(hx - 5, hy + 9, 10, open).fill({ color: 0x3a2a30, alpha });
    });
  }

  private drawStaff(
    g: Graphics, cx: number, baseY: number, coat: number, shirt: number, talking: boolean, time: number, alpha = 1,
    quiet: { down: number; sip: number; lift: number } | null = null,
  ): void {
    const hy0 = baseY - 118;
    const hy = hy0 + (quiet ? Math.round(5 * quiet.down) : 0);
    g.roundRect(cx - 34, hy0 + 28, 68, 96, 14).fill({ color: coat, alpha });
    g.rect(cx - 9, hy0 + 28, 18, 40).fill({ color: shirt, alpha });
    if (quiet) this.settledGlass(g, cx, hy, baseY, Math.max(quiet.sip, quiet.lift), alpha * Math.max(quiet.down, quiet.lift));
    g.rect(cx - 8, hy + 20, 16, 12).fill({ color: 0x9c8a80, alpha });
    g.ellipse(cx, hy, 17, 21).fill({ color: 0xb09a8e, alpha });
    g.rect(cx - 17, hy - 22, 34, 8).fill({ color: 0x2a2228, alpha });
    const open = talking && Math.sin(time * 20) > 0 ? 3 : 1;
    g.rect(cx - 5, hy + 9, 10, open).fill({ color: 0x3a2a30, alpha });
  }

  private drawRack(g: Graphics, b: Box): void {
    g.rect(b.x, b.y + 8, b.w, b.h - 8).fill({ color: 0x2a2230 });
    for (let i = 0; i < 3; i++) g.rect(b.x + 4 + i * 12, b.y + 14, 9, 16).stroke({ color: 0xcfe6ff, width: 1, alpha: 0.5 });
  }

  private drawTray(g: Graphics, b: Box): void {
    g.rect(b.x, b.y, b.w, b.h).fill({ color: 0x6b4a32 });
    g.rect(b.x + 6, b.y + 10, 30, 3).fill({ color: 0xc0c4cc });
    for (let i = 0; i < 4; i++) g.circle(b.x + 52 + i * 12, b.y + 12, 4).fill({ color: 0x9cc94a });
  }

  private drawJar(g: Graphics, b: Box, sim: Shift): void {
    const level = clamp01(sim.tipsTotal / 40);
    const counting = sim.close && sim.close.step === 'counting';
    g.rect(b.x + 6, b.y + 4, b.w - 12, b.h - 4).stroke({ color: 0xcfe6ff, width: 1, alpha: 0.7 });
    if (!counting) g.rect(b.x + 7, b.y + b.h - 2 - (b.h - 10) * level, b.w - 14, (b.h - 10) * level).fill({ color: 0x7ca86a, alpha: 0.85 });
    g.rect(b.x + 4, b.y + 2, b.w - 8, 3).fill({ color: 0x8a8088 });
  }

  private drawRegister(g: Graphics, b: Box, sim: Shift, v: ViewState): void {
    g.rect(b.x, b.y + 8, b.w, b.h - 8).fill({ color: 0x2c2632 });
    g.rect(b.x + 4, b.y, b.w - 8, 12).fill({ color: 0x3e3646 });
    const ringing = sim.close?.step === 'ringing';
    for (let r = 0; r < 2; r++)
      for (let k = 0; k < 5; k++) {
        const lit = ringing && Math.sin(v.time * 30 + k * 1.7 + r) > 0.6;
        g.rect(b.x + 6 + k * 9, b.y + 18 + r * 8, 6, 5).fill({ color: lit ? 0xffe9a8 : 0x6a6072 });
      }
  }

  /** Glass or tin in the zone, the coupe beside it, the drink in flight, the dump. */
  private drawVessels(g: Graphics, sim: Shift, v: ViewState, zone: Box, coupeBox: Box, s: number): void {
    const now = sim.now;
    const b = sim.build;
    const cx = zone.x + zone.w / 2;
    const bottom = zone.y + zone.h - 4;
    const glassW = 26 * s;
    const glassH = Math.min(50 * s, zone.h - 10);
    if (b) {
      const daiq = b.vessel === 'tin';
      let jx = 0;
      if (sim.shake) jx = Math.round(Math.sin(v.time * 62) * 1.5);
      const dumpK = b.dumping ? clamp01((now - (sim.pour ? now : now)) / 1) : 0;
      void dumpK;
      if (daiq) {
        // Tin.
        const tw = 22 * s;
        const th = Math.min(46 * s, zone.h - 12);
        g.rect(cx - tw / 2 + jx, bottom - th, tw, th).fill({ color: 0xa8acb6 });
        g.rect(cx - tw / 2 + jx + 3, bottom - th + 3, 3, th - 6).fill({ color: 0xe8ecf2, alpha: 0.7 });
        if (!sim.shake) this.liquid(g, sim, cx - tw / 2 + 2, bottom - 2, tw - 4, th - 6, 10, true);
      } else {
        this.glass(g, cx - glassW / 2, bottom - glassH, glassW, glassH);
        this.liquid(g, sim, cx - glassW / 2 + 2, bottom - 2, glassW - 4, glassH - 6, 17, false);
        // Ice.
        for (let i = 0; i < 3; i++) g.rect(cx - 9 + i * 6, bottom - glassH + 10 + (i % 2) * 6, 5, 5).fill({ color: 0xdff4ff, alpha: 0.55 });
        // Lalo's garnish lands on the rim.
        if (sim.lastGarnish && sim.lastGarnish.at >= b.setAt) {
          const k = clamp01((now - sim.lastGarnish.at) / 0.25);
          g.circle(lerp(zone.x + zone.w + 40, cx + glassW / 2 - 3, k), lerp(zone.y - 20, bottom - glassH, k), 3).fill({ color: 0x9cc94a });
        }
      }
      if (daiq) {
        // Lalo's chilled coupe waits beside the tin.
        this.coupe(g, coupeBox, b.straining ? clamp01((now - (sim.flight?.at ?? now) + sim.tuning.helpers.strain) / sim.tuning.helpers.strain) : 0);
      }
      if (b.dumping) g.rect(zone.x, zone.y, zone.w, zone.h).fill({ color: 0x0c0810, alpha: 0.25 });
    }
    // In flight: the drink slides to the customer.
    const fl = sim.flight;
    if (fl) {
      const c = sim.customer(fl.cid);
      if (c?.seat && now >= fl.at) {
        const k = clamp01((now - fl.at) / Math.max(0.01, fl.serveAt - fl.at));
        const tx = this.pb ? this.wx(STATION_C[c.seat], v) : D.chit(c.seat).x + 24;
        const x = lerp(fl.vessel === 'coupe' ? coupeBox.x + coupeBox.w / 2 : cx, tx, k);
        const y = this.pb ? lerp(bottom - glassH, PHONE_WINDOW_ROWS - 30, k) : lerp(bottom - glassH, 262 - glassH * 0.6, k);
        if (this.pb && k > 0.15) {
          // On phone the drink leaves the tray upward into the world window.
          g.rect(x - 4, y, 8, 12).fill({ color: 0xe8c25a, alpha: 1 - k * 0.3 });
        } else if (fl.vessel === 'coupe') this.coupe(g, { x: x - coupeBox.w / 2, y: coupeBox.y, w: coupeBox.w, h: coupeBox.h }, 1);
        else this.glass(g, x - glassW / 2, y, glassW, glassH, 0xc8873a);
      }
    }
    // The dump: the glass goes to Lalo's side and fades.
    if (sim.lastDump && now - sim.lastDump.at < 0.5) {
      const k = (now - sim.lastDump.at) / 0.5;
      g.rect(cx + k * 60 - 10, bottom - glassH * (1 - k * 0.5), 20, 30).fill({ color: 0x7a6a8a, alpha: 0.6 * (1 - k) });
    }
  }

  private glass(g: Graphics, x: number, y: number, w: number, h: number, fill?: number): void {
    if (fill !== undefined) g.rect(x + 2, y + h * 0.35, w - 4, h * 0.65 - 2).fill({ color: fill, alpha: 0.8 });
    g.moveTo(x, y).lineTo(x + 2, y + h).lineTo(x + w - 2, y + h).lineTo(x + w, y).stroke({ color: 0xe6f2ff, width: 1, alpha: 0.9 });
    g.rect(x + 2, y + h - 2, w - 4, 2).fill({ color: 0xe6f2ff, alpha: 0.35 });
  }

  private coupe(g: Graphics, b: Box, fill: number): void {
    const cx = b.x + b.w / 2;
    const top = b.y + 4;
    g.ellipse(cx, top + 4, b.w / 2 - 2, 9).stroke({ color: 0xe6f2ff, width: 1, alpha: 0.9 });
    if (fill > 0) g.ellipse(cx, top + 5, (b.w / 2 - 4) * fill, 6 * fill).fill({ color: 0xf0eac8, alpha: 0.85 });
    g.rect(cx, top + 13, 1, b.h - 20).fill({ color: 0xe6f2ff, alpha: 0.8 });
    g.rect(cx - 7, b.y + b.h - 6, 15, 2).fill({ color: 0xe6f2ff, alpha: 0.8 });
  }

  /** Liquid layers: one band per pour, growing with a live pour. */
  private liquid(g: Graphics, sim: Shift, x: number, bottomY: number, w: number, h: number, totalCounts: number, _tin: boolean): void {
    const b = sim.build;
    if (!b) return;
    let y = bottomY;
    const per = h / totalCounts;
    const layers = [...b.poured];
    if (sim.pour) layers.push({ slot: sim.pour.slot, counts: (sim.now - sim.pour.t0) / sim.tuning.pour.countSec });
    for (const l of layers) {
      const hh = Math.min(l.counts * per, y - (bottomY - h));
      if (hh <= 0) continue;
      const col = BOTTLE_COLORS[sim.bottleAt(l.slot)?.id ?? ''] ?? 0xffffff;
      g.rect(x, y - hh, w, hh).fill({ color: col, alpha: 0.85 });
      y -= hh;
    }
  }

  private drawMeter(g: Graphics, sim: Shift, b: Box): void {
    g.rect(b.x, b.y, b.w, b.h).fill({ color: 0x120d18, alpha: 0.9 });
    const m = sim.meter();
    if (!m || m.held === null) return;
    const k = clamp01(m.held / m.max);
    g.rect(b.x + 1, b.y + b.h - (b.h - 2) * k - 1, b.w - 2, (b.h - 2) * k).fill({ color: m.shake ? 0xbfd8ff : 0xe8b04a });
  }

  private drawBottle(g: Graphics, sim: Shift, slot: Box, i: number, s: number, v: ViewState): void {
    const bottle = sim.bottleAt(i);
    const col = BOTTLE_COLORS[bottle?.id ?? ''] ?? 0xffffff;
    const pouring = sim.pour?.slot === i;
    const lift = pouring ? 6 * s : 0;
    const cx = slot.x + slot.w / 2;
    const bodyW = Math.min(24 * s, slot.w - 12);
    const bodyH = Math.min(30 * s, slot.h * 0.5);
    const base = slot.y + slot.h - 6 * s - lift;
    g.roundRect(cx - bodyW / 2, base - bodyH, bodyW, bodyH, 3).fill({ color: col, alpha: 0.92 });
    g.rect(cx - 4 * s, base - bodyH - 12 * s, 8 * s, 13 * s).fill({ color: col, alpha: 0.92 });
    g.rect(cx - 3 * s, base - bodyH - 16 * s, 6 * s, 4 * s).fill({ color: 0x9aa0aa });
    g.rect(cx - bodyW / 2 + 2, base - bodyH + 8 * s, bodyW - 4, 9 * s).fill({ color: 0xf2e9d8, alpha: 0.85 });
    void v;
  }

  private drawOptionCells(g: Graphics, sim: Shift, cells: readonly Box[], _s: number): void {
    const o = sim.options;
    if (!o) return;
    cells.forEach((c) => {
      g.rect(c.x, c.y, c.w, c.h).fill({ color: 0xf2ead6, alpha: 0.95 });
      g.rect(c.x, c.y, c.w, c.h).stroke({ color: 0xb8a88a, width: 1 });
    });
  }

  private dimAround(g: Graphics, area: Box, hole: Box | null, alpha: number): void {
    const col = 0x1a1424;
    if (!hole) {
      g.rect(area.x, area.y, area.w, area.h).fill({ color: col, alpha });
      return;
    }
    const x0 = Math.max(area.x, hole.x);
    const x1 = Math.min(area.x + area.w, hole.x + hole.w);
    const y0 = Math.max(area.y, hole.y);
    const y1 = Math.min(area.y + area.h, hole.y + hole.h);
    g.rect(area.x, area.y, area.w, y0 - area.y).fill({ color: col, alpha });
    g.rect(area.x, y1, area.w, area.y + area.h - y1).fill({ color: col, alpha });
    g.rect(area.x, y0, x0 - area.x, y1 - y0).fill({ color: col, alpha });
    g.rect(x1, y0, area.x + area.w - x1, y1 - y0).fill({ color: col, alpha });
  }

  // ------------------------------------------------------------------- phone

  private drawPhone(sim: Shift | null, v: ViewState): void {
    const pl = this.pl as PhoneLayout;
    const pb = this.pb as PhoneBoxes;
    const camL = Math.round(v.camL);
    if (camL !== this.plateCamL) {
      this.plateCamL = camL;
      this.plate.texture = new Texture({ source: this.tex.plate.source, frame: new Rectangle(camL + 24, 0, PHONE_W, PHONE_WINDOW_ROWS) });
      const ct = COUNTER_Y + PHONE_DY;
      this.counter.texture = new Texture({ source: this.tex.plate.source, frame: new Rectangle(camL + 24, ct, PHONE_W, PHONE_WINDOW_ROWS - ct) });
      this.counter.position.set(0, ct);
    }
    this.drawBusts(sim, v);
    const g = this.wg;
    // The bottom block.
    g.rect(0, PHONE_WINDOW_ROWS, PHONE_W, pl.H - PHONE_WINDOW_ROWS).fill({ color: 0x1a1222 });
    g.rect(0, pb.strip.y, PHONE_W, pb.strip.h).fill({ color: 0x120d18 });
    g.rect(0, pb.rail.y, PHONE_W, pb.rail.h).fill({ color: 0x150f1a });
    g.rect(0, pb.rail.y, PHONE_W, 2).fill({ color: 0x5a4a66 });
    g.rect(0, pb.tray.y, PHONE_W, pb.tray.h).fill({ color: 0x211828 });
    g.rect(pb.sink.x, pb.sink.y, pb.sink.w, pb.sink.h).fill({ color: 0x2c2434, alpha: 0.6 });
    g.rect(0, pb.bottom.y, PHONE_W, pb.bottom.h).fill({ color: 0x18121e });
    if (!sim) return;
    const listening = !!sim.listen && sim.inPlay;

    for (let i = 1; i <= 8; i++) this.drawBottle(g, sim, pb.slot(i), i, Math.min(1.25, pl.railH / 60), v);
    this.drawVessels(g, sim, v, pb.glass, pb.coupe, Math.min(1.1, pl.trayH / 64));
    this.drawMeter(g, sim, pb.meter);
    this.drawJar(g, { x: pb.jar.x + 30, y: pb.jar.y + 2, w: 36, h: 40 }, sim);
    this.drawRegister(g, { x: pb.register.x + 20, y: pb.register.y, w: 56, h: 44 }, sim, v);
    if (sim.options) this.drawOptionCells(g, sim, pb.options, 1);

    if (listening) {
      const ch = sim.listen?.channel;
      const tgt = ch && ch !== 'staff' ? { x: STATION_C[ch] - v.camL - 60, y: 40, w: 120, h: PHONE_WINDOW_ROWS - 40 } : null;
      this.dimAround(g, { x: 0, y: 0, w: PHONE_W, h: PHONE_WINDOW_ROWS }, tgt, 0.38);
      if (tgt) g.rect(tgt.x + 4, tgt.y + 4, tgt.w - 8, tgt.h - 12).stroke({ color: 0xbff6ff, width: 1, alpha: 0.7 });
      // The bottom block dims and refuses pours.
      g.rect(0, pb.rail.y, PHONE_W, pb.rail.h + pb.tray.h).fill({ color: 0x0c0810, alpha: 0.5 });
    }
    // The hands and the rag stay lit over the dimmed block.
    this.drawRag(g, sim, v, pb.rag);
    if (sim.close) this.drawCloseWorld(g, sim, v, true);
  }

  // ------------------------------------------------------------------- close

  private drawCloseWorld(g: Graphics, sim: Shift, v: ViewState, phone: boolean): void {
    const cs = sim.close;
    if (!cs) return;
    const tc = sim.tuning.close;
    const pb = this.pb;
    if (phone && pb) {
      // The hands zone dims under the close objects.
      g.rect(0, pb.rail.y, PHONE_W, pb.rail.h + pb.tray.h).fill({ color: 0x0c0810, alpha: 0.55 });
    }
    // Vidal's dupes and bank bag by the register.
    if (sim.now >= cs.at + tc.vidalEnter + 0.4) {
      const rx = phone ? this.wx(560, v) : 548;
      const ry = phone ? this.wy(270) : 238;
      g.rect(rx - 30, ry, 22, 10).fill({ color: 0xf0e6d0 });
      g.rect(rx - 30, ry + 4, 22, 1).fill({ color: 0xc04040 });
      g.roundRect(rx - 4, ry - 2, 24, 13, 3).fill({ color: 0x3a4a6a });
    }
    // The X-read tape and the door clicker.
    const tape = phone && pb ? pb.tape : D.tape;
    const clicker = phone && pb ? pb.clicker : D.clicker;
    const printing = cs.step === 'printing';
    const printK = printing ? clamp01((sim.now - cs.stepAt) / tc.print) : cs.tapePrinted ? 1 : 0;
    if (printK > 0 && !cs.tapeTorn) {
      const h = tape.h * printK;
      g.rect(tape.x, tape.y + tape.h - h, tape.w, h).fill({ color: 0xf4f0e6 });
      for (let y = tape.y + tape.h - h + 6; y < tape.y + tape.h - 4; y += 7) g.rect(tape.x + 6, y, tape.w * 0.6, 1).fill({ color: 0x9a948a, alpha: 0.6 });
    }
    if (printK > 0) {
      g.roundRect(clicker.x, clicker.y, clicker.w, clicker.h, 6).fill({ color: 0x6a6e78 });
      g.rect(clicker.x + 6, clicker.y + clicker.h * 0.3, clicker.w - 12, clicker.h * 0.4).fill({ color: 0x1a1a20 });
    }
    // The napkin.
    if (['napkin', 'list', 'folding'].includes(cs.step)) {
      const nb = phone && pb ? pb.napkin : D.napkin;
      const inK = cs.step === 'napkin' ? clamp01((sim.now - cs.stepAt) / 0.3) : 1;
      const fold = cs.step === 'folding' ? clamp01((sim.now - cs.stepAt) / tc.fold) : 0;
      const y = nb.y + (1 - inK) * 120 + fold * 160;
      const sc = 1 - fold * 0.6;
      g.rect(nb.x + (nb.w * (1 - sc)) / 2, y, nb.w * sc, nb.h * sc).fill({ color: 0xf4efe2, alpha: 1 - fold * 0.5 });
      g.rect(nb.x + (nb.w * (1 - sc)) / 2, y, nb.w * sc, nb.h * sc).stroke({ color: 0xc8bea8, width: 1 });
    }
    // The slip.
    if (cs.step === 'slip') {
      const sb = phone && pb ? pb.slip : D.slip;
      g.rect(sb.x, sb.y, sb.w, sb.h).fill({ color: 0xf6f1e4 });
      g.rect(sb.x, sb.y, sb.w, sb.h).stroke({ color: 0xbfb5a0, width: 1 });
    }
  }

  // ---------------------------------------------------------- crisp overlays

  private drawOverlays(sim: Shift | null, v: ViewState): void {
    const f = this.fit as Fit;
    const o = this.overlay;
    const ug = this.ug;
    this.cover = [];
    // Bars outside the canvas.
    if (!sim) {
      this.gate(v);
      return;
    }
    const nc = sim.close;
    const napUp = !!nc && (nc.step === 'napkin' || nc.step === 'list' || (nc.step === 'folding' && sim.now - nc.stepAt < sim.tuning.close.fold * 0.85));
    this.cover = [];
    if (napUp) this.cover.push({ ...(this.pb ? this.pb.napkin : D.napkin), keep: 'nap.' });
    // On the phone the tape and the clicker sit over the rail labels.
    if (this.pb && nc && (nc.tapePrinted || nc.step === 'printing') && !nc.tapeTorn) this.cover.push({ ...this.pb.tape, keep: 'tape.' }, { ...this.pb.clicker, keep: 'clicker' });
    if (this.pb) this.phoneText(sim, v);
    else this.desktopText(sim, v);
    this.chalkMarks(sim, v);
    this.closeText(sim, v);

    // Date card, fade up, end card.
    const W = f.W;
    const H = f.H;
    if (sim.now < 0) {
      const k = sim.now < -sim.tuning.intro.fade ? 1 : -sim.now / sim.tuning.intro.fade;
      o.rect(this.X(0), this.Y(0), this.S(W), this.S(H)).fill({ color: 0x000000, alpha: k });
      if (sim.now < -sim.tuning.intro.fade) this.tt('datecard', sim.night.dateCard, W / 2, H / 2, this.pb ? 22 : 16, CREAM, { ax: 0.5, ay: 0.5 });
    }
    const cs = sim.close;
    if (cs && (cs.step === 'fade' || cs.step === 'card')) {
      const k = cs.step === 'fade' ? clamp01((sim.now - cs.stepAt) / sim.tuning.close.fade) : 1;
      o.rect(this.X(0), this.Y(0), this.S(W), this.S(H)).fill({ color: 0x000000, alpha: k });
      if (cs.step === 'card') {
        this.tt('nextcard', sim.night.nextCard, W / 2, H / 2 - (this.pb ? 30 : 20), this.pb ? 22 : 16, CREAM, { ax: 0.5, ay: 0.5 });
        if (sim.now - cs.stepAt > 2) {
          const st = sim.bundle.strings.ui;
          this.tt('nightend', st.nightEnd, W / 2, H / 2 + (this.pb ? 20 : 10), this.pb ? 13 : 9, AMBER, { ax: 0.5, ay: 0.5 });
          this.tt('notepad', sim.notepad(), W / 2, H / 2 + (this.pb ? 50 : 26), this.pb ? 11 : 7, DIM, { ax: 0.5, ay: 0.5, wrap: this.pb ? 320 : 400 });
          this.tt('replay', this.pb ? st.replay.phone : st.replay.desktop, W / 2, H / 2 + (this.pb ? 90 : 46), this.pb ? 12 : 8, CREAM, { ax: 0.5, ay: 0.5, alpha: 0.6 + 0.4 * Math.sin(v.time * 3) });
        }
      }
    }
    if (v.paused) {
      o.rect(this.X(0), this.Y(0), this.S(W), this.S(H)).fill({ color: 0x0c0810, alpha: 0.6 });
      const st = sim.bundle.strings.ui;
      this.tt('paused', st.paused, W / 2, H / 2 - 10, this.pb ? 22 : 16, CREAM, { ax: 0.5, ay: 0.5 });
      this.tt('resume', this.pb ? st.resume.phone : st.resume.desktop, W / 2, H / 2 + 14, this.pb ? 12 : 8, DIM, { ax: 0.5, ay: 0.5 });
    }
    void ug;
  }

  private gate(v: ViewState): void {
    const f = this.fit as Fit;
    this.overlay.rect(this.X(0), this.Y(0), this.S(f.W), this.S(f.H)).fill({ color: BAR_COLOR, alpha: 0.82 });
    void v;
  }

  /** Start gate text (needs strings; the app passes them before a sim exists). */
  drawGate(label: string, title = ''): void {
    const f = this.fit;
    if (!f || f.mode === 'rotate') return;
    if (title) this.tt('gate.title', title, f.W / 2, f.H / 2 - (this.pb ? 34 : 24), this.pb ? 30 : 24, PINK, { ax: 0.5, ay: 0.5 });
    this.tt('gate', label, f.W / 2, f.H / 2 + (title ? (this.pb ? 14 : 10) : 0), this.pb ? 16 : 11, CREAM, { ax: 0.5, ay: 0.5 });
  }

  /** Words of one utterance laid out in rows; returns rows used. */
  private words(key: string, u: Utterance, sim: Shift, x: number, y: number, maxW: number, size: number, lineH: number, maxRows: number, color: string, skipRows = 0, missedAsBlank = false): number {
    const ug = this.ug;
    const css = this.S(size);
    const space = this.text.measure(' ', css);
    // Garble shows as blip glyphs; once any word of the line was heard, missed words show as blanks.
    const heardAny = missedAsBlank || u.captured.some((c) => c === true);
    let row = 0;
    let cx = 0;
    const maxCss = this.S(maxW);
    for (let i = 0; i < u.words.length; i++) {
      const w = u.words[i];
      if (!w || sim.now < w.start) break;
      const cap = u.captured[i];
      const clear = u.clear[i];
      let kind: 'text' | 'blank' | 'glyph';
      if (cap === true) kind = 'text';
      else if (cap === false) kind = heardAny || clear ? 'blank' : 'glyph';
      else kind = clear ? 'text' : 'glyph';
      const ww = kind === 'glyph' ? css * 0.9 : this.text.measure(w.text, css);
      if (cx > 0 && cx + ww > maxCss) {
        row++;
        cx = 0;
      }
      const r = row - skipRows;
      if (r >= maxRows) break;
      if (r >= 0) {
        const px = this.X(x) + cx;
        const py = this.Y(y + r * lineH);
        if (kind === 'text') this.text.draw(`${key}.${i}`, w.text, px, py, css, color);
        else if (kind === 'blank') ug.rect(px, py + css * 0.95, ww, Math.max(1, css * 0.09)).fill({ color: 0xf2e9d8, alpha: 0.75 });
        else {
          // A blip glyph: a short squiggle.
          const gy = py + css * 0.55;
          const gx = px + css * 0.1;
          const a = css * 0.17;
          ug.moveTo(gx, gy).lineTo(gx + a, gy - a).lineTo(gx + 2 * a, gy + a).lineTo(gx + 3 * a, gy - a).lineTo(gx + 4 * a, gy).stroke({ color: 0xc8a8d8, width: Math.max(1, css * 0.08), alpha: 0.8 });
        }
      }
      cx += ww + space;
    }
    return row + 1;
  }

  private tagFor(sim: Shift, u: Utterance): string {
    const sp = sim.night.speakers[u.speaker];
    if (sp) return sp.tag;
    if (u.channel !== 'staff') return sim.bundle.strings.ui.stations[u.channel];
    return u.speaker.toUpperCase();
  }

  private tagColor(u: Utterance): string {
    if (u.channel === 'staff') return AMBER;
    if (u.free || u.bark) return CYAN;
    return PINK;
  }

  private recent(sim: Shift, ch: string, keep = 3): Utterance | null {
    let best: Utterance | null = null;
    for (const u of sim.utterances) {
      if (u.channel !== ch || u.start > sim.now || u.end + keep < sim.now) continue;
      if (!best || u.start > best.start) best = u;
    }
    return best;
  }

  private desktopText(sim: Shift, v: ViewState): void {
    const ug = this.ug;
    // Station bands.
    for (const s of STATION_KEYS) {
      const u = this.recent(sim, s);
      if (!u) continue;
      const b = D.band(s);
      const garbled = !u.free && !u.captured.some((c, i) => c === true || u.clear[i] === true);
      // A settled station shows no glyphs and no tag.
      if (garbled && sim.settled[s]) continue;
      ug.rect(this.X(b.x), this.Y(b.y), this.S(b.w), this.S(b.h)).fill({ color: BAR_COLOR, alpha: 0.72 });
      this.t(`band.${s}.tag`, this.tagFor(sim, u), b.x + 4, b.y + 2, 6, this.tagColor(u), { alpha: garbled ? 0.45 : 1 });
      this.words(`band.${s}.${u.id}`, u, sim, b.x + 4, b.y + 11, b.w - 8, 8, 10, 3, CREAM);
    }
    // End-slot band: Lalo and Vidal.
    const su = this.recent(sim, 'staff');
    if (su) {
      const b = D.endBand;
      ug.rect(this.X(b.x), this.Y(b.y), this.S(b.w), this.S(b.h + 8)).fill({ color: BAR_COLOR, alpha: 0.72 });
      this.t('band.staff.tag', this.tagFor(sim, su), b.x + 4, b.y + 2, 6, AMBER);
      this.words(`band.staff.${su.id}`, su, sim, b.x + 4, b.y + 10, b.w - 8, 7, 8.5, 3, CREAM);
    }
    // Chits and Learning cards.
    for (const c of sim.seated()) {
      const rid = this.chitRecipe(sim, c);
      if (!rid || !c.seat) continue;
      const r = sim.bundle.rail.recipes[rid];
      if (!r) continue;
      const b = D.chit(c.seat);
      this.t(`chit.${c.seat}`, r.chit, b.x + b.w / 2, b.y + 1.5, 7, '#2a1a24', { ax: 0.5 });
      this.t(`card.${c.seat}`, r.card, b.x + b.w / 2, b.y - 9, 6, CHALK, { ax: 0.5, alpha: 0.85 });
    }
    // Bottle labels and keys; the Learning outline.
    for (let i = 1; i <= 8; i++) {
      const s = D.slot(i);
      const bt = sim.bottleAt(i);
      this.t(`bkey.${i}`, String(i), s.x + 3, s.y + 6, 6, DIM);
      if (bt) this.t(`blab.${i}`, bt.label, s.x + s.w / 2, s.y + s.h - 12, 6, CREAM, { ax: 0.5 });
    }
    this.outline(sim, (i) => D.slot(i), { x: D.build.x + 20, y: D.build.y + 20, w: 32, h: 54 }, v.time);
    this.meterMarks(sim, D.meter);
    this.judgeFlash(sim, D.meter.x + 12, D.meter.y + 20, 8);
    // Options.
    if (sim.options) this.optionText(sim, D.options, 7.5, 6, v);
    // Jar status in play, tip floats.
    this.tipFloats(sim, D.jar.x + 20, D.jar.y - 4, 7);
  }

  private phoneText(sim: Shift, v: ViewState): void {
    const pb = this.pb as PhoneBoxes;
    const ug = this.ug;
    const st = sim.bundle.strings.ui;
    // Pause button.
    if (sim.inPlay && !v.paused) {
      ug.roundRect(this.X(pb.pause.x + 6), this.Y(pb.pause.y + 6), this.S(32), this.S(32), this.S(6)).fill({ color: BAR_COLOR, alpha: 0.6 });
      this.t('pausebtn', st.pauseButton, pb.pause.x + pb.pause.w / 2, pb.pause.y + pb.pause.h / 2, 12, CREAM, { ax: 0.5, ay: 0.5 });
    }
    // The dialogue strip: the current order, then every channel's recent lines.
    const sx = pb.strip.x + 8;
    let y = pb.strip.y + 4;
    const front = sim.build ? sim.customer(sim.build.cid) : sim.front();
    const rid = front ? this.chitRecipe(sim, front) : null;
    if (front?.seat && rid) {
      const r = sim.bundle.rail.recipes[rid];
      if (r) {
        this.t('strip.order', `${st.stations[front.seat]} · ${r.chit}`, sx, y, 11, CYAN);
        this.t('strip.card', r.card, PHONE_W - 8, y, 10, CHALK, { ax: 1, alpha: 0.85 });
        const frac = front.patienceMax ? front.patience / front.patienceMax : 0;
        ug.rect(this.X(sx), this.Y(y + 14), this.S(120 * frac), this.S(2)).fill({ color: frac > 0.6 ? 0x7fd08a : frac > 0.3 ? 0xe8c25a : 0xe05a5a });
      }
    }
    y += 20;
    const unheard = (u: Utterance) => !u.free && u.channel !== 'staff' && !u.captured.some((c, i) => c === true || u.clear[i] === true);
    const lines = sim.utterances
      .filter((u) => u.start <= sim.now && u.end + 5 > sim.now)
      // A settled station shows no glyphs and no tag.
      .filter((u) => !(u.channel !== 'staff' && sim.settled[u.channel] && unheard(u)))
      .sort((a, b) => a.start - b.start)
      .slice(-3);
    // Lay out from the bottom: newest lines last; three rows in all.
    const rowH = 18;
    let rows = 0;
    const plan: Array<{ u: Utterance; rows: number }> = [];
    for (let i = lines.length - 1; i >= 0 && rows < 3; i--) {
      const u = lines[i] as Utterance;
      const n = Math.min(3 - rows, this.countRows(sim, u, 336 - 70, 14));
      plan.unshift({ u, rows: n });
      rows += n;
    }
    for (const { u, rows: n } of plan) {
      const garbled = !u.free && u.channel !== 'staff' && !u.captured.some((c, i) => c === true || u.clear[i] === true);
      this.t(`strip.tag.${u.id}`, this.tagFor(sim, u), sx, y + 2, 10, this.tagColor(u), { alpha: garbled ? 0.45 : 1 });
      const total = this.countRows(sim, u, 336 - 70, 14);
      this.words(`strip.${u.id}`, u, sim, sx + 62, y, 336 - 70, 14, rowH, n, CREAM, Math.max(0, total - n));
      y += n * rowH;
    }
    // Bottle labels, the outline, the meter, the judgement.
    for (let i = 1; i <= 8; i++) {
      const s = pb.slot(i);
      const bt = sim.bottleAt(i);
      if (bt) this.t(`blab.${i}`, bt.label, s.x + s.w / 2, s.y + s.h - 13, 9, CREAM, { ax: 0.5 });
    }
    this.outline(sim, (i) => pb.slot(i), pb.glass, v.time);
    this.meterMarks(sim, pb.meter);
    this.judgeFlash(sim, pb.meter.x + 14, pb.meter.y + 10, 12);
    if (sim.options) this.optionText(sim, pb.options, 12, 11, v);
    this.tipFloats(sim, pb.jar.x + 48, pb.jar.y - 6, 11);
  }

  private countRows(sim: Shift, u: Utterance, maxW: number, size: number): number {
    const css = this.S(size);
    const space = this.text.measure(' ', css);
    let row = 1;
    let cx = 0;
    const maxCss = this.S(maxW);
    for (const w of u.words) {
      if (sim.now < w.start) break;
      const ww = this.text.measure(w.text, css);
      if (cx > 0 && cx + ww > maxCss) {
        row++;
        cx = 0;
      }
      cx += ww + space;
    }
    return row;
  }

  /**
   * The Learning outline: a thin cream line around the next needed object.
   * On the tin it breathes until the shake starts, so the method step is not a still frame.
   */
  private outline(sim: Shift, slot: (i: number) => Box, tin: Box, time: number): void {
    const o = sim.outline();
    if (!o || !sim.inPlay) return;
    const b = o.kind === 'bottle' ? slot(o.slot) : tin;
    const x = this.X(b.x + 1);
    const y = this.Y(b.y + 1);
    const w = this.S(b.w - 2);
    const h = this.S(b.h - 2);
    if (o.kind === 'tin' && !sim.shake) {
      const k = tinPulse(time);
      this.ug.rect(x, y, w, h).fill({ color: 0xf2e9d8, alpha: 0.1 * k });
      this.ug.rect(x, y, w, h).stroke({ color: 0xf2e9d8, width: Math.max(1, this.S(0.6 + 1.6 * k)), alpha: 0.55 + 0.45 * k });
      return;
    }
    this.ug.rect(x, y, w, h).stroke({ color: 0xf2e9d8, width: Math.max(1, this.S(0.6)), alpha: 0.85 });
  }

  /** Target tick and the Perfect and Good zones in chalk cream (N1–N3). */
  private meterMarks(sim: Shift, b: Box): void {
    const m = sim.meter();
    if (!m || !sim.inPlay) return;
    const ug = this.ug;
    const y = (sec: number) => this.Y(b.y + b.h - (b.h * sec) / m.max);
    const x0 = this.X(b.x - 2);
    const w = this.S(b.w + 4);
    ug.rect(x0, y(m.target + m.good), w, y(m.target - m.good) - y(m.target + m.good)).stroke({ color: 0xefe6cf, width: 1, alpha: 0.55 });
    ug.rect(x0, y(m.target + m.perfect), w, y(m.target - m.perfect) - y(m.target + m.perfect)).fill({ color: 0xefe6cf, alpha: 0.28 });
    ug.rect(x0 - this.S(2), y(m.target) - 1, w + this.S(4), 2).fill({ color: 0xefe6cf, alpha: 0.95 });
  }

  private judgeFlash(sim: Shift, x: number, y: number, size: number): void {
    const j = sim.judgeFlash;
    if (!j || sim.now - j.at > sim.tuning.chalk.judgeFlashSec) return;
    const word = sim.bundle.strings.judge[j.grade];
    this.t('judge', word, x, y, size, j.grade === 'miss' ? '#e08a8a' : CHALK, { alpha: 0.85 });
  }

  private optionText(sim: Shift, cells: readonly Box[], size: number, keySize: number, v: ViewState): void {
    const o = sim.options;
    if (!o) return;
    const labels = [...o.choices.map((c) => ({ key: c.key, text: c.text })), { key: o.silence.key, text: o.silence.label || sim.bundle.strings.ui.optionSilence }];
    labels.forEach((l, i) => {
      const c = cells[i];
      if (!c) return;
      this.t(`opt.k.${i}`, this.pb ? '' : l.key, c.x + 4, c.y + c.h / 2, keySize, '#7a3a52', { ay: 0.5 });
      this.t(`opt.t.${i}`, l.text, c.x + (this.pb ? 8 : 16), c.y + c.h / 2, size, '#2a1a24', { ay: 0.5, wrap: c.w - (this.pb ? 12 : 20) });
    });
    // Time left.
    const k = clamp01((o.until - sim.now) / (o.until - o.shownAt));
    const first = cells[0] as Box;
    const last = cells[cells.length - 1] as Box;
    const x0 = first.x;
    const x1 = last.x + last.w;
    this.ug.rect(this.X(x0), this.Y(last.y + last.h + 1), this.S((x1 - x0) * k), this.S(1.5)).fill({ color: 0xefe6cf, alpha: 0.7 });
    void v;
  }

  private tipFloats(sim: Shift, x: number, y: number, size: number): void {
    if (this.seenFor !== sim) {
      this.seenFor = sim;
      this.seen.clear();
      this.floats = [];
    }
    for (const c of sim.customers) {
      const seen = this.seen.get(c.id);
      if (!seen) {
        // First sight (a fresh customer, or a debug jump): no float for what came before.
        this.seen.set(c.id, { n: c.servedByPlayer, tips: c.tips });
        continue;
      }
      if (c.servedByPlayer > seen.n) {
        const tip = c.tips - seen.tips;
        if (tip > 0) this.floats.push({ str: sim.bundle.strings.ui.money.replace('{n}', tip.toFixed(2)), x, y, at: sim.now });
        this.seen.set(c.id, { n: c.servedByPlayer, tips: c.tips });
      }
    }
    this.floats = this.floats.filter((f) => sim.now - f.at < 1.2 && sim.now >= f.at);
    this.floats.forEach((f, i) => {
      const k = (sim.now - f.at) / 1.2;
      this.t(`float.${i}`, f.str, f.x, f.y - k * 12, size, '#bfe8a0', { ax: 0.5, alpha: 1 - k });
    });
  }

  private chalkMarks(sim: Shift, v: ViewState): void {
    const phone = !!this.pb;
    const strings = sim.bundle.strings.chalk;
    const draw = (id: ChalkId, b: Box, text: string, alpha = 0.8) => {
      const size = phone ? 12 : 9;
      this.t(`chalk.${id}`, text, b.x + b.w / 2, b.y + b.h / 2, size, CHALK, { ax: 0.5, ay: 0.5, alpha });
    };
    const ch = sim.chalk;
    const pick = (id: ChalkId) => (phone ? strings[id].phone : strings[id].desktop);
    if (ch.bottle.on) {
      const o = sim.outline();
      if (o?.kind === 'bottle' && !sim.listen) {
        const b = phone ? (this.pb as PhoneBoxes).chalk.bottle(o.slot) : D.chalk.bottle(o.slot);
        draw('bottle', b, pick('bottle').replace('{n}', String(o.slot)));
      }
    }
    if (ch.neighbour.on) {
      const b = phone ? (this.pb as PhoneBoxes).chalk.neighbour : D.chalk.neighbour;
      // The box is laid out under S3; the mark sits under whichever station spoke unheard.
      const shift = (phone ? -(v.camL - 40) : 0) + STATION_C[sim.neighbourAt] - STATION_C.s3;
      draw('neighbour', { ...b, x: b.x + shift }, pick('neighbour'));
    }
    if (ch.hands_busy.on) {
      const k = clamp01((sim.now - ch.hands_busy.at) / sim.tuning.chalk.handsBusySec);
      draw('hands_busy', phone ? (this.pb as PhoneBoxes).chalk.hands_busy : D.chalk.hands_busy, pick('hands_busy'), 0.8 * (k < 0.75 ? 1 : (1 - k) * 4));
    }
    if (ch.shaker.on && sim.build?.methodReady) draw('shaker', phone ? (this.pb as PhoneBoxes).chalk.shaker : D.chalk.shaker, pick('shaker'));
    for (const id of ['register', 'jar', 'napkin_slot'] as const) {
      if (ch[id].on) draw(id, phone ? (this.pb as PhoneBoxes).chalk[id] : D.chalk[id], pick(id));
    }
  }

  private closeText(sim: Shift, v: ViewState): void {
    const cs = sim.close;
    if (!cs) return;
    const phone = !!this.pb;
    const pb = this.pb;
    const st = sim.bundle.strings.ui;
    const tape = phone && pb ? pb.tape : D.tape;
    const clicker = phone && pb ? pb.clicker : D.clicker;
    const size = phone ? 13 : 7;
    const focusBox = (b: Box) => this.ug.rect(this.X(b.x - 1), this.Y(b.y - 1), this.S(b.w + 2), this.S(b.h + 2)).stroke({ color: 0xefe6cf, width: 2, alpha: 0.9 });
    if (cs.tapePrinted && !cs.tapeTorn) {
      this.t('tape.h', st.xread, tape.x + 4, tape.y + 6, size * 0.8, '#4a4038');
      this.t('tape.v', st.money.replace('{n}', sim.night.close.xread.toLocaleString('en-US')), tape.x + 4, tape.y + 6 + size * 1.4, size, '#2a2420');
    }
    if (cs.tapePrinted || cs.step === 'printing') {
      this.t('clicker', String(sim.night.close.clicker), clicker.x + clicker.w / 2, clicker.y + clicker.h / 2, size * 1.3, '#ffe9a8', { ax: 0.5, ay: 0.5 });
    }
    const jarB = phone && pb ? pb.jar : D.jar;
    if (['counted', 'napkin', 'list', 'folding', 'slip', 'lalo'].includes(cs.step)) {
      const jt = st.jarTotal.replace('{n}', String(sim.jarTotal()));
      // The phone jar is narrow: the total sits on the counter above it.
      if (phone) this.t('jar.total', jt, jarB.x + 48, jarB.y - 8, size * 1.2, CREAM, { ax: 0.5, ay: 0.5 });
      else this.t('jar.total', jt, jarB.x + jarB.w / 2, jarB.y + jarB.h / 2, size * 1.2, '#2a1a24', { ax: 0.5, ay: 0.5 });
    }
    // Keyboard focus ring (desktop Tab cycling).
    if (!phone && v.focus) {
      const fb: Record<string, Box> = { register: D.register, tip_jar: D.jar, tape: D.tape, napkin_slot: D.napkinSlot };
      const b = v.focus === 'candidate' ? D.candidate(v.candidateFocus) : fb[v.focus];
      if (b) focusBox(b);
    }
    // The napkin.
    if (['napkin', 'list', 'folding'].includes(cs.step)) {
      const k = cs.step === 'folding' ? 1 - clamp01((sim.now - cs.stepAt) / sim.tuning.close.fold) : 1;
      if (k <= 0.15) return;
      const title = phone && pb ? pb.napkinTitle : D.napkinTitle;
      const slot = phone && pb ? pb.napkinSlot : D.napkinSlot;
      const heard = phone && pb ? pb.napkinHeard : D.napkinHeard;
      const hand = '#3a3050';
      const ts = phone ? 16 : 9;
      this.t('nap.title', sim.night.napkin.title, title.x, title.y, ts, hand, { alpha: k });
      this.ug.rect(this.X(slot.x), this.Y(slot.y + slot.h - 2), this.S(slot.w), 1).fill({ color: 0x5a5070, alpha: k });
      if (cs.pick) {
        const name = cs.pick === 'blank' ? sim.night.napkin.blank : (sim.night.napkin.candidates.find((c) => c.anchor === cs.pick)?.name ?? '');
        this.t('nap.pick', name, slot.x + 4, slot.y + 2, ts, '#1a2a6a', { alpha: k });
      }
      if (cs.step === 'list') {
        sim.candidates().forEach((c, i) => {
          const r = phone && pb ? pb.candidate(i) : D.candidate(i);
          this.ug.rect(this.X(r.x), this.Y(r.y), this.S(r.w), this.S(r.h)).fill({ color: 0xe8e0cc, alpha: 0.9 });
          this.t(`nap.c.${i}`, c.name, r.x + 4, r.y + 2, phone ? 15 : 8, '#1a2a6a');
          if (c.source) {
            const u = this.sourceUtt(sim, c.source);
            if (u) this.words(`nap.cs.${i}`, u, sim, r.x + (phone ? 90 : 60), r.y + (phone ? 4 : 3), r.w - (phone ? 94 : 64), phone ? 11 : 6, phone ? 14 : 7, phone ? 2 : 1, '#5a5070', 0, true);
          }
          if (!phone && v.focus === 'candidate' && v.candidateFocus === i) focusBox(r);
        });
      } else {
        // Heard lines: captured words as text, missed words as blanks, a missed line as a row of blanks.
        const rows = sim.napkinLines();
        const rh = heard.h / 3;
        rows.forEach((row, i) => {
          const y = heard.y + i * rh;
          if (row.utt && row.utt.captured.some((c) => c === true)) {
            this.words(`nap.h.${i}`, row.utt, sim, heard.x, y, heard.w, phone ? 12 : 7, rh, 1, hand, 0, true);
          } else {
            const n = row.utt ? row.utt.words.length : 6;
            const css = this.S(phone ? 12 : 7);
            let x = this.X(heard.x);
            for (let w = 0; w < n; w++) {
              const ww = css * (2 + ((w * 7) % 4));
              this.ug.rect(x, this.Y(y) + css, ww, 1).fill({ color: 0x5a5070, alpha: 0.8 * k });
              x += ww + css * 0.5;
            }
          }
        });
      }
    }
    if (cs.step === 'slip' && cs.slipText) {
      const sb = phone && pb ? pb.slip : D.slip;
      this.t('slip', cs.slipText, sb.x + sb.w / 2, sb.y + sb.h / 2, phone ? 26 : 16, '#2a2050', { ax: 0.5, ay: 0.5 });
    }
  }

  private sourceUtt(sim: Shift, ref: string): Utterance | null {
    const [knot, lineId] = ref.split('.');
    let best: Utterance | null = null;
    for (const u of sim.utterances) if (u.knot === knot && u.lineId === lineId) best = u;
    return best;
  }
}
