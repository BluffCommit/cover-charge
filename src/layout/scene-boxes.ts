// Screen boxes for the prologue's room, in native canvas pixels. Pure data shared by the
// renderer and the input, like boxes.ts. Desktop is 640 x 360; phone is 360 x H with the
// room in the top 302 rows, the caption strip under it and the cells in the bottom block.
import { D, box, phoneBoxes, phoneLayout, type Box } from './boxes';

export interface SceneLayout {
  phone: boolean;
  W: number;
  H: number;
  /** The room: wall above `tableY`, table below it down to `floorY`. */
  tableY: number;
  floorY: number;
  /** Seat centres across the table, left to right, and the shoulder line. */
  seats: number[];
  shoulderY: number;
  /** Where things rest on the table. */
  photo: Box;
  letter: Box;
  notebook: Box;
  cup: Box;
  /** The caption: over the speaker on desktop, in the strip on phone. */
  caption: Box;
  /** The bartender's own lines. */
  self: Box;
  cells: Box[];
  /** The letter, lifted to sign. */
  paper: Box;
  /** The salutation and name row on the paper (the form sits here). */
  dear: Box;
  /** Hold here to sign. */
  sign: Box;
}

export function sceneLayout(W: number, H: number, phone: boolean): SceneLayout {
  if (!phone) {
    return {
      phone,
      W,
      H,
      tableY: 176,
      floorY: 360,
      seats: [96, 244, 392, 540],
      shoulderY: 150,
      photo: box(282, 204, 48, 34),
      letter: box(44, 190, 40, 52),
      notebook: box(424, 190, 30, 20),
      cup: box(266, 182, 10, 12),
      caption: box(0, 22, 640, 40),
      self: box(120, 226, 400, 20),
      cells: [...D.options],
      paper: box(190, 34, 260, 262),
      dear: box(206, 70, 228, 22),
      sign: box(206, 232, 228, 46),
    };
  }
  const pb = phoneBoxes(phoneLayout(H));
  return {
    phone,
    W,
    H,
    tableY: 186,
    floorY: 302,
    seats: [48, 136, 224, 312],
    shoulderY: 160,
    photo: box(150, 224, 60, 42),
    letter: box(40, 222, 44, 56),
    notebook: box(238, 198, 30, 20),
    cup: box(152, 192, 10, 12),
    caption: pb.strip,
    self: pb.strip,
    cells: pb.options,
    paper: box(22, 62, 316, 380),
    dear: box(38, 116, 284, 40),
    sign: box(38, 346, 284, 72),
  };
}

/** Seat x of a speaker: seats fill left to right in the order the content lists its speakers. */
export function seatX(l: SceneLayout, seated: readonly string[], speaker: string): number {
  const i = seated.indexOf(speaker);
  return i >= 0 && i < l.seats.length ? (l.seats[i] as number) : l.W / 2;
}
