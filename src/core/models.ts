/**
 * Picks the best model from whatever a site's menu shows. Model names change all the time, so none are listed here:
 * sites describe their models ("For complex work", "Fastest"), and names carry a size ("Pro", "Flash") and a version.
 */
export interface Offered {
  name: string;
  /** The rest of its menu entry. */
  about?: string;
}

const STRONGEST = /\b(tough(est)?|hardest|flagship|ultra|heavy|max|most (capable|powerful|intelligent|advanced))\b/i;
const STRONG = /\b(complex|deep(er)?|pro|professional|expert|advanced|reason(ing)?|think(ing)?|large)\b/i;
const LIGHT = /\b(everyday|efficient|simpler?|balanced|medium|small)\b/i;
const FAST = /\b(fast(er|est)?|quick(er|est)?|instant|flash|lite|light|mini|nano|tiny|turbo)\b/i;
const OLD = /\b(legacy|previous|older|deprecated|retir(ed|ing|es))\b/i;

function strength(text: string): number {
  const up = STRONGEST.test(text) ? 3 : STRONG.test(text) ? 2 : 0;
  const down = FAST.test(text) ? 2 : LIGHT.test(text) ? 1 : 0;
  // ChatGPT lists a bare version beside "Auto" that free accounts cannot really use.
  const bare = /^[\d.\s]+$/.test(text) ? 0.5 : 0;
  return up - down - bare - (OLD.test(text) ? 5 : 0);
}

/** "GLM-5.10" is [5, 10]. Longer numbers are dates. */
const versionOf = (name: string) => (name.match(/(?<!\d)\d{1,2}(\.\d{1,2})*(?!\d)/)?.[0] ?? '').split('.').filter(Boolean).map(Number);

function newer(a: string, b: string): number {
  const [x, y] = [versionOf(a), versionOf(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (y[i] ?? 0) - (x[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

/** For menu entries that nothing else marks as a model. */
export const soundsLikeModel = (text: string) =>
  versionOf(text).length > 0 || /\bauto\b/i.test(text) || [STRONGEST, STRONG, LIGHT, FAST].some((words) => words.test(text));

/** Best first: by strength, then models the site itself describes, then the higher version, then the site's own order. */
export function rankModels(offered: Offered[], opts: { override?: string; lastGood?: string; failed?: string[] } = {}): string[] {
  const of = ({ name, about = '' }: Offered) => ({ name, strength: strength(`${name} ${about}`), described: strength(about) !== 0 });
  const sorted = offered
    .map(of)
    .sort((a, b) => b.strength - a.strength || Number(b.described) - Number(a.described) || newer(a.name, b.name))
    .map((m) => m.name);
  const wanted = (opts.override ?? opts.lastGood)?.toLowerCase();
  // An exact name first: "GPT-5" must not pick "GPT-5 Pro".
  const match = wanted ? (sorted.find((n) => n.toLowerCase() === wanted) ?? sorted.find((n) => n.toLowerCase().includes(wanted))) : undefined;
  const ordered = match ? [match, ...sorted.filter((n) => n !== match)] : sorted;
  const failed = new Set(opts.failed ?? []);
  return ordered.filter((n) => !failed.has(n));
}
