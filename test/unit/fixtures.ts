// The synthetic sources the build's tests share (not a test file):
//   test/fixtures/content            the night-one format
//   test/fixtures/content-check/good the season format (the checker's clean tree)
//   test/fixtures/content-build      an opening scene, its beat, and an m1/ patch
import { fnv } from '../../src/content-runtime/compile';
import { buildContent, type BuildInput, type BuildOutput } from '../../tools/content/builder';

const raw = import.meta.glob('../fixtures/**/*.{yaml,ink}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const tree = (root: string): Record<string, string> =>
  Object.fromEntries(
    Object.entries(raw)
      .filter(([k]) => k.startsWith(`../fixtures/${root}/`))
      .map(([k, v]) => [k.slice(`../fixtures/${root}/`.length), v]),
  );

/** A stand-in for SHA-256 with the same shape (64 hex digits): the tests need a hash, not that one. */
export const fakeSha = (text: string): string => Array.from({ length: 8 }, (_, i) => fnv(`${i}:${text}`)).join('');

export interface Sources {
  night: Record<string, string>;
  season: Record<string, string>;
}

/** The fixture sources, fresh each time so a test can plant an error. */
export function sources(): Sources {
  const night = { ...tree('content'), ...tree('content-build/night') };
  const extra = tree('content-build/season');
  const season: Record<string, string> = { ...tree('content-check/good'), 'ink/prologue.ink': extra['ink/prologue.ink'] as string };
  season['data/beats.yaml'] = `${season['data/beats.yaml'] as string}\n${extra['data/beats.more.yaml'] as string}`;
  return { night, season };
}

export function build(change: (s: Sources) => void = () => undefined): BuildOutput {
  const s = sources();
  change(s);
  const input: BuildInput = {
    ...s,
    flags: { path: '../flags.yaml', text: raw['../fixtures/content-check/flags.yaml'] as string },
    expressions: { path: '../expressions.yaml', text: raw['../fixtures/content-check/expressions.yaml'] as string },
    sha256: fakeSha,
  };
  return buildContent(input);
}
