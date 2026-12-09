// Walk every path of a compiled knot: each choice taken in turn, the story's conditions
// answered all-true and then all-false. The build and content:verify use the report to
// measure the on-screen words of the longest path and to check what the runtime will meet
// (speakers, tags, choice points) without the ink source. Headless.
import { InkRunner, tagValue, type InkChoice, type InkTag } from './ink-runner.ts';
import { shownWords } from './text.ts';

export interface WalkPoint {
  /** Story path of the point's first choice. */
  path: string;
  options: Array<{ text: string; words: number; tags: InkTag[] }>;
  silences: number;
}

export interface WalkReport {
  /** On-screen words on the longest path: every line shown, every option offered. */
  words: number;
  paths: number;
  speakers: string[];
  /** Distinct `name` or `name:value` of every line tag met. */
  lineTags: InkTag[];
  conditions: string[];
  points: WalkPoint[];
  /** Lines that are not `speaker: text` and carry text. */
  unspoken: string[];
  /** True when the walk stopped at the path limit. */
  truncated: boolean;
}

export function walkKnot(story: object | string, knot: string, limit = 4000): WalkReport {
  const speakers = new Set<string>();
  const lineTags = new Map<string, InkTag>();
  const conditions = new Set<string>();
  const points = new Map<string, WalkPoint>();
  const unspoken = new Set<string>();
  let longest = 0;
  let paths = 0;
  let truncated = false;

  for (const answer of [true, false]) {
    const run = new InkRunner(story, (c) => {
      conditions.add(c);
      return answer;
    });
    run.start(knot);
    const go = (words: number): void => {
      for (;;) {
        if (paths >= limit) {
          truncated = true;
          return;
        }
        const s = run.next();
        if (s.kind === 'end') {
          paths++;
          longest = Math.max(longest, words);
          return;
        }
        if (s.kind === 'line') {
          const l = s.line;
          if (l.speaker) speakers.add(l.speaker);
          else if (l.text) unspoken.add(l.text);
          for (const t of l.tags) lineTags.set(`${t.name}:${t.value ?? ''}`, t);
          words += shownWords(l.text);
          continue;
        }
        const first = s.choices[0] as InkChoice;
        if (!points.has(first.path)) {
          points.set(first.path, {
            path: first.path,
            options: s.choices.map((c) => ({ text: c.text, words: shownWords(c.text), tags: c.tags })),
            silences: s.choices.filter((c) => tagValue(c.tags, 'stance') === 'silence').length,
          });
        }
        const offered = words + s.choices.reduce((n, c) => n + shownWords(c.text), 0);
        const state = run.save();
        for (const c of s.choices) {
          run.load(state);
          run.choose(c.index);
          go(offered);
        }
        return;
      }
    };
    go(0);
  }
  return {
    words: longest,
    paths,
    speakers: [...speakers].sort(),
    lineTags: [...lineTags.values()],
    conditions: [...conditions].sort(),
    points: [...points.values()],
    unspoken: [...unspoken],
    truncated,
  };
}
