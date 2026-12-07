// The season-format content checker (tools/content/check.ts) on synthetic fixtures:
//   test/fixtures/content-check/good  one of each construct; checks clean
//   test/fixtures/content-check/bad   one planted error per finding code, marked in place
//     with "expect: CODE …" comments that name the findings on the next line
//   test/fixtures/content-check/partial  a partial tree, with external.yaml naming what it borrows
// plus the condition grammar, the inline markup, and what the pinned inkjs does with the
// format's choice tags, wait tags and glosses.
import { Compiler, CompilerOptions, type Story } from 'inkjs/full';
import { describe, expect, it } from 'vitest';
import { checkCondition, parseCondition } from '../../src/content-runtime/expr-full';
import { evalExpr, parseExpr } from '../../src/content-runtime/expr';
import { isHeaderTag, splitTags } from '../../src/content-runtime/ink-format';
import { ALL_CODES, checkContent, type CheckInput } from '../../tools/content/checker/check';
import { formatFinding } from '../../tools/content/checker/findings';
import { compileChunk, TEST_FUNCTION_DECL } from '../../tools/content/checker/ink-compile';
import { parseMarkup, protectMarkup, restoreMarkup, shownWords } from '../../tools/content/checker/markup';

const ROOT = '../fixtures/content-check/';
const raw = import.meta.glob('../fixtures/content-check/**/*.{yaml,ink}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const tree = (name: string): Record<string, string> =>
  Object.fromEntries(
    Object.entries(raw)
      .filter(([k]) => k.startsWith(`${ROOT}${name}/`))
      .map(([k, v]) => [k.slice(`${ROOT}${name}/`.length), v]),
  );
const registries = (): Pick<CheckInput, 'flags' | 'expressions'> => ({
  flags: { path: '../flags.yaml', text: raw[`${ROOT}flags.yaml`] as string },
  expressions: { path: '../expressions.yaml', text: raw[`${ROOT}expressions.yaml`] as string },
});

/** "path:line CODE" for every expect: marker in a tree. */
function expectations(files: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [path, text] of Object.entries(files)) {
    const rows = text.split(/\r?\n/);
    const comment = path.endsWith('.ink') ? /^\s*\/\// : /^\s*#/;
    rows.forEach((row, i) => {
      const m = /(?:\/\/|#)\s*expect:\s*(.+)$/.exec(row);
      if (!m) return;
      let j = i + 1;
      while (j < rows.length && (!(rows[j] as string).trim() || comment.test(rows[j] as string))) j++;
      for (const code of (m[1] as string).trim().split(/\s+/)) out.push(`${path}:${j + 1} ${code}`);
    });
  }
  return [...new Set(out)].sort();
}

describe('content check: the good fixture', () => {
  it('has no findings with both registries', () => {
    const out = checkContent({ files: tree('good'), ...registries() });
    expect(out.findings.map(formatFinding)).toEqual([]);
    expect(out.stats.knots).toBeGreaterThan(10);
    expect(out.stats.conditions).toBeGreaterThan(10);
    expect(out.deferred.length).toBeGreaterThan(10);
  });

  it('warns on every flag when no registry is given', () => {
    const { flags: _drop, ...rest } = registries();
    const out = checkContent({ files: tree('good'), ...rest });
    expect(out.errors).toBe(0);
    expect(out.findings.length).toBeGreaterThan(0);
    expect(new Set(out.findings.map((f) => f.code))).toEqual(new Set(['W-FLAG-UNDECLARED']));
  });

  it('notes what it could not check without the expressions registry', () => {
    const { expressions: _drop, ...rest } = registries();
    const out = checkContent({ files: tree('good'), ...rest });
    expect(out.findings).toEqual([]);
    expect(out.notes.join('\n')).toMatch(/no expressions registry/);
  });
});

describe('content check: the bad fixture', () => {
  const files = tree('bad');
  const out = checkContent({ files, ...registries() });

  it('reports exactly the planted findings', () => {
    const got = [...new Set(out.findings.map((f) => `${f.path}:${f.line} ${f.code}`))].sort();
    expect(got).toEqual(expectations(files));
  });

  it('plants every finding code', () => {
    const noFlags = checkContent({ files: tree('good'), expressions: registries().expressions as { path: string; text: string } });
    const seen = new Set([...out.findings, ...noFlags.findings].map((f) => f.code));
    expect(ALL_CODES.filter((c) => !seen.has(c))).toEqual([]);
  });

  it('prints path:line:col  CODE  message, relative to the content root', () => {
    const line = out.findings.map(formatFinding).find((l) => l.includes('E-ANCHOR-KIND'));
    expect(line).toBe('ink/act1/night_a.ink:34:8  E-ANCHOR-KIND  "when_a" is a when value used as who');
    expect(out.errors).toBeGreaterThan(0);
  });
});

describe('content check: orphans', () => {
  it('composer-placed kinds need no divert; fragments are found under ink/threads/', () => {
    const knot = (kind: string) => `=== k_${kind} ===\n# kind:${kind}\nnpc_a: [A line.]\n-> END\n`;
    const out = checkContent({
      files: {
        'ink/act1/a.ink': ['fragment', 'exchange', 'talk', 'vidal_note', 'beat', 'correa'].map(knot).join('\n'),
        'ink/threads/thread_x.ink': '=== frag_x ===\n# kind:fragment\nnpc_a: [A line.]\n-> END\n',
      },
    });
    const orphans = out.findings.filter((f) => f.code === 'W-ORPHAN-KNOT').map((f) => /\b(k_\w+|frag_x)\b/.exec(f.message)?.[1]);
    expect(orphans.sort()).toEqual(['k_beat', 'k_correa', 'k_fragment']);
  });
});

describe('content check: a partial tree and what it borrows', () => {
  const files = tree('partial');
  const external = { path: '../external.yaml', text: raw[`${ROOT}external.yaml`] as string };

  it('reports the borrowed ids and the entered knot without the external file', () => {
    const out = checkContent({ files, ...registries() });
    expect([...new Set(out.findings.map((f) => f.code))].sort()).toEqual(['E-EXPR-ID', 'E-FLAG-UNDECLARED', 'E-REF-KNOT', 'W-ORPHAN-KNOT']);
  });

  it('resolves them with it, and lists them in the notes', () => {
    const out = checkContent({ files, ...registries(), external });
    expect(out.findings.map(formatFinding)).toEqual([]);
    const notes = out.notes.join('\n');
    expect(notes).toMatch(/borrowed from outside this tree \(\.\.\/external\.yaml\): .*knots knot_far \(2 uses\)/);
    expect(notes).toMatch(/threads thread_far \(1 use\)/);
    expect(notes).toMatch(/flags flag_far \(2 uses\)/);
    expect(notes).toMatch(/entered from outside \(\.\.\/external\.yaml\): monday_b/);
    expect(notes).toMatch(/never needed from outside: barks bark_unused/);
  });

  it('checks the external file itself', () => {
    const bad = { path: 'external.yaml', text: 'resolves:\n  rooms: [room_a]\nentered:\n  - knot_nowhere\n' };
    const out = checkContent({ files, ...registries(), external: bad });
    expect(out.findings.map((f) => `${f.path}:${f.line} ${f.code}`)).toContain('external.yaml:2 E-SCHEMA');
    const entered = checkContent({ files, ...registries(), external: { path: 'external.yaml', text: 'entered:\n  - knot_nowhere\n' } });
    expect(entered.findings.map((f) => `${f.path}:${f.line} ${f.code}`)).toContain('external.yaml:2 E-REF-KNOT');
  });
});

describe('header tags at run time', () => {
  it('splits a delivered tag list into the knot header and the line', () => {
    expect(splitTags(['wait:serve', 'kind:fragment', 'once', 'accept_bump', 'truth:true', 'kindness:x'])).toEqual({
      header: ['kind:fragment', 'once', 'accept_bump'],
      line: ['wait:serve', 'truth:true', 'kindness:x'],
    });
  });
});

// What the pinned inkjs does with the format as written. These record behaviour; a change
// here after an inkjs upgrade means the format notes need another look.
describe('inkjs and the format (choice tags, wait tags, glosses)', () => {
  const chunk = tree('good');
  const files = Object.fromEntries(Object.entries(chunk).filter(([k]) => k.startsWith('ink/act1/')));
  const compiled = compileChunk(files);
  const run = (start: string, pick?: (choices: Story['currentChoices']) => number) => {
    const story = compileChunk(files).story as Story;
    story.BindExternalFunction('test', () => true);
    story.ChoosePathString(start);
    const out: Array<{ text: string; tags: string[] }> = [];
    const drain = () => {
      while (story.canContinue) {
        const text = story.Continue() ?? '';
        out.push({ text: restoreMarkup(text), tags: (story.currentTags ?? []).map(restoreMarkup) });
      }
    };
    drain();
    const choices = story.currentChoices;
    if (pick && choices.length) {
      story.ChooseChoiceIndex(pick(choices));
      drain();
    }
    return { out, choices };
  };

  it('the fixture chunk compiles once its markup is protected', () => {
    expect(compiled.findings).toEqual([]);
    expect(compiled.story).not.toBeNull();
  });

  it('(a) tags inside the brackets reach Choice.tags before the pick, and stay out of the option text', () => {
    const { choices } = run('exchange_a');
    expect(choices.map((c) => c.text)).toEqual(['Option flat.', 'Option laugh.', 'Option ask.', '...']);
    expect(choices.map((c) => c.tags ?? [])).toEqual([
      ['stance:flat'],
      ['stance:laugh', 'hint:a hint'],
      ['stance:ask', 'lever:lever_a'],
      ['stance:silence', 'act:act_you'],
    ]);
    // Nothing is left for the line after the pick: the reply comes straight after.
    const { out } = run('exchange_a', () => 0);
    expect(out.some((l) => l.tags.some((t) => t.startsWith('stance:')))).toBe(false);
    expect(out.map((l) => l.text)).not.toContain('\n');
    expect(out.at(-1)?.text).toBe('generic_a: [Flat reply.]\n');
  });

  it('(a) for contrast: a tag after "]" misses Choice.tags and lands on an empty line after the pick', () => {
    const src = '-> k\n=== k ===\nnpc_a: [Q.]\n* [Option.] #stance:flat\n    npc_a: [R.]\n- -> END\n';
    const story = new Compiler(src).Compile();
    story.Continue();
    expect(story.currentChoices[0]?.tags ?? []).toEqual([]);
    story.ChooseChoiceIndex(0);
    expect(story.Continue()).toBe('\n');
    expect(story.currentTags).toEqual(['stance:flat']);
  });

  it('(b) a tag-only #wait line before a divert shares one tag list with the target knot header', () => {
    const { out } = run('beat_a');
    const first = out.find((l) => l.text.startsWith('npc_b: [Line about]'));
    expect(first?.tags.slice(0, 3)).toEqual(['wait:serve', 'kind:fragment', 'once']);
  });

  it('(b) the runtime split keeps #wait as a line tag and strips the target header tags', () => {
    const { out } = run('beat_a');
    const tags = out.find((l) => l.text.startsWith('npc_b: [Line about]'))?.tags ?? [];
    const { header, line } = splitTags(tags);
    expect(header).toEqual(['kind:fragment', 'once']);
    expect(line[0]).toBe('wait:serve');
    expect(line).toContain('truth:true');
    expect(line.some(isHeaderTag)).toBe(false);
  });

  it('(c) the gloss markup on a Spanish anchor line comes through, and carries the line anchors', () => {
    const { out } = run('frag_a');
    const es = out.find((l) => l.tags.includes('lang:es') && l.text.includes('[[who:El b|who_b]]'));
    expect(es).toBeDefined();
    const gloss = (es?.tags.find((t) => t.startsWith('gloss:')) ?? '').slice('gloss:'.length);
    expect(gloss).toBe('[[neg:Not]] [[who:Person B|who_b]]. [A line.]');
    const sig = (s: string) => {
      const m = parseMarkup(s);
      return [...m.anchors.map((a) => `${a.kind}:${a.id}`), ...m.hedges.map(() => 'neg')].sort();
    };
    expect(sig(gloss)).toEqual(sig(es?.text ?? ''));
  });

  it('(c) as written, without protection, inkjs rejects the anchor markup', () => {
    const errors: string[] = [];
    const handler = { ResolveInkFilename: (n: string) => n, LoadInkFileContents: (n: string) => files[n] ?? '' };
    const root = `${TEST_FUNCTION_DECL}\n${Object.keys(files)
      .map((p) => `INCLUDE ${p}`)
      .join('\n')}\n`;
    try {
      new Compiler(root, new CompilerOptions(null, [], false, (m: string) => errors.push(m), handler)).Compile();
    } catch {
      // Compile throws after reporting.
    }
    expect(errors.join('\n')).toMatch(/Expected end of line but saw '\|who_b\]\]/);
  });

  it('as written, inkjs reads {m:…|f:…} and {name} as variables', () => {
    for (const [line, name] of [
      ['npc_a: [Hi, {m:sir|f:madam}.]', 'm'],
      ['npc_a: [Hi, {name}.]', 'name'],
    ] as const) {
      const errors: string[] = [];
      try {
        new Compiler(`-> k\n=== k ===\n${line}\n-> END\n`, new CompilerOptions(null, [], false, (m: string) => errors.push(m), null)).Compile();
      } catch {
        // Compile throws after reporting.
      }
      expect(errors.join('\n')).toContain(`Unresolved variable: ${name}`);
    }
  });
});

describe('conditions: the full grammar', () => {
  const ok = (src: string) => {
    const p = parseCondition(src);
    expect(p.issues).toEqual([]);
    return checkCondition(p.ast!);
  };

  it('parses every term and operator to a positioned tree', () => {
    const p = parseCondition("not (flag.a_b or week < 3) and date >= 1984-11-01 and name != 'x' and route == \"lot\"");
    expect(p.issues).toEqual([]);
    expect(p.ast?.k).toBe('and');
    const c = checkCondition(p.ast!);
    expect(c.issues).toEqual([]);
    expect(c.refs).toEqual([{ kind: 'flag', id: 'a_b', at: { start: 10, end: 13 } }]);
  });

  it('knows the path set', () => {
    for (const src of [
      'rapport.npc_a >= 3',
      'skill.eyes > 1',
      'mastery.recipe_a == 2',
      'heat <= 50',
      'pressure < 100 and standing > 0 and tier == 1',
      'stake.honest == 0 and stake.house > 0',
      "day == 'thu' and phase == 'close' and background == 'x'",
      'seen.knot_a and seen.knot_a.stitch_b',
      'decision.3 == 1',
      'booking.b_a',
      'thread.t_a.hits >= 2',
      'thread.t_a.landed >= 1',
      'file.total >= 55 and file.f_a >= 10',
      "report.t_a.stamp == 'sure' and report.t_a.true_slots >= 2 and report.t_a.to == 'x' and report.t_a.hit and report.t_a.week == 3",
      'report.t_a.acted != 0 and report.t_a.acted <= 1984-11-12',
      "report.t_a.who == 'none' or report.t_a.who == 'x'",
      "served.npc_a == 'perfect' or served.npc_a == 'none'",
      'book.count >= 1 and nye.heat_1240 < 60 and mastery_share.thu > 0',
      'ask.a_a.met and normandy and assist.x_a and player.f',
      "shift.t > 10 and shift.front != 'none' and shift.unstarted >= 1 and shift.busy and cue.c_a",
      "night.slip == 'see_me'",
      'true',
    ]) {
      expect(ok(src).issues, src).toEqual([]);
    }
  });

  it('reports syntax at the offending offset', () => {
    expect(parseCondition('week >= ').issues[0]).toMatchObject({ kind: 'syntax', at: { start: 8 } });
    expect(parseCondition('week = 3').issues[0]).toMatchObject({ kind: 'syntax', message: expect.stringMatching(/==/), at: { start: 5 } });
    expect(parseCondition("name == 'x").issues[0]).toMatchObject({ kind: 'syntax', message: 'unterminated string' });
    expect(parseCondition('date > 1984-02-30').issues[0]).toMatchObject({ kind: 'syntax', at: { start: 7 } });
    expect(parseCondition('(week > 1').issues[0]?.message).toMatch(/\)/);
    expect(parseCondition('week > 1 week').issues[0]?.message).toMatch(/after a complete/);
  });

  it('reports unknown paths, type mismatches and impossible values with spans', () => {
    const issues = (src: string) => checkCondition(parseCondition(src).ast!).issues;
    expect(issues('flag.x and wek > 1')[0]).toMatchObject({ kind: 'path', at: { start: 11, end: 14 } });
    expect(issues('heat')[0]).toMatchObject({ kind: 'type' });
    expect(issues('date > 3')[0]).toMatchObject({ kind: 'type' });
    expect(issues("name > 'a'")[0]).toMatchObject({ kind: 'type' });
    expect(issues('not week')[0]).toMatchObject({ kind: 'type' });
    expect(issues("route == 'sea'")[0]).toMatchObject({ kind: 'value', at: { start: 9, end: 14 } });
    expect(issues('skill.feet > 1')[0]).toMatchObject({ kind: 'path' });
  });

  it("leaves night one's evaluator as it was", () => {
    const r = (p: string) => ({ 'flag.a': true, 'shift.front': 's2' })[p] ?? false;
    expect(evalExpr(parseExpr('flag.a and shift.front != "s3"'), r)).toBe(true);
    expect(() => parseExpr('week > 1')).toThrow();
  });
});

describe('inline markup', () => {
  it('reads anchors, hedges, false anchors, gender and placeholders', () => {
    const m = parseMarkup('[[who:Person A|who_a]] [[neg:not]] [[!when:Day B|when_b]] {m:sir|f:madam} {name} [beat] [[what:Thing]]');
    expect(m.issues).toEqual([]);
    expect(m.anchors.map((a) => [a.kind, a.id, a.isFalse])).toEqual([
      ['who', 'who_a', false],
      ['when', 'when_b', true],
      ['what', null, false],
    ]);
    expect(m.hedges.map((h) => h.display)).toEqual(['not']);
    expect(m.beats).toBe(1);
    expect(m.shownM).toContain('sir');
    expect(m.shownF).toContain('madam');
  });

  it('reports malformed markup at its offset', () => {
    expect(parseMarkup('a [[place:x|y]]').issues[0]).toMatchObject({ offset: 2 });
    expect(parseMarkup('a [[who:x|Bad Id]]').issues[0]?.message).toMatch(/lower_snake/);
    expect(parseMarkup('{m:only}').issues[0]?.message).toMatch(/both forms/);
    expect(parseMarkup('{nickname}').issues[0]?.message).toMatch(/placeholder/);
    expect(parseMarkup('[[neg:x|y]]').issues[0]?.message).toMatch(/no id/);
    expect(parseMarkup('[[who:x').issues[0]?.message).toMatch(/unclosed/);
  });

  it('counts option words as shown, the longer gendered form', () => {
    expect(shownWords(parseMarkup('{m:Hey|f:Hey there} you.'))).toBe(3);
    expect(shownWords(parseMarkup('...'))).toBe(0);
  });

  it('protects markup for ink without moving a column, and restores it', () => {
    const line = 'npc_a: [[who:A|who_a]] {m:x|f:y} {name}. #gloss:[[who:A|who_a]]';
    const p = protectMarkup(line);
    expect(p.text.length).toBe(line.length);
    expect(p.count).toBe(4);
    expect(p.text).not.toMatch(/[|{}]/);
    expect(restoreMarkup(p.text)).toBe(line);
  });
});
