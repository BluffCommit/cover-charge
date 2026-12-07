// Finding codes for the content checker. Codes are stable: tools and people fix by code.
// E- codes are errors (the check fails); W- codes are warnings.

export const CODES = {
  'E-YAML': 'a YAML file does not parse',
  'E-SCHEMA': 'a table row does not match its schema',
  'E-INK': 'the ink compiler (inkjs) reports an error',
  'W-INK': 'the ink compiler (inkjs) reports a warning',
  'E-ID-DUP': 'an id is defined twice',
  'E-REF-KNOT': 'a knot reference does not resolve',
  'E-REF-ANCHOR': 'an anchor value does not resolve',
  'E-REF-THREAD': 'a thread reference does not resolve',
  'E-REF-BARK': 'a bark reference does not resolve',
  'E-REF-ECHO': 'an echo reference does not resolve',
  'E-REF-CRUMB': 'a crumb reference does not resolve',
  'W-ORPHAN-KNOT': 'no divert or table plays this knot, and the composer does not place its kind',
  'E-EXPR-SYNTAX': 'a condition does not parse',
  'E-EXPR-PATH': 'a condition reads an unknown path',
  'E-EXPR-TYPE': 'a condition compares or combines the wrong types',
  'E-EXPR-VALUE': 'a condition compares a path with a value it never takes',
  'E-EXPR-ID': 'a condition names an id that does not resolve',
  'E-FLAG-UNDECLARED': 'a flag read or set is not in the flag registry',
  'W-FLAG-UNDECLARED': 'a flag is read or set, and no flag registry was given',
  'E-KNOT-HEADER': 'a knot header is missing its kind or carries a tag that is not a header tag',
  'E-LINE': 'a line is not `speaker: text #tags`',
  'E-TAG-UNKNOWN': 'a tag is not in the tag table for its place (line, choice or header)',
  'E-HEADER-TAG-PLACE': 'a header tag (kind, once, accept_bump) outside a knot header',
  'E-TAG-VALUE': 'a tag has a missing or invalid value',
  'E-MARKUP': 'inline markup is malformed',
  'E-VAR': 'ink VAR is not allowed; use CONST',
  'E-AUTHOR-MARK': 'TODO, TK or XXX in shipped text',
  'E-CHOICE-SILENCE': 'a choice point does not have exactly one silence option',
  'E-CHOICE-STANCE': 'a choice point has two options with one stance',
  'E-CHOICE-WORDS': 'an option is longer than ten words',
  'E-CHOICE-TAG-PLACE': 'a choice tag written after ] (ink gives it to the line after the pick, not the option)',
  'E-CORRECT-COUNT': 'a choice point in a kind:correa knot does not have exactly one #correct option',
  'E-CORRECT-ASK': 'a #correct option is a #stance:ask option',
  'E-ANCHOR-COUNT': 'a line carries more than two anchors',
  'E-ANCHOR-PLANTED': 'a planted line does not carry exactly three anchors',
  'E-ANCHOR-EMBELLISHED': 'an embellished line does not carry exactly one false anchor, or a false anchor is on another line',
  'E-ANCHOR-TAGS': 'an anchor line is missing #truth or #thread',
  'E-ANCHOR-KIND': "an anchor's kind is not its value's kind",
  'E-ANCHOR-SLOT': "an anchor's kind is not a slot of its thread",
  'E-NUM-TAG': 'a ledger tag carries a number; effects go through #event',
  'E-NUM-EVENT': 'an #event id has no row in tuning.yaml events',
  'E-NUM-HOUSE': 'a #house id has no row in tuning.yaml house',
  'E-ORDER': 'an order entry is not recipe[@bottle][-garnish][+tall]',
  'E-GLOSS-MISSING': 'a Spanish line has no #gloss',
  'E-GLOSS-ANCHORS': "a gloss does not carry its line's anchors and hedges",
  'W-REG-EXPR': "an #expr id is not in the speaker's row of the expressions registry",
  'W-REG-TELL': "a #tell id is not in the speaker's row of the expressions registry",
  'W-REG-ACT': "an #act id is not in the speaker's acts in the expressions registry",
} as const;

export type Code = keyof typeof CODES;

export interface Finding {
  /** Relative to the content root, forward slashes. */
  path: string;
  line: number;
  col: number;
  code: Code;
  message: string;
}

export const isError = (c: Code): boolean => c.startsWith('E-');

export function formatFinding(f: Finding): string {
  return `${f.path}:${f.line}:${f.col}  ${f.code}  ${f.message}`;
}

export function sortFindings(fs: Finding[]): Finding[] {
  return [...fs].sort(
    (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || a.line - b.line || a.col - b.col || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );
}
