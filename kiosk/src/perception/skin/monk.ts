/**
 * Monk Skin Tone (MST) scale display colours, by Dr Ellis Monk, released by
 * Google under CC BY 4.0 (https://skintone.google). These are for showing
 * swatches only. MASTER_PLAN §5.3: never match camera colours to them.
 */
export const MONK_CREDIT = 'Monk Skin Tone Scale by Dr. Ellis Monk, Google (CC BY 4.0)';

export const MONK_HEX: Record<number, string> = {
  1: '#f6ede4',
  2: '#f3e7db',
  3: '#f7ead0',
  4: '#eadaba',
  5: '#d7bd96',
  6: '#a07e56',
  7: '#825c43',
  8: '#604134',
  9: '#3a312a',
  10: '#292420',
};

/** Widen a contiguous run of swatches to `n`, staying inside 1–10. */
export function widen(options: number[], n: number): number[] {
  if (!options.length) return [];
  let lo = Math.min(...options);
  let hi = Math.max(...options);
  while (hi - lo + 1 < n) {
    if (lo > 1) lo--;
    if (hi - lo + 1 < n && hi < 10) hi++;
    if (lo === 1 && hi === 10) break;
  }
  const out: number[] = [];
  for (let i = lo; i <= hi; i++) out.push(i);
  return out;
}
