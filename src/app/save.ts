// What night one needs kept between visits: who the player is (set once, in the prologue),
// what the prologue left behind, what each finished night filed, and the post chain's tier
// on this device. One JSON value in localStorage; anything that does not read back as this
// shape is treated as no save.
import type { SceneResult } from '../sim/scene';
import type { ShiftResult } from '../sim/shift';

export const SAVE_KEY = 'cover-charge.save';
export const TIER_KEY = 'cover-charge.tier';
export const SAVE_VERSION = 1;

export interface Save {
  v: typeof SAVE_VERSION;
  /** The content the save was written against (bundle hash); kept for later migrations. */
  content: string;
  player: { name: string; f: boolean; background: string | null };
  /** Flags, story events and crumbs the prologue left: what night one starts from. */
  flags: Record<string, string | number | boolean>;
  events: string[];
  crumbs: string[];
  /** Knots played once. */
  seen: string[];
  /** What each finished night filed, by night id (a replay writes over it). */
  nights: Record<string, NightRecord>;
}

export interface NightRecord {
  flags: Record<string, string | number | boolean>;
  crumbs: string[];
  report: Record<string, { who: string }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Read a stored value; null unless it is a save of this version. */
export function parseSave(raw: string | null): Save | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(v) || v['v'] !== SAVE_VERSION) return null;
  const p = v['player'];
  if (!isRecord(p) || typeof p['name'] !== 'string' || !p['name'] || typeof p['f'] !== 'boolean') return null;
  const nights: Save['nights'] = {};
  if (isRecord(v['nights'])) {
    for (const [k, x] of Object.entries(v['nights'])) if (isRecord(x)) nights[k] = { flags: flagsOf(x['flags']), crumbs: strings(x['crumbs']), report: reportOf(x['report']) };
  }
  return {
    v: SAVE_VERSION,
    content: typeof v['content'] === 'string' ? v['content'] : '',
    player: { name: p['name'], f: p['f'], background: typeof p['background'] === 'string' ? p['background'] : null },
    flags: flagsOf(v['flags']),
    events: strings(v['events']),
    crumbs: strings(v['crumbs']),
    seen: strings(v['seen']),
    nights,
  };
}

function flagsOf(v: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (isRecord(v)) for (const [k, x] of Object.entries(v)) if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out[k] = x;
  return out;
}

function reportOf(v: unknown): Record<string, { who: string }> {
  const out: Record<string, { who: string }> = {};
  if (isRecord(v)) for (const [k, x] of Object.entries(v)) if (isRecord(x) && typeof x['who'] === 'string') out[k] = { who: x['who'] };
  return out;
}

/** The save a finished scene makes. */
export function saveFromScene(r: SceneResult, content: string): Save {
  return {
    v: SAVE_VERSION,
    content,
    player: { name: r.name, f: r.f, background: r.background },
    flags: { ...r.flags },
    events: [...r.events],
    crumbs: [...r.crumbs],
    seen: [r.knot],
    nights: {},
  };
}

/** Fold a finished night into the save. */
export function saveWithNight(s: Save, r: ShiftResult): Save {
  return { ...s, nights: { ...s.nights, [r.night]: { flags: { ...r.flags }, crumbs: [...r.crumbs], report: { ...r.report } } } };
}

export function readSave(): Save | null {
  try {
    return parseSave(localStorage.getItem(SAVE_KEY));
  } catch {
    return null;
  }
}

export function writeSave(s: Save | null): void {
  try {
    if (s) localStorage.setItem(SAVE_KEY, JSON.stringify(s));
    else localStorage.removeItem(SAVE_KEY);
  } catch {
    /* storage may be unavailable (private mode) */
  }
}

export function readTier(): 'lite' | null {
  try {
    return localStorage.getItem(TIER_KEY) === 'lite' ? 'lite' : null;
  } catch {
    return null;
  }
}

export function writeTier(t: 'lite' | null): void {
  try {
    if (t) localStorage.setItem(TIER_KEY, t);
    else localStorage.removeItem(TIER_KEY);
  } catch {
    /* storage may be unavailable */
  }
}
