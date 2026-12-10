// Screen boxes for night one, in native canvas pixels.
// Pure data shared by render and input. Desktop is the 640 x 360 canvas; phone
// is 360 x H, with the bottom block stretching with H.
import { PHONE_STOPS, PHONE_W } from './fit';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });
export const inBox = (b: Box, x: number, y: number): boolean => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

export type StationKey = 's1' | 's2' | 's3';
export const STATION_KEYS: readonly StationKey[] = ['s1', 's2', 's3'];
/** Station centres in desktop x. */
export const STATION_C: Record<StationKey, number> = { s1: 80, s2: 220, s3: 360 };
export const COUNTER_Y = 283;
/** Lalo's end slot centre (desktop 420, 100, 160, 200). */
export const END_SLOT = box(420, 100, 160, 200);

// ------------------------------------------------------------------ desktop

export const D = {
  band: (s: StationKey) => box(STATION_C[s] - 70, 2, 140, 40),
  endBand: box(440, 26, 108, 34),
  bust: (s: StationKey) => box(STATION_C[s] - 80, 50, 160, 200),
  listen: (s: StationKey) => box(STATION_C[s] - 50, 60, 100, 188),
  chit: (s: StationKey) => box(STATION_C[s] - 24, 252, 48, 12),
  build: box(268, 214, 72, 76),
  coupe: box(236, 246, 30, 40),
  meter: box(342, 214, 8, 76),
  options: [box(100, 252, 164, 18), box(100, 272, 164, 18), box(344, 252, 164, 18), box(344, 272, 164, 18)],
  jar: box(540, 250, 40, 40),
  register: box(584, 248, 56, 44),
  rail: box(86, 298, 400, 62),
  slot: (i: number) => box(86 + 50 * (i - 1), 298, 50, 62),
  rack: box(44, 294, 40, 66),
  tray: box(530, 292, 108, 24),
  /** The stretch of rail lip the rag wipes while Listen is held. */
  rag: box(96, 296, 156, 10),
  tape: box(584, 120, 56, 128),
  clicker: box(528, 200, 52, 48),
  napkin: box(180, 150, 260, 190),
  napkinTitle: box(196, 160, 228, 16),
  napkinSlot: box(196, 182, 228, 20),
  napkinHeard: box(196, 220, 228, 60),
  candidate: (k: number) => box(196, 206 + 18 * k, 228, 16),
  slip: box(250, 96, 140, 70),
  chalk: {
    bottle: (n: number) => box(86 + 50 * (n - 1) + 4, 288, 42, 10),
    neighbour: box(330, 264, 60, 10),
    hands_busy: box(236, 340, 100, 12),
    shaker: box(268, 204, 72, 10),
    register: box(584, 294, 56, 10),
    jar: box(540, 292, 40, 10),
    napkin_slot: box(196, 204, 48, 10),
  },
} as const;

// -------------------------------------------------------------------- phone

export interface PhoneLayout {
  H: number;
  stripTop: number;
  stripH: number;
  railTop: number;
  railH: number;
  trayTop: number;
  trayH: number;
  bottomTop: number;
  bottomH: number;
}

/** The bottom block at height H (laid out at 640 and 720, linear between and beyond). */
export function phoneLayout(H: number): PhoneLayout {
  const e = Math.max(0, H - 640);
  const railTop = Math.round(436 + 0.1 * e);
  const railH = Math.round(68 + 0.2 * e);
  const trayTop = railTop + railH;
  const trayH = Math.round(60 + 0.45 * e);
  const bottomTop = trayTop + trayH;
  return { H, stripTop: 302, stripH: 90, railTop, railH, trayTop, trayH, bottomTop, bottomH: 44 };
}

/** Phone y of a desktop y in the world window. */
export const PHONE_DY = 12;

export function phoneBoxes(L: PhoneLayout) {
  const optTop = L.H < 680 ? L.trayTop + 4 : L.trayTop + 2;
  return {
    status: box(0, 0, PHONE_W, 56),
    pause: box(312, 6, 44, 44),
    strip: box(0, L.stripTop, PHONE_W, L.stripH),
    coasters: box(0, 392, PHONE_W, L.railTop - 392),
    rail: box(0, L.railTop, PHONE_W, L.railH),
    slot: (i: number) => box(45 * (i - 1), L.railTop, 45, L.railH),
    tray: box(0, L.trayTop, PHONE_W, L.trayH),
    /** The stretch of rail lip the rag wipes while Listen is held. */
    rag: box(70, L.railTop - 5, 220, 12),
    glass: box(0, L.trayTop, 45, L.trayH),
    meter: box(46, L.trayTop + 2, 8, L.trayH - 4),
    coupe: box(60, L.trayTop, 45, L.trayH),
    sink: box(250, L.trayTop + 6, 100, L.trayH - 12),
    bottom: box(0, L.bottomTop, PHONE_W, L.bottomH),
    jar: box(60, L.bottomTop, 96, 44),
    register: box(164, L.bottomTop, 96, 44),
    options: [box(0, optTop, 178, 44), box(182, optTop, 178, 44), box(0, optTop + 48, 178, 44), box(182, optTop + 48, 178, 44)],
    tape: box(16, 400, 200, 156),
    clicker: box(232, 430, 112, 96),
    napkin: box(20, 310, 320, 280),
    napkinTitle: box(36, 322, 288, 24),
    napkinSlot: box(36, 350, 288, 44),
    napkinHeard: box(36, 416, 288, 96),
    candidate: (k: number) => box(36, 400 + 46 * k, 288, 44),
    slip: box(90, 150, 180, 90),
    chalk: {
      bottle: (n: number) => box(45 * (n - 1) + 2, L.railTop - 16, 41, 14),
      neighbour: box(290, 268, 60, 14),
      hands_busy: box(130, L.railTop + 26, 100, 14),
      // Over the tin's rim, on the dark of the tray, at the bottle chalk's size: at the tin's foot it was cream on steel.
      shaker: box(2, L.trayTop + 1, 41, 14),
      register: box(164, L.bottomTop + 46, 96, 14),
      jar: box(60, L.bottomTop + 46, 96, 14),
      napkin_slot: box(36, 396, 60, 14),
    },
  };
}
export type PhoneBoxes = ReturnType<typeof phoneBoxes>;

/** Listen hold boxes at a camera stop: each bust box clipped to the window, overlaps to the nearer face. */
export function phoneListenBoxes(cameraLeft: number): Array<{ station: StationKey; box: Box }> {
  const out: Array<{ station: StationKey; box: Box }> = [];
  const centres = STATION_KEYS.map((s) => ({ s, c: STATION_C[s] - cameraLeft }));
  for (let i = 0; i < centres.length; i++) {
    const { s, c } = centres[i] as { s: StationKey; c: number };
    let x0 = Math.max(0, c - 80);
    let x1 = Math.min(PHONE_W, c + 80);
    const prev = centres[i - 1];
    const next = centres[i + 1];
    if (prev) x0 = Math.max(x0, Math.round((prev.c + c) / 2));
    if (next) x1 = Math.min(x1, Math.round((next.c + c) / 2));
    if (x1 - x0 >= 8) out.push({ station: s, box: box(x0, 62, x1 - x0, 200) });
  }
  return out;
}

export const STOP_FOR: Record<StationKey, number> = { s1: PHONE_STOPS.S1, s2: PHONE_STOPS.S2, s3: PHONE_STOPS.S3 };
