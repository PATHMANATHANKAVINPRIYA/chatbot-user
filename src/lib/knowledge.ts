import fs from "node:fs/promises";
import path from "node:path";
import { getTrainingDocuments } from "./supabase";

export type BotConfig = {
  botName: string;
  headerSubtitle: string;
  primaryColor: string;
  secondaryColor?: string;
  colorMode?: "solid" | "gradient";
  position: "left" | "right";
  welcomeMessages: string[];
  quickReplies: string[];
  teaserMessage: string;
  teaserDelaySeconds: number;
  inactivityMessage: string;
  inactivitySeconds: number;
  helpfulPrompt: string;
  fallbackMessage: string;
  afterHoursMessage: string;
  escalationMessage: string;
  escalateAfterFallbacks: number;
  businessHours?: { timezone: string; days: number[]; start: number; end: number };
  autoReplies: { keywords: string[]; reply: string }[];
  allowedDomains?: string[];
  launcherIcon?: "chat" | "bot";
  sendButtonColor?: string;
  useBrandColorForSendButton?: boolean;
  showCallIcon?: boolean;
  supportPhone?: string;
};

export type Section = {
  docTitle: string;
  heading: string;
  content: string;
  tokens: string[];
  headingTokens: Set<string>;
};

type KnowledgeBase = { config: BotConfig; sections: Section[]; avgLength: number; docFreq: Map<string, number> };

const DOCS_DIR = path.join(process.cwd(), "docs");
const VENDOR_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const cache = new Map<string, { kb: KnowledgeBase; at: number }>();
const CACHE_TTL_MS = 60_000;

const STOPWORDS = new Set(
  (
    "a an the is are was were be am i me my you your we our it of to in on at for from by with and or " +
    "but if so do does did can could would should will how what when where which who why this that " +
    "there here please tell about any some have has had get want need know"
  ).split(" ")
);

