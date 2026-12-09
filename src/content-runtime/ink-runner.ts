// Runs a compiled ink story one step at a time: a spoken line, a choice point, or the end.
// Headless and deterministic. Only the inkjs runtime is imported here; the compiler stays in
// the build tools and never reaches the page.
//
// What the format asks of a runner (see ink-format.ts):
//   - markup that was protected before compiling is restored in every text and tag;
//   - a knot's header tags arrive on its first line and are split off it;
//   - the story reads game state only through test("<condition>"), bound with lookahead off
//     so a condition is evaluated when the story reaches it, never ahead of it;
//   - a line is `speaker: text`; a tag-only line delivers its tags with no text.
import { Story } from 'inkjs';
import { restoreMarkup, splitTags } from './ink-format.ts';

export interface InkTag {
  name: string;
  value: string | null;
}

export interface InkLine {
  /** Null for a tag-only line. */
  speaker: string | null;
  text: string;
  tags: InkTag[];
  /** Header tags of a knot entered on this line (kind, once, accept_bump). */
  header: InkTag[];
}

export interface InkChoice {
  index: number;
  text: string;
  tags: InkTag[];
  /** Where the choice sits in the story (knot.stitch...), for rules keyed by place. */
  path: string;
}

export type InkStep = { kind: 'line'; line: InkLine } | { kind: 'choices'; choices: InkChoice[] } | { kind: 'end' };

export function parseTag(raw: string): InkTag {
  const t = restoreMarkup(raw).trim();
  const colon = t.indexOf(':');
  return colon < 0 ? { name: t, value: null } : { name: t.slice(0, colon).trim(), value: t.slice(colon + 1).trim() };
}

export const tagValue = (tags: readonly InkTag[], name: string): string | null => tags.find((t) => t.name === name)?.value ?? null;
export const hasTag = (tags: readonly InkTag[], name: string): boolean => tags.some((t) => t.name === name);

const SPEAKER = /^([a-z][a-z0-9_]*):(?:\s+|$)/;

export class InkRunner {
  private readonly story: InstanceType<typeof Story>;

  /** `story` is the compiled story (inkjs JSON); `test` answers the story's conditions. */
  constructor(story: object | string, test: (condition: string) => boolean) {
    this.story = new Story(typeof story === 'string' ? story : JSON.stringify(story));
    this.story.BindExternalFunction('test', (condition: unknown) => test(restoreMarkup(String(condition))), false);
  }

  /** Jump to a knot (or knot.stitch). */
  start(path: string): void {
    this.story.ChoosePathString(path);
  }

  next(): InkStep {
    const s = this.story;
    while (s.canContinue) {
      const raw = s.Continue() ?? '';
      const { header, line } = splitTags(s.currentTags ?? []);
      const text = restoreMarkup(raw).trim();
      if (!text && !line.length && !header.length) continue;
      const m = SPEAKER.exec(text);
      return {
        kind: 'line',
        line: {
          speaker: m ? (m[1] as string) : null,
          text: m ? text.slice(m[0].length).trim() : text,
          tags: line.map(parseTag),
          header: header.map(parseTag),
        },
      };
    }
    const choices = s.currentChoices;
    if (choices.length) {
      return {
        kind: 'choices',
        choices: choices.map((c) => ({
          index: c.index,
          text: restoreMarkup(c.text).trim(),
          tags: (c.tags ?? []).map(parseTag),
          path: c.sourcePath,
        })),
      };
    }
    return { kind: 'end' };
  }

  choose(index: number): void {
    this.story.ChooseChoiceIndex(index);
  }

  /** How many times the story has passed a knot or stitch. */
  visits(path: string): number {
    return this.story.state.VisitCountAtPathString(path) ?? 0;
  }

  /** The story's own state, for a save. */
  save(): string {
    return this.story.state.ToJson();
  }

  load(state: string): void {
    this.story.state.LoadJson(state);
  }
}

/** Index of the silence choice of a choice point, or -1. */
export function silenceIndex(choices: readonly InkChoice[]): number {
  return choices.findIndex((c) => tagValue(c.tags, 'stance') === 'silence');
}
