// Sim boundary types: intents in, events out. Headless.
import type { ChalkId, StationId } from '../content-runtime/ids';
import type { DrinkQuality, StepGrade } from './pour';

export type Channel = StationId | 'staff';
export type Phase = 'card' | 'open' | 'wave1' | 'lull1' | 'wave2' | 'last_call' | 'close';
export type Mood = 'warm' | 'neutral' | 'cold';
export type CloseTarget = 'register' | 'tip_jar' | 'tape' | 'napkin_slot';

/** Intents held back on N1: dropped by the sim. */
export const HELD_BACK = [
  'select', 'look', 'serve', 'rush', 'glass', 'ice', 'garnish', 'sink', 'coaster', 'notepad', 'pin',
  'beeper', 'backbar', 'lever_open', 'lever_pick', 'listen_retarget', 'panel', 'phone_step_out', 'dial',
] as const;
export type HeldBackIntent = (typeof HELD_BACK)[number];

export type Intent =
  | { type: 'pour_start'; slot: number; t: number }
  | { type: 'pour_end'; slot: number; t: number }
  | { type: 'listen_start'; channel: Channel | null; t: number }
  | { type: 'listen_end'; t: number }
  | { type: 'method_start'; t: number }
  | { type: 'method_end'; t: number }
  /** 0..n-1 the choices, n = silence. */
  | { type: 'option'; index: number; t: number }
  | { type: 'close_tap'; target: CloseTarget; t: number }
  | { type: 'candidate'; index: number; t: number }
  /** Any key or tap (dismisses the slip). */
  | { type: 'any_input'; t: number }
  | { type: 'pause'; t: number }
  | { type: HeldBackIntent; t: number };

export type CloseStep =
  | 'house'
  | 'vidal'
  | 'register'
  | 'ringing'
  | 'printing'
  | 'jar'
  | 'counting'
  | 'counted'
  | 'napkin'
  | 'list'
  | 'folding'
  | 'slip'
  | 'lalo'
  | 'fade'
  | 'card';

export type SimEventBody =
  | { type: 'phase'; phase: Phase }
  | { type: 'arrive'; cid: string; station: StationId }
  | { type: 'sit'; cid: string }
  | { type: 'order'; cid: string; recipe: string }
  | { type: 'leave'; cid: string; reason: 'dwell' | 'walkout' | 'close' | 'cue' }
  | { type: 'gone'; cid: string }
  | { type: 'line_start'; utt: number }
  | { type: 'word_start'; utt: number; index: number; clear: boolean }
  | { type: 'word'; utt: number; index: number; captured: boolean; viaListen: boolean }
  | { type: 'line_end'; utt: number }
  | { type: 'cue'; cue: string; state: 'start' | 'end' | 'skip' }
  | { type: 'vessel_set'; vessel: 'highball' | 'tin'; cid: string }
  | { type: 'pour_start'; slot: number }
  | { type: 'pour_end'; slot: number; grade: StepGrade; held: number; auto: boolean; spill: boolean; wrong: boolean }
  | { type: 'refused'; reason: 'listen' | 'no_glass'; slot: number | null }
  | { type: 'garnish'; cid: string }
  | { type: 'dump'; cid: string | null }
  | { type: 'method_ready' }
  | { type: 'shake_start' }
  | { type: 'shake_end'; grade: StepGrade; held: number; auto: boolean }
  | { type: 'shake_abandon' }
  | { type: 'strain' }
  | { type: 'slide'; cid: string }
  | { type: 'serve'; cid: string; quality: DrinkQuality; mood: Mood; tip: number; byLalo: boolean }
  | { type: 'walkout'; cid: string }
  | { type: 'lalo_serves'; cid: string }
  | { type: 'listen'; on: boolean; channel: Channel | null }
  | { type: 'chalk'; id: ChalkId; on: boolean }
  | { type: 'taught'; id: ChalkId }
  | { type: 'options'; on: boolean }
  | { type: 'option_pick'; index: number }
  | { type: 'close'; step: CloseStep }
  | { type: 'tape_torn' }
  | { type: 'flag'; name: string; value: string | number | boolean }
  /** A same-scene echo row plays (its bark follows; `state` is a face or a behaviour). */
  | { type: 'echo'; id: string; state: string | null }
  | { type: 'crumb'; id: string }
  /** A station has gone quiet (faces to their glasses), or speaks again. */
  | { type: 'settled'; channel: StationId; on: boolean }
  /** A hold on a settled station is answered: the nearer face lifts a glass. */
  | { type: 'quiet'; channel: StationId; cid: string | null };

export type SimEvent = SimEventBody & { t: number };