function stem(w: string) {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

const SYNONYMS: Record<string, string> = {
  course: "program",
  courses: "program",
  programme: "program",
  programmes: "program",
  programs: "program",
  program: "program",
  qualification: "program",
  qualifications: "program",
  qualifi: "program", // stemmed/partial
  diploma: "program",
  diplomas: "program",
  class: "program",
  classes: "program",
  training: "program",
  certific: "program",
  certificate: "program",
};

function normalizeToken(w: string) {
  const s = stem(w);
  return SYNONYMS[s] ?? SYNONYMS[w] ?? s;
}

export function tokenize(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(normalizeToken);
}

function parseMarkdown(md: string, fileName: string) {
  let docTitle = fileName.replace(/\.md$/, "");
  const out: { docTitle: string; heading: string; content: string }[] = [];
  let cur: { heading: string; lines: string[] } | null = null;
  const flush = () => {
    if (cur && cur.lines.join("").trim())
      out.push({ docTitle, heading: cur.heading, content: cur.lines.join("\n").trim() });
  };
  for (const line of md.split(/\r?\n/)) {
    const h1 = line.match(/^#\s+(.*)/);
    const h2 = line.match(/^#{2,3}\s+(.*)/);
    if (h1) {
      flush();
      docTitle = h1[1].trim();
      cur = { heading: docTitle, lines: [] };
    } else if (h2) {
      flush();
      cur = { heading: h2[1].trim(), lines: [] };
    } else {
      cur ??= { heading: docTitle, lines: [] };
      cur.lines.push(line);
    }
  }
  flush();
  return out;
}

const exists = (p: string) => fs.access(p).then(() => true, () => false);

export async function loadKnowledgeBase(vendorId: string, botId?: string | null): Promise<KnowledgeBase> {
  const safeVendorId = VENDOR_ID_RE.test(vendorId) ? vendorId : "default";
  const safeBotId = (botId || "").trim();
  const id = safeVendorId !== "default" && (await exists(path.join(DOCS_DIR, safeVendorId))) ? safeVendorId : "default";

  const cacheKey = `${safeVendorId}::${safeBotId || "default"}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.kb;

  const dir = path.join(DOCS_DIR, id);
  const readJson = async <T>(p: string) =>
    JSON.parse((await fs.readFile(p, "utf8")).replace(/^\uFEFF/, "")) as T;

  const base = await readJson<BotConfig>(path.join(DOCS_DIR, "default", "bot.json"));
  const vendorCfg = path.join(dir, "bot.json");
  const config: BotConfig =
    id !== "default" && (await exists(vendorCfg))
      ? { ...base, ...(await readJson<Partial<BotConfig>>(vendorCfg)) }
      : base;

  const sections: Section[] = [];

  // 1) Local markdown files (default/vendor folder fallback)
  if (await exists(dir)) {
    for (const f of (await fs.readdir(dir)).filter((f) => f.endsWith(".md"))) {
      const md = await fs.readFile(path.join(dir, f), "utf8");
      for (const s of parseMarkdown(md, f)) {
        sections.push({ ...s, tokens: tokenize(`${s.heading} ${s.content}`), headingTokens: new Set(tokenize(s.heading)) });
      }
    }
  }

  // 2) Uploaded training documents from DB (per bot; falls back to legacy vendor docs)
  const dbDocs = await getTrainingDocuments(safeVendorId, safeBotId || undefined);
  for (const doc of dbDocs) {
    const title = (doc.title || "Document").trim() || "Document";
    for (const s of parseMarkdown(doc.content || "", `${title}.md`)) {
      sections.push({
        ...s,
        docTitle: title,
        tokens: tokenize(`${s.heading} ${s.content}`),
        headingTokens: new Set(tokenize(s.heading)),
      });
    }
  }

  const docFreq = new Map<string, number>();
  for (const s of sections) for (const t of new Set(s.tokens)) docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
  const avgLength = sections.reduce((n, s) => n + s.tokens.length, 0) / Math.max(sections.length, 1);
  const kb = { config, sections, avgLength, docFreq };
  cache.set(cacheKey, { kb, at: Date.now() });
  return kb;
}

function isSimilar(a: string, b: string) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 4) return false;
  if (long.startsWith(short.slice(0, Math.max(4, short.length - 1)))) return true;
  if (short.slice(0, 2) !== long.slice(0, 2)) return false;
  let i = 0;
  while (i < short.length && i < long.length && short[i] === long[i]) i++;
  const prefixRatio = i / Math.max(short.length, long.length);
  if (prefixRatio >= 0.6) return true;
  // small edit-distance / transposition tolerance for misspellings
  if (Math.abs(short.length - long.length) > 2) return false;
  let mismatches = 0;
  let j = 0;
  let k = 0;
  while (j < short.length && k < long.length) {
    if (short[j] === long[k]) {
      j++; k++;
      continue;
    }
    mismatches++;
    if (mismatches > 2) return false;
    // transposition
    if (short[j + 1] === long[k] && short[j] === long[k + 1]) {
      j += 2; k += 2;
      continue;
    }
    // insertion/deletion/substitution
    if (short[j + 1] === long[k]) j++;
    else if (short[j] === long[k + 1]) k++;
    else { j++; k++; }
  }
  if (j < short.length || k < long.length) mismatches++;
  return mismatches <= 2;
}

function termFrequency(tokens: string[], term: string) {
  let exact = 0;
  let fuzzy = 0;
  for (const t of tokens) {
    if (t === term) exact++;
    else if (isSimilar(t, term)) fuzzy++;
  }
  return { count: exact + fuzzy * 0.7, matched: exact > 0 || fuzzy > 0, exact: exact > 0 };
}

/** BM25 ranking + bonus when the word appears in the heading */
export function search(kb: KnowledgeBase, query: string, limit = 3) {
  const q = [...new Set(tokenize(query))];
  if (!q.length) return [];
  const N = kb.sections.length,
    k1 = 1.4,
    b = 0.75;
  return kb.sections
    .map((section) => {
      let score = 0,
        matched = 0;
      for (const term of q) {
        const tf = termFrequency(section.tokens, term);
        if (!tf.matched) continue;
        matched++;
        const df = kb.docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        score += idf * ((tf.count * (k1 + 1)) / (tf.count + k1 * (1 - b + (b * section.tokens.length) / kb.avgLength)));
        const headingExact = section.headingTokens.has(term);
        const headingFuzzy = !headingExact && [...section.headingTokens].some((t) => isSimilar(t, term));
        if (headingExact) score += idf * 1.5;
        else if (headingFuzzy) score += idf * 0.8;
      }
      return { section, score, coverage: matched / q.length };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
