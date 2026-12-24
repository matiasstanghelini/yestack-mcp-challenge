import type { PageSection } from "../types.js";

const STOP = new Set(
  "a an the and or of to in on at for from by with is are was were be been it its this that these those i me my we our you your they them he she do does did can could should would will just how what when where which who why as if northwind northwinds policy policies key keys redacted then than so not no yes about into over after before any all there here have has had get got up out also very really".split(
    " ",
  ),
);

/** Light stemmer: enough to match release/releases/releasing, merge/merged. */
export function stem(word: string): string {
  let w = word;
  for (const suf of ["ing", "ed", "es", "s"]) {
    if (w.length > suf.length + 2 && w.endsWith(suf)) {
      w = w.slice(0, -suf.length);
      break;
    }
  }
  if (w.endsWith("e") && w.length > 3) w = w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((t) => !STOP.has(t) && t.length > 1).map(stem);
}

export interface Hit {
  section: PageSection;
  score: number;
}

/** BM25 over sections. Headings are boosted by indexing them twice. */
export class BM25Index {
  private readonly docs: { section: PageSection; tf: Map<string, number>; len: number }[] = [];
  private readonly df = new Map<string, number>();
  private readonly avgLen: number;

  constructor(sections: PageSection[], private readonly k1 = 1.4, private readonly b = 0.75) {
    for (const section of sections) {
      const tokens = tokenize(`${section.pageTitle} ${section.section} ${section.section} ${section.text}`);
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ section, tf, len: tokens.length });
    }
    this.avgLen = this.docs.reduce((a, d) => a + d.len, 0) / Math.max(1, this.docs.length);
  }

  search(query: string, topK: number): Hit[] {
    const terms = [...new Set(tokenize(query))];
    const N = this.docs.length;
    const hits: Hit[] = [];
    for (const doc of this.docs) {
      let score = 0;
      for (const term of terms) {
        const f = doc.tf.get(term);
        if (!f) continue;
        const df = this.df.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        score += (idf * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * doc.len) / this.avgLen));
      }
      if (score > 0) hits.push({ section: doc.section, score: Math.round(score * 1000) / 1000 });
    }
    return hits.sort((a, b) => b.score - a.score || a.section.id.localeCompare(b.section.id)).slice(0, topK);
  }
}
