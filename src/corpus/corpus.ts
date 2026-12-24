import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Citation, PageSection } from "../types.js";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * Northwind's pages, split into sections. A section is the unit of citation:
 * every citation Recon returns must resolve to one of these.
 */
export class Corpus {
  readonly sections: PageSection[];
  private readonly byKey = new Map<string, PageSection>();

  constructor(sections: PageSection[]) {
    this.sections = sections;
    for (const s of sections) this.byKey.set(key(s.page, s.section), s);
  }

  static async load(dir: string): Promise<Corpus> {
    const files = (await readdir(dir)).filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md").sort();
    const sections: PageSection[] = [];
    for (const file of files) {
      const raw = await readFile(path.join(dir, file), "utf8");
      sections.push(...splitPage(file.replace(/\.md$/, ""), raw));
    }
    return new Corpus(sections);
  }

  get pages(): { page: string; title: string; sections: string[] }[] {
    const map = new Map<string, { page: string; title: string; sections: string[] }>();
    for (const s of this.sections) {
      const entry = map.get(s.page) ?? { page: s.page, title: s.pageTitle, sections: [] };
      entry.sections.push(s.section);
      map.set(s.page, entry);
    }
    return [...map.values()];
  }

  /** Resolve a citation to a real section. Page may be given with or without `.md`; section matching is lenient on numbering/case. */
  resolve(c: Citation): PageSection | undefined {
    const page = c.page.replace(/\.md$/i, "").trim().toLowerCase();
    const direct = this.byKey.get(key(page, c.section));
    if (direct) return direct;
    const wanted = normalizeSection(c.section);
    return this.sections.find(
      (s) =>
        (s.page === page || slug(s.pageTitle) === slug(page)) &&
        (normalizeSection(s.section) === wanted ||
          // allow "Releases" to match "3. Releases"
          normalizeSection(s.section).replace(/^\d+[.)]?\s*/, "") === wanted.replace(/^\d+[.)]?\s*/, "")),
    );
  }
}

const key = (page: string, section: string) => `${page.toLowerCase()}::${normalizeSection(section)}`;
const normalizeSection = (s: string) => s.toLowerCase().replace(/[#*_`§]/g, "").replace(/\s+/g, " ").trim();

export function splitPage(page: string, raw: string): PageSection[] {
  const lines = raw.split(/\r?\n/);
  let pageTitle = page;
  const sections: PageSection[] = [];
  let current: { section: string; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const text = current.lines.join("\n").trim();
    if (text) sections.push({ id: `${page}#${slug(current.section)}`, page, pageTitle, section: current.section, text });
  };
  for (const line of lines) {
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1) {
      pageTitle = h1[1]!.trim();
      continue;
    }
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      flush();
      current = { section: h2[1]!.trim(), lines: [] };
      continue;
    }
    if (!current) current = { section: "Overview", lines: [] };
    current.lines.push(line);
  }
  flush();
  return sections;
}
