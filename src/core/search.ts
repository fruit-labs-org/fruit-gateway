// Small ranked search (BM25) over tool names and descriptions, for search mode.
const STOP = new Set('a an the to of in on for and or with from my me i is it this that all get'.split(' '));
const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|ies|es|s|ed)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w);
export const words = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);

export function search<T extends { name: string; tool: any }>(items: T[], query: string, limit: number): T[] {
  const q = [...new Set(words(query))];
  const terms = q.filter((w) => !STOP.has(w));
  const use = terms.length ? terms : q;
  if (!use.length) return items.slice(0, limit);
  const docs = items.map((t) => {
    const args = Object.keys(t.tool.inputSchema?.properties ?? {}).join(' ');
    const w = [...words(t.name), ...words(t.name), ...words(t.name), ...words(t.tool.title ?? t.tool.annotations?.title ?? ''), ...words((t.tool.description ?? '').slice(0, 1200)), ...words(args)];
    const tf = new Map<string, number>();
    for (const x of w) tf.set(x, (tf.get(x) ?? 0) + 1);
    return { t, tf, len: w.length };
  });
  const avg = docs.reduce((n, d) => n + d.len, 0) / (docs.length || 1);
  const score = (d: (typeof docs)[0]) => use.reduce((sum, w) => {
    const f = d.tf.get(w);
    if (!f) return sum;
    const n = docs.filter((x) => x.tf.has(w)).length;
    return sum + (Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.len) / avg));
  }, 0);
  return docs.map((d) => ({ d, s: score(d) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s).slice(0, limit).map((x) => x.d.t);
}
