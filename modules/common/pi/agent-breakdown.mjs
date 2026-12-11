#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { DatabaseSync } from "node:sqlite";
import zlib from "node:zlib";

const HOME = os.homedir();
const TRACES_ROOT = path.join(HOME, "traces");
const CACHE_DIR = path.join(process.env.XDG_CACHE_HOME || path.join(HOME, ".cache"), "agent-breakdown");
const CODEX_CACHE_FILE = path.join(CACHE_DIR, "codex-usage-v1.json");

const HARNESS_ORDER = ["pi", "codex", "antigravity", "claude", "omp", "opencode"];
const FILTER_MODES = ["all", ...HARNESS_ORDER];
const GROUP_MODES = ["harness", "model"];
const RANGE_DAYS = [7, 30, 90, 365];
const MAX_RANGE_DAYS = 365;
const MODES = ["tokens", "sessions", "messages", "cost"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const IMAGE_ID = 0x414742; // "AGB"

const CARD_BG = { r: 20, g: 23, b: 29 };
const CARD_BORDER = { r: 42, g: 48, b: 60 };
const EMPTY_CELL = { r: 30, g: 36, b: 46 };
const LABEL_RGB = { r: 139, g: 148, b: 158 };
const OTHER_RGB = { r: 145, g: 152, b: 161 };

const HARNESS_COLORS = new Map([
  ["pi", { r: 64, g: 196, b: 99 }],
  ["codex", { r: 47, g: 129, b: 247 }],
  ["antigravity", { r: 163, g: 113, b: 247 }],
  ["claude", { r: 255, g: 159, b: 10 }],
  ["omp", { r: 244, g: 67, b: 54 }],
  ["opencode", { r: 56, g: 189, b: 248 }],
]);

const PALETTE = [
  { r: 64, g: 196, b: 99 },
  { r: 47, g: 129, b: 247 },
  { r: 163, g: 113, b: 247 },
  { r: 255, g: 159, b: 10 },
  { r: 244, g: 67, b: 54 },
  { r: 56, g: 189, b: 248 },
];

// Built-in fallback API pricing ($ per 1M tokens), overlaid at startup with @earendil-works/pi-ai catalog JSONs.
const FALLBACK_PRICING = {
  "gpt-6.2-astra": {
    input: 8,
    output: 40,
    cacheRead: 0.4,
    cacheWrite: 10,
    tiers: [{ inputTokensAbove: 272000, input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 }],
  },
  "gpt-6.2-sol": {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
    tiers: [{ inputTokensAbove: 272000, input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5 }],
  },
  "gpt-6.1-sol": {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
    tiers: [{ inputTokensAbove: 272000, input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5 }],
  },
  "gpt-6.1-terra": {
    input: 1,
    output: 5,
    cacheRead: 0.05,
    cacheWrite: 1.25,
    tiers: [{ inputTokensAbove: 272000, input: 2, output: 7.5, cacheRead: 0.1, cacheWrite: 2.5 }],
  },
  "gpt-6-astra": {
    input: 10,
    output: 50,
    cacheRead: 1,
    cacheWrite: 12.5,
    tiers: [{ inputTokensAbove: 272000, input: 20, output: 75, cacheRead: 2, cacheWrite: 25 }],
  },
  "gpt-6-sol": {
    input: 2,
    output: 10,
    cacheRead: 0.2,
    cacheWrite: 2.5,
    tiers: [{ inputTokensAbove: 272000, input: 4, output: 15, cacheRead: 0.4, cacheWrite: 5 }],
  },
  "gpt-6-luna": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "gpt-5.6-sol": {
    input: 4,
    output: 20,
    cacheRead: 0.4,
    cacheWrite: 5,
    tiers: [{ inputTokensAbove: 272000, input: 8, output: 30, cacheRead: 0.8, cacheWrite: 10 }],
  },
  "gpt-5.6-terra": {
    input: 2,
    output: 12,
    cacheRead: 0.2,
    cacheWrite: 2.5,
    tiers: [{ inputTokensAbove: 272000, input: 4, output: 18, cacheRead: 0.4, cacheWrite: 5 }],
  },
  "gpt-5.6-luna": { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 },
  "gpt-5.6-cyber": { input: 12.5, output: 75, cacheRead: 1.25, cacheWrite: 15.625 },
  "gpt-5.5": {
    input: 5,
    output: 30,
    cacheRead: 0.5,
    cacheWrite: 0,
    tiers: [{ inputTokensAbove: 272000, input: 10, output: 45, cacheRead: 1, cacheWrite: 0 }],
  },
  "gpt-5.4": {
    input: 2.5,
    output: 15,
    cacheRead: 0.25,
    cacheWrite: 0,
    tiers: [{ inputTokensAbove: 272000, input: 5, output: 22.5, cacheRead: 0.5, cacheWrite: 0 }],
  },
  "gpt-5.4-mini": { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite: 0 },
  "gpt-5.3-codex": { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 0 },
  "codex-auto-review": { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 0 },
  "gpt-5.2": { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 0 },
  "gpt-5.1": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
  "gpt-5": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
  "gpt-5-mini": { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0 },
  o3: { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-sonnet-4-5": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    tiers: [{ inputTokensAbove: 100000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }],
  },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  "gemini-4-argon": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 },
  "gemini-4-carbon": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 },
  "gemini-4-neon": { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 0 },
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 0 },
  "gemini-pro-orchestrator": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 },
  "gemini-pro-orchestrator-argon": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 },
  "gemini-pro-orchestrator-neon": { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 0 },
  "gemini-3.5-flash": { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0 },
  "gemini-3.1-pro-preview": { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 0 },
  "gemini-2.5-pro": { input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite: 0 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 },
};

const GLYPHS = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
};

function isRecord(x) {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function loadPricingCatalog() {
  const map = new Map(Object.entries(FALLBACK_PRICING));
  const dataDirs = [
    path.join(
      process.env.XDG_DATA_HOME || path.join(HOME, ".local", "share"),
      "bun",
      "install",
      "global",
      "node_modules",
      "@earendil-works",
      "pi-ai",
      "dist",
      "providers",
      "data",
    ),
  ];

  for (const dir of dataDirs) {
    if (!existsSync(dir)) continue;
    let files;
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
      } catch {
        continue;
      }
      if (!isRecord(parsed)) continue;
      for (const group of Object.values(parsed)) {
        if (!isRecord(group)) continue;
        for (const entry of Object.values(group)) {
          if (!isRecord(entry) || typeof entry.id !== "string" || !isRecord(entry.cost)) continue;
          const c = entry.cost;
          const inp = typeof c.input === "number" ? c.input : 0;
          const out = typeof c.output === "number" ? c.output : 0;
          // Skip $0 subscription-wrapper entries (like google-ai-ultra) so underlying API prices win.
          if (inp <= 0 && out <= 0) continue;
          const rate = {
            input: inp,
            output: out,
            cacheRead: typeof c.cacheRead === "number" ? c.cacheRead : 0,
            cacheWrite: typeof c.cacheWrite === "number" ? c.cacheWrite : 0,
            tiers: Array.isArray(c.tiers) ? c.tiers : undefined,
          };
          const id = entry.id.toLowerCase();
          if (!map.has(id)) map.set(id, rate);
          const slashIdx = id.lastIndexOf("/");
          if (slashIdx !== -1) {
            const bare = id.slice(slashIdx + 1);
            if (!map.has(bare)) map.set(bare, rate);
          }
        }
      }
    }
  }

  return map;
}

const PRICING_CATALOG = loadPricingCatalog();
const PRICING_CACHE = new Map();

function lookupModelPricing(modelKey) {
  if (!modelKey) return null;
  if (PRICING_CACHE.has(modelKey)) return PRICING_CACHE.get(modelKey);

  const lower = modelKey.toLowerCase().replace(/^~/, "");
  const segments = lower.split("/");
  const candidates = [lower];
  if (segments.length >= 2) candidates.push(segments.slice(1).join("/"));
  if (segments.length >= 1) candidates.push(segments[segments.length - 1]);

  let found = null;
  for (const raw of candidates) {
    if (PRICING_CATALOG.has(raw)) {
      found = PRICING_CATALOG.get(raw);
      break;
    }
    const stripped = raw
      .replace(/-(?:tiered-)?(?:minimal|low|medium|high|xhigh|max)$/, "")
      .replace(/-\d{8}$/, "")
      .replace(/-latest$/, "");
    if (PRICING_CATALOG.has(stripped)) {
      found = PRICING_CATALOG.get(stripped);
      break;
    }
  }

  PRICING_CACHE.set(modelKey, found);
  return found;
}

function estimateApiCost(modelKey, uncachedInput, cacheRead, cacheWrite, output, allowTiers = true) {
  const rate = lookupModelPricing(modelKey);
  if (!rate) return 0;
  let active = rate;
  if (allowTiers && Array.isArray(rate.tiers)) {
    const promptTotal = uncachedInput + cacheRead + cacheWrite;
    for (const tier of rate.tiers) {
      if (isRecord(tier) && typeof tier.inputTokensAbove === "number" && promptTotal > tier.inputTokensAbove) {
        active = tier;
      }
    }
  }
  const inRate = typeof active.input === "number" ? active.input : rate.input;
  const outRate = typeof active.output === "number" ? active.output : rate.output;
  const crRate = typeof active.cacheRead === "number" ? active.cacheRead : rate.cacheRead;
  const cwRate = typeof active.cacheWrite === "number" ? active.cacheWrite : rate.cacheWrite;
  return (uncachedInput * inRate + cacheRead * crRate + cacheWrite * cwRate + output * outRate) / 1_000_000;
}

function clamp01(x) {
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

function mixRgb(a, b, t) {
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  };
}

function weightedMix(parts) {
  let total = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const part of parts) {
    if (!Number.isFinite(part.weight) || part.weight <= 0) continue;
    total += part.weight;
    r += part.color.r * part.weight;
    g += part.color.g * part.weight;
    b += part.color.b * part.weight;
  }
  if (total <= 0) return EMPTY_CELL;
  return {
    r: Math.round(r / total),
    g: Math.round(g / total),
    b: Math.round(b / total),
  };
}

function ansiFg(rgb, text) {
  return `\x1b[38;2;${rgb.r};${rgb.g};${rgb.b}m${text}\x1b[0m`;
}

function dim(text) {
  return `\x1b[2m${text}\x1b[0m`;
}

function bold(text) {
  return `\x1b[1m${text}\x1b[0m`;
}

function formatCount(n) {
  if (!Number.isFinite(n) || n === 0) return "0";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString("en-US");
}

function formatUsd(cost) {
  if (!Number.isFinite(cost) || cost <= 0) return "$0.00";
  if (cost >= 1) return `$${cost.toFixed(2)}`;
  if (cost >= 0.1) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(4)}`;
}

function padRight(s, n) {
  if (s.length >= n) return s;
  return s + " ".repeat(n - s.length);
}

function padLeft(s, n) {
  if (s.length >= n) return s;
  return " ".repeat(n - s.length) + s;
}

function toLocalDayKey(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function localMidnight(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function addDaysLocal(d, days) {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
}

function countDaysInclusiveLocal(start, end) {
  let n = 0;
  for (let d = new Date(start); d <= end; d = addDaysLocal(d, 1)) n++;
  return n;
}

function mondayIndex(date) {
  return (date.getDay() + 6) % 7;
}

function modelKeyFromParts(provider, model) {
  const p = typeof provider === "string" ? provider.trim() : "";
  const m = typeof model === "string" ? model.trim() : "";
  if (!p && !m) return null;
  if (!p) return m;
  if (!m) return p;
  if (m.startsWith(`${p}/`)) return m;
  return `${p}/${m}`;
}

function createDayActivityMap() {
  return new Map();
}

function getOrCreateDaySlot(activityByDay, date) {
  if (!date || !Number.isFinite(date.getTime())) return null;
  const key = toLocalDayKey(date);
  let slot = activityByDay.get(key);
  if (!slot) {
    slot = {
      messages: 0,
      tokens: 0,
      totalCost: 0,
      costByModel: new Map(),
      messagesByModel: new Map(),
      tokensByModel: new Map(),
    };
    activityByDay.set(key, slot);
  }
  return slot;
}

function addSlotMetrics(slot, modelKey, msgDelta, tokDelta, costDelta) {
  if (!slot) return;
  if (msgDelta > 0) {
    slot.messages += msgDelta;
    slot.messagesByModel.set(modelKey, (slot.messagesByModel.get(modelKey) ?? 0) + msgDelta);
  }
  if (tokDelta > 0) {
    slot.tokens += tokDelta;
    slot.tokensByModel.set(modelKey, (slot.tokensByModel.get(modelKey) ?? 0) + tokDelta);
  }
  if (costDelta > 0) {
    slot.totalCost += costDelta;
    slot.costByModel.set(modelKey, (slot.costByModel.get(modelKey) ?? 0) + costDelta);
  }
}

async function walkMatchingFiles(root, startCutoffLocal, suffixes) {
  const out = [];
  if (!existsSync(root)) return out;
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!ent.isFile()) continue;
      if (!suffixes.some((sfx) => ent.name.endsWith(sfx))) continue;
      try {
        const st = await fs.stat(fullPath);
        if (localMidnight(new Date(st.mtimeMs)) >= startCutoffLocal) {
          out.push(fullPath);
        }
      } catch {
        // Ignore transient or permission-restricted files.
      }
    }
  }
  return out;
}

function findZstdBinary() {
  for (const candidate of ["/run/current-system/sw/bin/zstd", "/opt/homebrew/bin/zstd", "/usr/local/bin/zstd", "zstd"]) {
    if (candidate === "zstd" || existsSync(candidate)) return candidate;
  }
  return "zstd";
}

const ZSTD_BIN = findZstdBinary();

async function* readJsonlObjects(filePath) {
  if (filePath.endsWith(".zst")) {
    const res = spawnSync(ZSTD_BIN, ["-dc", filePath], {
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    });
    if (res.status !== 0 || !res.stdout) return;
    for (const line of res.stdout.split("\n")) {
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        if (isRecord(parsed)) yield parsed;
      } catch {
        // Ignore malformed lines.
      }
    }
    return;
  }

  let stream;
  try {
    stream = createReadStream(filePath, { encoding: "utf8" });
  } catch {
    return;
  }
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        if (isRecord(parsed)) yield parsed;
      } catch {
        // Ignore malformed lines.
      }
    }
  } catch {
    // Ignore unreadable files.
  } finally {
    rl.close();
    stream.destroy();
  }
}

function canonicalSessionStem(filePath) {
  const base = path.basename(filePath);
  if (base.endsWith(".jsonl.zst")) return base.slice(0, -10);
  if (base.endsWith(".jsonl")) return base.slice(0, -6);
  return base;
}

// --- 1 & 2. Pi and OMP JSONL parser (shared format) ---

function parsePiFilenameDate(name) {
  const m = name.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z_/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return Number.isFinite(d.getTime()) ? d : null;
}

function firstNumber(...values) {
  for (const value of values) {
    if (typeof value !== "number" && typeof value !== "string") continue;
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

function extractPiProviderModelUsage(obj) {
  const msg = isRecord(obj.message) ? obj.message : null;
  const provider = obj.provider ?? msg?.provider;
  const model = obj.model ?? msg?.model;
  const modelId = obj.modelId ?? msg?.modelId;
  const usage = obj.usage ?? msg?.usage;
  return {
    provider: typeof provider === "string" ? provider : undefined,
    model: typeof model === "string" ? model : undefined,
    modelId: typeof modelId === "string" ? modelId : undefined,
    usage: isRecord(usage) ? usage : null,
  };
}

function extractPiEntryDate(obj, fallback) {
  const msg = isRecord(obj.message) ? obj.message : null;
  for (const value of [msg?.timestamp, obj.timestamp]) {
    if (typeof value !== "number" && typeof value !== "string") continue;
    const d = new Date(value);
    if (Number.isFinite(d.getTime())) return d;
  }
  return fallback;
}

function extractPiCost(usage, modelKey) {
  if (!usage) return 0;
  const costObj = isRecord(usage.cost) ? usage.cost : null;
  const recorded = firstNumber(usage.cost, costObj?.total);
  if (recorded > 0) return recorded;

  const inp = firstNumber(usage.input, usage.promptTokens, usage.prompt_tokens, usage.inputTokens, usage.input_tokens);
  const out = firstNumber(
    usage.output,
    usage.completionTokens,
    usage.completion_tokens,
    usage.outputTokens,
    usage.output_tokens,
  );
  const cr = firstNumber(usage.cacheRead);
  const cw = firstNumber(usage.cacheWrite);
  if (inp + out + cr + cw <= 0) return 0;
  return estimateApiCost(modelKey, inp, cr, cw, out, true);
}

function extractPiTokens(usage) {
  if (!usage) return 0;
  const tokenObj = isRecord(usage.tokens) ? usage.tokens : null;
  const total = firstNumber(
    usage.totalTokens,
    usage.total_tokens,
    usage.tokens,
    usage.tokenCount,
    usage.token_count,
    tokenObj?.total,
    tokenObj?.totalTokens,
    tokenObj?.total_tokens,
  );
  if (total > 0) return total;
  return (
    firstNumber(usage.input, usage.promptTokens, usage.prompt_tokens, usage.inputTokens, usage.input_tokens) +
    firstNumber(usage.output, usage.completionTokens, usage.completion_tokens, usage.outputTokens, usage.output_tokens) +
    firstNumber(usage.cacheRead) +
    firstNumber(usage.cacheWrite)
  );
}

function recordList(obj, key) {
  const value = obj[key];
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord);
}

async function parsePiFamilyHarness(harness, roots, startCutoffLocal) {
  const seenStems = new Set();
  const seenEntries = new Set();
  const sessions = [];

  for (const root of roots) {
    const files = await walkMatchingFiles(root, startCutoffLocal, [".jsonl", ".jsonl.zst"]);
    for (const filePath of files) {
      const stem = canonicalSessionStem(filePath);
      if (seenStems.has(stem)) continue;
      seenStems.add(stem);

      let startedAt = parsePiFilenameDate(path.basename(filePath));
      let currentModel = null;
      const modelsUsed = new Set();
      const activityByDay = createDayActivityMap();

      const recordUsage = (obj, fallbackModel, fallbackDate) => {
        const { provider, model, modelId, usage } = extractPiProviderModelUsage(obj);
        if (!usage) return;
        const mk = modelKeyFromParts(provider, model ?? modelId) ?? fallbackModel ?? currentModel ?? `${harness}/unknown`;
        modelsUsed.add(mk);
        const slot = getOrCreateDaySlot(activityByDay, extractPiEntryDate(obj, fallbackDate ?? startedAt));
        addSlotMetrics(slot, mk, 0, extractPiTokens(usage), extractPiCost(usage, mk));
      };

      const recordMessage = (obj, fallbackModel, includeUsage, fallbackDate) => {
        const { provider, model, modelId, usage } = extractPiProviderModelUsage(obj);
        const mk =
          modelKeyFromParts(provider, model) ??
          modelKeyFromParts(provider, modelId) ??
          fallbackModel ??
          currentModel ??
          `${harness}/unknown`;
        modelsUsed.add(mk);
        const slot = getOrCreateDaySlot(activityByDay, extractPiEntryDate(obj, fallbackDate ?? startedAt));
        addSlotMetrics(
          slot,
          mk,
          1,
          includeUsage ? extractPiTokens(usage) : 0,
          includeUsage ? extractPiCost(usage, mk) : 0,
        );
      };

      for await (const obj of readJsonlObjects(filePath)) {
        if (!startedAt && obj.type === "session" && typeof obj.timestamp === "string") {
          const d = new Date(obj.timestamp);
          if (Number.isFinite(d.getTime())) startedAt = d;
          continue;
        }
        if (obj.type === "model_change") {
          const mk = modelKeyFromParts(obj.provider, obj.modelId);
          if (mk) {
            currentModel = mk;
            modelsUsed.add(mk);
          }
          continue;
        }
        if (typeof obj.id === "string" && typeof obj.timestamp === "string") {
          const identity = `${harness}:${obj.id}/${obj.timestamp}`;
          if (seenEntries.has(identity)) continue;
          seenEntries.add(identity);
        }
        if (obj.type !== "message") {
          recordUsage(obj);
          continue;
        }

        const msg = isRecord(obj.message) ? obj.message : null;
        const isSubagent = msg && msg.role === "toolResult" && msg.toolName === "subagent" && isRecord(msg.details);
        if (!isSubagent) {
          recordMessage(obj, null, true);
          continue;
        }

        recordMessage(obj, null, false);
        const fallbackDate = extractPiEntryDate(obj, startedAt) ?? undefined;
        let childTokens = 0;
        let childCost = 0;
        for (const child of recordList(msg.details, "results")) {
          const { provider, model, modelId, usage } = extractPiProviderModelUsage(child);
          const mk = modelKeyFromParts(provider, model ?? modelId) ?? "subagent/unknown";
          const childMsgs = recordList(child, "messages");
          const childUsage = recordList(child, "usageEntries");
          let detailedTok = 0;
          let detailedCost = 0;
          for (const cm of childMsgs) {
            recordMessage(cm, mk, true, fallbackDate);
            const u = extractPiProviderModelUsage(cm).usage;
            detailedTok += extractPiTokens(u);
            detailedCost += extractPiCost(u, mk);
          }
          for (const cu of childUsage) {
            recordUsage(cu, mk, fallbackDate);
            const u = extractPiProviderModelUsage(cu).usage;
            detailedTok += extractPiTokens(u);
            detailedCost += extractPiCost(u, mk);
          }
          const missTok = Math.max(0, extractPiTokens(usage) - detailedTok);
          const missCost = Math.max(0, extractPiCost(usage, mk) - detailedCost);
          if (missTok > 0 || missCost > 1e-12) {
            modelsUsed.add(mk);
            const slot = getOrCreateDaySlot(activityByDay, extractPiEntryDate(child, fallbackDate ?? startedAt));
            addSlotMetrics(slot, mk, 0, missTok, missCost);
          }
          childTokens += detailedTok + missTok;
          childCost += detailedCost + missCost;
        }

        const aggUsage = extractPiProviderModelUsage(obj).usage;
        const missTok = Math.max(0, extractPiTokens(aggUsage) - childTokens);
        const missCost = Math.max(0, extractPiCost(aggUsage, currentModel) - childCost);
        if (missTok > 0 || missCost > 1e-12) {
          modelsUsed.add("subagent/unknown");
          const slot = getOrCreateDaySlot(activityByDay, extractPiEntryDate(obj, startedAt));
          addSlotMetrics(slot, "subagent/unknown", 0, missTok, missCost);
        }
      }

      if (!startedAt) continue;
      sessions.push({
        harness,
        startDayKey: toLocalDayKey(startedAt),
        modelsUsed,
        activityByDay,
      });
    }
  }

  return sessions;
}

// --- 3. Codex parser (state_5.sqlite + cached rollout token splits + history.jsonl) ---

function resolveCodexRolloutFile(rolloutPath) {
  if (typeof rolloutPath !== "string" || !rolloutPath) return null;
  if (existsSync(rolloutPath)) return rolloutPath;
  if (existsSync(`${rolloutPath}.zst`)) return `${rolloutPath}.zst`;
  const base = path.basename(rolloutPath);
  const traceZst = path.join(TRACES_ROOT, "codex", "sessions", `${base}.zst`);
  if (existsSync(traceZst)) return traceZst;
  return null;
}

function scanZstdBatchTokenSplits(files) {
  return new Promise((resolve) => {
    const out = new Map();
    if (files.length === 0) {
      resolve(out);
      return;
    }
    const child = spawn(ZSTD_BIN, ["-dc", ...files], { stdio: ["ignore", "pipe", "ignore"] });
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let currentId = null;

    rl.on("line", (line) => {
      if (line.includes('"session_meta"')) {
        try {
          const d = JSON.parse(line);
          if (d?.type === "session_meta" && typeof d.payload?.id === "string") {
            currentId = d.payload.id;
          }
        } catch {
          // ignore
        }
        return;
      }
      if (!currentId || !line.includes('"total_token_usage"')) return;
      try {
        const d = JSON.parse(line);
        const tc = d?.payload?.info?.total_token_usage;
        if (isRecord(tc) && typeof tc.total_tokens === "number" && tc.total_tokens > 0) {
          const cached = firstNumber(tc.cached_input_tokens);
          const cw = firstNumber(tc.cache_write_input_tokens);
          const uncached = Math.max(0, firstNumber(tc.input_tokens) - cached - cw);
          const output = firstNumber(tc.output_tokens);
          out.set(currentId, [tc.total_tokens, uncached, cached, cw, output]);
        }
      } catch {
        // ignore
      }
    });

    const finish = () => {
      rl.close();
      resolve(out);
    };
    child.on("close", finish);
    child.on("error", finish);
  });
}

async function scanPlainCodexTokenSplit(id, filePath) {
  let latest = null;
  for await (const d of readJsonlObjects(filePath)) {
    const tc = d?.payload?.info?.total_token_usage;
    if (isRecord(tc) && typeof tc.total_tokens === "number" && tc.total_tokens > 0) {
      const cached = firstNumber(tc.cached_input_tokens);
      const cw = firstNumber(tc.cache_write_input_tokens);
      const uncached = Math.max(0, firstNumber(tc.input_tokens) - cached - cw);
      const output = firstNumber(tc.output_tokens);
      latest = [tc.total_tokens, uncached, cached, cw, output];
    }
  }
  return [id, latest];
}

async function loadCodexTokenSplits(threadsById) {
  let cached = {};
  try {
    if (existsSync(CODEX_CACHE_FILE)) {
      const parsed = JSON.parse(await fs.readFile(CODEX_CACHE_FILE, "utf8"));
      if (isRecord(parsed)) cached = parsed;
    }
  } catch {
    cached = {};
  }

  const zstMissing = [];
  const zstIds = [];
  const plainMissing = [];
  for (const [id, thread] of threadsById) {
    if (thread.tokensUsed <= 0) continue;
    const hit = cached[id];
    if (Array.isArray(hit) && hit.length === 5 && hit[0] >= thread.tokensUsed) continue;
    const filePath = resolveCodexRolloutFile(thread.rolloutPath);
    if (!filePath) continue;
    if (filePath.endsWith(".zst")) {
      zstMissing.push(filePath);
      zstIds.push(id);
    } else {
      plainMissing.push([id, filePath]);
    }
  }

  let dirty = false;
  if (zstMissing.length > 0) {
    const workers = Math.min(8, zstMissing.length);
    const chunkSize = Math.ceil(zstMissing.length / workers);
    const batches = [];
    for (let i = 0; i < zstMissing.length; i += chunkSize) {
      batches.push(scanZstdBatchTokenSplits(zstMissing.slice(i, i + chunkSize)));
    }
    for (const batchMap of await Promise.all(batches)) {
      for (const [id, tuple] of batchMap) {
        const expected = threadsById.get(id)?.tokensUsed ?? tuple[0];
        cached[id] = [Math.max(expected, tuple[0]), tuple[1], tuple[2], tuple[3], tuple[4]];
        dirty = true;
      }
    }
    for (const id of zstIds) {
      const expected = threadsById.get(id)?.tokensUsed ?? 0;
      const hit = cached[id];
      if (!Array.isArray(hit) || hit[0] < expected) {
        cached[id] = [expected, -1, 0, 0, 0];
        dirty = true;
      }
    }
  }

  if (plainMissing.length > 0) {
    for (const [id, filePath] of plainMissing) {
      const [, tuple] = await scanPlainCodexTokenSplit(id, filePath);
      if (tuple) {
        const expected = threadsById.get(id)?.tokensUsed ?? tuple[0];
        cached[id] = [Math.max(expected, tuple[0]), tuple[1], tuple[2], tuple[3], tuple[4]];
        dirty = true;
      }
    }
  }

  if (dirty) {
    try {
      await fs.mkdir(CACHE_DIR, { recursive: true });
      await fs.writeFile(CODEX_CACHE_FILE, JSON.stringify(cached));
    } catch {
      // Cache writes are best-effort (e.g. inside read-only sandboxes).
    }
  }

  return cached;
}

function estimateCodexThreadCost(thread, splitTuple) {
  if (thread.tokensUsed <= 0) return 0;
  if (Array.isArray(splitTuple) && splitTuple.length === 5 && splitTuple[1] >= 0) {
    return estimateApiCost(thread.modelKey, splitTuple[1], splitTuple[2], splitTuple[3], splitTuple[4], false);
  }
  // Fallback when rollout file has no token_count event: single-turn vs cached multi-turn empirical split.
  if (thread.tokensUsed <= 35000) {
    return estimateApiCost(thread.modelKey, thread.tokensUsed * 0.8, thread.tokensUsed * 0.19, 0, thread.tokensUsed * 0.01, false);
  }
  return estimateApiCost(thread.modelKey, thread.tokensUsed * 0.06, thread.tokensUsed * 0.937, 0, thread.tokensUsed * 0.003, false);
}

async function parseCodexHarness(startCutoffLocal) {
  const threadsById = new Map();
  const dbPaths = [
    path.join(HOME, ".codex", "state_5.sqlite"),
    path.join(TRACES_ROOT, "codex", "state_5.sqlite"),
  ];

  for (const dbPath of dbPaths) {
    if (!existsSync(dbPath)) continue;
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare(
          "SELECT id, rollout_path, created_at, created_at_ms, updated_at, model_provider, model, tokens_used FROM threads",
        )
        .all();
      for (const row of rows) {
        if (typeof row.id !== "string") continue;
        const createdMs =
          typeof row.created_at_ms === "number" && row.created_at_ms > 0
            ? row.created_at_ms
            : typeof row.created_at === "number"
              ? row.created_at * 1000
              : 0;
        if (createdMs <= 0) continue;
        const updatedMs = typeof row.updated_at === "number" ? row.updated_at * 1000 : createdMs;
        const tokensUsed = typeof row.tokens_used === "number" && row.tokens_used > 0 ? row.tokens_used : 0;
        const mk = modelKeyFromParts(row.model_provider || "openai", row.model || "codex") ?? "openai/codex";
        const prev = threadsById.get(row.id);
        if (!prev || tokensUsed >= prev.tokensUsed) {
          threadsById.set(row.id, {
            createdMs,
            updatedMs,
            tokensUsed,
            modelKey: mk,
            rolloutPath: typeof row.rollout_path === "string" ? row.rollout_path : "",
          });
        }
      }
    } catch {
      // Ignore locked or missing SQLite database.
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  const promptsBySession = new Map();
  const seenPrompts = new Set();
  const historyPaths = [
    path.join(HOME, ".codex", "history.jsonl"),
    path.join(TRACES_ROOT, "codex", "history.jsonl"),
    path.join(TRACES_ROOT, "codex", "history.jsonl.zst"),
  ];

  for (const hp of historyPaths) {
    if (!existsSync(hp)) continue;
    for await (const obj of readJsonlObjects(hp)) {
      if (typeof obj.session_id !== "string" || typeof obj.ts !== "number") continue;
      const dedupKey = `${obj.session_id}:${obj.ts}`;
      if (seenPrompts.has(dedupKey)) continue;
      seenPrompts.add(dedupKey);
      const ms = obj.ts > 1e12 ? obj.ts : obj.ts * 1000;
      let list = promptsBySession.get(obj.session_id);
      if (!list) {
        list = [];
        promptsBySession.set(obj.session_id, list);
      }
      list.push(ms);
    }
  }

  const activeThreads = new Map();
  for (const [id, thread] of threadsById) {
    const endDate = new Date(Math.max(thread.createdMs, thread.updatedMs));
    if (localMidnight(endDate) < startCutoffLocal && !promptsBySession.has(id)) continue;
    activeThreads.set(id, thread);
  }

  const codexSplits = await loadCodexTokenSplits(activeThreads);

  const sessions = [];
  for (const [id, thread] of activeThreads) {
    const startDate = new Date(thread.createdMs);
    const threadCost = estimateCodexThreadCost(thread, codexSplits[id]);
    const activityByDay = createDayActivityMap();
    const modelsUsed = new Set([thread.modelKey]);
    const promptTimes = promptsBySession.get(id);

    if (promptTimes && promptTimes.length > 0) {
      const perDayCounts = new Map();
      for (const ms of promptTimes) {
        const d = new Date(ms);
        const key = toLocalDayKey(d);
        perDayCounts.set(key, { date: d, count: (perDayCounts.get(key)?.count ?? 0) + 1 });
      }
      const totalPrompts = promptTimes.length;
      for (const { date, count } of perDayCounts.values()) {
        const slot = getOrCreateDaySlot(activityByDay, date);
        const frac = count / totalPrompts;
        addSlotMetrics(slot, thread.modelKey, count * 2, Math.round(thread.tokensUsed * frac), threadCost * frac);
      }
    } else {
      const slot = getOrCreateDaySlot(activityByDay, startDate);
      const msgCount = thread.tokensUsed > 0 ? 2 : 0;
      addSlotMetrics(slot, thread.modelKey, msgCount, thread.tokensUsed, threadCost);
    }

    sessions.push({
      harness: "codex",
      startDayKey: toLocalDayKey(startDate),
      modelsUsed,
      activityByDay,
    });
  }

  return sessions;
}

// --- 4. Antigravity CLI & Desktop parser (transcript_full.jsonl) ---

async function collectAntigravityTranscripts(startCutoffLocal) {
  const found = [];
  const brainRoots = [
    path.join(HOME, ".gemini", "antigravity-cli", "brain"),
    path.join(HOME, ".gemini", "antigravity", "brain"),
    path.join(TRACES_ROOT, "antigravity-cli", "transcripts"),
    path.join(TRACES_ROOT, "antigravity", "transcripts"),
  ];

  for (const root of brainRoots) {
    if (!existsSync(root)) continue;
    let dirs;
    try {
      dirs = await fs.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of dirs) {
      if (!ent.isDirectory()) continue;
      const convId = ent.name;
      const candidates = [
        path.join(root, convId, ".system_generated", "logs", "transcript_full.jsonl"),
        path.join(root, convId, ".system_generated", "logs", "transcript.jsonl"),
        path.join(root, convId, "transcript_full.jsonl.zst"),
        path.join(root, convId, "transcript_full.jsonl"),
      ];
      for (const candidate of candidates) {
        try {
          const st = await fs.stat(candidate);
          if (localMidnight(new Date(st.mtimeMs)) >= startCutoffLocal) {
            found.push({ convId, filePath: candidate });
          }
          break;
        } catch {
          // Try next candidate path.
        }
      }
    }
  }
  return found;
}

async function parseAntigravityHarness(startCutoffLocal) {
  const items = await collectAntigravityTranscripts(startCutoffLocal);
  const seenConvs = new Set();
  const sessions = [];

  for (const { convId, filePath } of items) {
    if (seenConvs.has(convId)) continue;
    seenConvs.add(convId);

    let startedAt = null;
    let lastModel = null;
    const rawTurns = [];

    for await (const obj of readJsonlObjects(filePath)) {
      const d = typeof obj.created_at === "string" ? new Date(obj.created_at) : null;
      if (d && Number.isFinite(d.getTime()) && !startedAt) {
        startedAt = d;
      }
      const rawModel = typeof obj.model === "string" && obj.model.trim() ? `antigravity/${obj.model.trim()}` : null;
      if (rawModel) lastModel = rawModel;

      // In Antigravity transcript_full.jsonl, input_tokens is uncached input and cache_read_tokens is cached prefix.
      const inTok = typeof obj.input_tokens === "number" ? obj.input_tokens : 0;
      const cacheTok = typeof obj.cache_read_tokens === "number" ? obj.cache_read_tokens : 0;
      const outTok = typeof obj.output_tokens === "number" ? obj.output_tokens : 0;
      const tok = inTok + cacheTok + outTok;
      const isMsg = obj.type === "USER_INPUT" || obj.type === "PLANNER_RESPONSE" || tok > 0;
      if (!isMsg) continue;
      rawTurns.push({ date: d, model: rawModel, inTok, cacheTok, outTok, tok });
    }

    if (!startedAt || rawTurns.length === 0) continue;
    const fallbackModel = lastModel ?? "antigravity/unknown";
    const modelsUsed = new Set();
    const activityByDay = createDayActivityMap();

    for (const turn of rawTurns) {
      const mk = turn.model ?? fallbackModel;
      modelsUsed.add(mk);
      const cost = turn.tok > 0 ? estimateApiCost(mk, turn.inTok, turn.cacheTok, 0, turn.outTok, true) : 0;
      const slot = getOrCreateDaySlot(activityByDay, turn.date ?? startedAt);
      addSlotMetrics(slot, mk, 1, turn.tok, cost);
    }

    sessions.push({
      harness: "antigravity",
      startDayKey: toLocalDayKey(startedAt),
      modelsUsed,
      activityByDay,
    });
  }

  return sessions;
}

// --- 5. Claude Code parser (~/.claude/projects/**/*.jsonl) ---

function isClaudeHumanUserEntry(obj) {
  if (obj.type !== "user" || obj.isMeta === true) return false;
  const msg = isRecord(obj.message) ? obj.message : null;
  if (!msg) return false;
  if (typeof msg.content === "string") return msg.content.trim().length > 0;
  if (!Array.isArray(msg.content)) return false;
  return msg.content.some((part) => isRecord(part) && part.type === "text");
}

async function parseClaudeHarness(startCutoffLocal) {
  const roots = [
    path.join(HOME, ".claude", "projects"),
    path.join(TRACES_ROOT, "claude", "projects"),
  ];
  const seenStems = new Set();
  const seenAssistantIds = new Set();
  const seenUserKeys = new Set();
  const sessions = [];

  for (const root of roots) {
    const files = await walkMatchingFiles(root, startCutoffLocal, [".jsonl", ".jsonl.zst"]);
    for (const filePath of files) {
      const stem = canonicalSessionStem(filePath);
      if (seenStems.has(stem)) continue;
      seenStems.add(stem);

      let startedAt = null;
      let firstModel = null;
      const assistantById = new Map();
      const userDates = [];

      for await (const obj of readJsonlObjects(filePath)) {
        const d = typeof obj.timestamp === "string" ? new Date(obj.timestamp) : null;
        const validDate = d && Number.isFinite(d.getTime()) ? d : null;
        if (validDate && !startedAt) startedAt = validDate;

        if (isClaudeHumanUserEntry(obj)) {
          const uKey = typeof obj.uuid === "string" ? obj.uuid : `${stem}:${obj.timestamp}`;
          if (!seenUserKeys.has(uKey)) {
            seenUserKeys.add(uKey);
            userDates.push(validDate);
          }
          continue;
        }

        const msg = isRecord(obj.message) ? obj.message : null;
        if (!msg || !isRecord(msg.usage)) continue;
        const rawModel = typeof msg.model === "string" ? msg.model.trim() : "";
        if (!rawModel || rawModel === "<synthetic>") continue;
        const mk = modelKeyFromParts("anthropic", rawModel) ?? "anthropic/claude";
        if (!firstModel) firstModel = mk;

        const u = msg.usage;
        const inTok = firstNumber(u.input_tokens);
        const cwTok = firstNumber(u.cache_creation_input_tokens);
        const crTok = firstNumber(u.cache_read_input_tokens);
        const outTok = firstNumber(u.output_tokens);
        const tok = inTok + cwTok + crTok + outTok;
        const cost = estimateApiCost(mk, inTok, crTok, cwTok, outTok, true);
        const msgId = typeof msg.id === "string" ? msg.id : `${stem}:${assistantById.size}`;
        assistantById.set(msgId, { date: validDate, modelKey: mk, tokens: tok, cost });
      }

      if (!startedAt || (assistantById.size === 0 && userDates.length === 0)) continue;
      const fallbackModel = firstModel ?? "anthropic/claude";
      const modelsUsed = new Set();
      const activityByDay = createDayActivityMap();

      for (const [msgId, entry] of assistantById) {
        if (seenAssistantIds.has(msgId)) continue;
        seenAssistantIds.add(msgId);
        modelsUsed.add(entry.modelKey);
        const slot = getOrCreateDaySlot(activityByDay, entry.date ?? startedAt);
        addSlotMetrics(slot, entry.modelKey, 1, entry.tokens, entry.cost);
      }

      for (const uDate of userDates) {
        modelsUsed.add(fallbackModel);
        const slot = getOrCreateDaySlot(activityByDay, uDate ?? startedAt);
        addSlotMetrics(slot, fallbackModel, 1, 0, 0);
      }

      if (activityByDay.size === 0) continue;
      sessions.push({
        harness: "claude",
        startDayKey: toLocalDayKey(startedAt),
        modelsUsed,
        activityByDay,
      });
    }
  }

  return sessions;
}

// --- 6. OpenCode parser (~/.local/share/opencode/opencode.db) ---

function parseOpenCodeHarness(startCutoffLocal) {
  const dbPaths = [
    path.join(HOME, ".local", "share", "opencode", "opencode.db"),
    path.join(TRACES_ROOT, "opencode", "opencode.sqlite"),
  ];
  const sessionsById = new Map();
  const seenMsgIds = new Set();

  for (const dbPath of dbPaths) {
    if (!existsSync(dbPath)) continue;
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      for (const s of db.prepare("SELECT id, time_created FROM session").all()) {
        if (typeof s.id === "string" && typeof s.time_created === "number" && !sessionsById.has(s.id)) {
          sessionsById.set(s.id, {
            startedAt: new Date(s.time_created),
            modelsUsed: new Set(),
            activityByDay: createDayActivityMap(),
          });
        }
      }

      for (const row of db.prepare("SELECT id, session_id, time_created, data FROM message").all()) {
        if (typeof row.id !== "string" || seenMsgIds.has(row.id)) continue;
        seenMsgIds.add(row.id);
        let session = sessionsById.get(row.session_id);
        const msgDate = typeof row.time_created === "number" ? new Date(row.time_created) : null;
        if (!session) {
          if (!msgDate) continue;
          session = { startedAt: msgDate, modelsUsed: new Set(), activityByDay: createDayActivityMap() };
          sessionsById.set(String(row.session_id), session);
        }

        let data;
        try {
          data = JSON.parse(row.data);
        } catch {
          continue;
        }
        if (!isRecord(data)) continue;
        const mk = modelKeyFromParts(data.providerID || "opencode", data.modelID || "unknown") ?? "opencode/unknown";
        session.modelsUsed.add(mk);

        let tok = 0;
        let inTok = 0;
        let crTok = 0;
        let cwTok = 0;
        let outTok = 0;
        if (isRecord(data.tokens)) {
          const cache = isRecord(data.tokens.cache) ? data.tokens.cache : null;
          inTok = firstNumber(data.tokens.input);
          outTok = firstNumber(data.tokens.output) + firstNumber(data.tokens.reasoning);
          crTok = firstNumber(cache?.read);
          cwTok = firstNumber(cache?.write);
          tok = firstNumber(data.tokens.total) || inTok + outTok + crTok + cwTok;
        }
        let cost = firstNumber(data.cost);
        if (cost <= 0 && tok > 0) {
          cost = estimateApiCost(mk, inTok, crTok, cwTok, outTok, true);
        }
        const slot = getOrCreateDaySlot(session.activityByDay, msgDate ?? session.startedAt);
        addSlotMetrics(slot, mk, 1, tok, cost);
      }
    } catch {
      // Ignore unreadable OpenCode DB.
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  const out = [];
  for (const s of sessionsById.values()) {
    if (s.activityByDay.size === 0) continue;
    const latestDay = [...s.activityByDay.keys()].sort().pop();
    if (latestDay && localMidnight(new Date(`${latestDay}T00:00:00`)) < startCutoffLocal) continue;
    out.push({
      harness: "opencode",
      startDayKey: toLocalDayKey(s.startedAt),
      modelsUsed: s.modelsUsed,
      activityByDay: s.activityByDay,
    });
  }
  return out;
}

async function loadAllSessions(piSessionsDirOverride) {
  const now = new Date();
  const startCutoffLocal = addDaysLocal(localMidnight(now), -(MAX_RANGE_DAYS - 1));

  if (piSessionsDirOverride) {
    return {
      now,
      sessions: await parsePiFamilyHarness("pi", [piSessionsDirOverride], startCutoffLocal),
    };
  }

  const [pi, omp, codex, antigravity, claude] = await Promise.all([
    parsePiFamilyHarness(
      "pi",
      [path.join(HOME, ".pi", "agent", "sessions"), path.join(TRACES_ROOT, "pi", "sessions")],
      startCutoffLocal,
    ),
    parsePiFamilyHarness(
      "omp",
      [path.join(HOME, ".omp", "agent", "sessions"), path.join(TRACES_ROOT, "omp", "sessions")],
      startCutoffLocal,
    ),
    parseCodexHarness(startCutoffLocal),
    parseAntigravityHarness(startCutoffLocal),
    parseClaudeHarness(startCutoffLocal),
  ]);
  const opencode = parseOpenCodeHarness(startCutoffLocal);

  return {
    now,
    sessions: [...pi, ...codex, ...antigravity, ...claude, ...omp, ...opencode],
  };
}

// --- Pure in-memory range aggregation (instant filter + group switching) ---

function buildEmptyRange(days, now) {
  const end = localMidnight(now);
  const start = addDaysLocal(end, -(days - 1));
  const outDays = [];
  const dayByKey = new Map();
  for (let i = 0; i < days; i++) {
    const d = addDaysLocal(start, i);
    const dayKeyLocal = toLocalDayKey(d);
    const day = {
      date: d,
      dayKeyLocal,
      sessions: 0,
      messages: 0,
      tokens: 0,
      totalCost: 0,
      costByKey: new Map(),
      sessionsByKey: new Map(),
      messagesByKey: new Map(),
      tokensByKey: new Map(),
    };
    outDays.push(day);
    dayByKey.set(dayKeyLocal, day);
  }
  return {
    days: outDays,
    dayByKey,
    sessions: 0,
    totalMessages: 0,
    totalTokens: 0,
    totalCost: 0,
    groupCost: new Map(),
    groupSessions: new Map(),
    groupMessages: new Map(),
    groupTokens: new Map(),
  };
}

function buildRanges(sessions, now, harnessFilter, groupMode) {
  const allowed = harnessFilter === "all" ? null : new Set(harnessFilter.split(","));
  const ranges = new Map();
  for (const d of RANGE_DAYS) ranges.set(d, buildEmptyRange(d, now));

  for (const session of sessions) {
    if (allowed && !allowed.has(session.harness)) continue;

    for (const range of ranges.values()) {
      const startDay = range.dayByKey.get(session.startDayKey);
      if (startDay) {
        range.sessions += 1;
        startDay.sessions += 1;
        if (groupMode === "harness") {
          const gk = session.harness;
          startDay.sessionsByKey.set(gk, (startDay.sessionsByKey.get(gk) ?? 0) + 1);
          range.groupSessions.set(gk, (range.groupSessions.get(gk) ?? 0) + 1);
        } else {
          for (const mk of session.modelsUsed) {
            startDay.sessionsByKey.set(mk, (startDay.sessionsByKey.get(mk) ?? 0) + 1);
            range.groupSessions.set(mk, (range.groupSessions.get(mk) ?? 0) + 1);
          }
        }
      }

      for (const [dayKey, act] of session.activityByDay) {
        const day = range.dayByKey.get(dayKey);
        if (!day) continue;
        range.totalMessages += act.messages;
        range.totalTokens += act.tokens;
        range.totalCost += act.totalCost;
        day.messages += act.messages;
        day.tokens += act.tokens;
        day.totalCost += act.totalCost;

        if (groupMode === "harness") {
          const gk = session.harness;
          if (act.messages > 0) {
            day.messagesByKey.set(gk, (day.messagesByKey.get(gk) ?? 0) + act.messages);
            range.groupMessages.set(gk, (range.groupMessages.get(gk) ?? 0) + act.messages);
          }
          if (act.tokens > 0) {
            day.tokensByKey.set(gk, (day.tokensByKey.get(gk) ?? 0) + act.tokens);
            range.groupTokens.set(gk, (range.groupTokens.get(gk) ?? 0) + act.tokens);
          }
          if (act.totalCost > 0) {
            day.costByKey.set(gk, (day.costByKey.get(gk) ?? 0) + act.totalCost);
            range.groupCost.set(gk, (range.groupCost.get(gk) ?? 0) + act.totalCost);
          }
        } else {
          for (const [mk, n] of act.messagesByModel) {
            day.messagesByKey.set(mk, (day.messagesByKey.get(mk) ?? 0) + n);
            range.groupMessages.set(mk, (range.groupMessages.get(mk) ?? 0) + n);
          }
          for (const [mk, n] of act.tokensByModel) {
            day.tokensByKey.set(mk, (day.tokensByKey.get(mk) ?? 0) + n);
            range.groupTokens.set(mk, (range.groupTokens.get(mk) ?? 0) + n);
          }
          for (const [mk, c] of act.costByModel) {
            day.costByKey.set(mk, (day.costByKey.get(mk) ?? 0) + c);
            range.groupCost.set(mk, (range.groupCost.get(mk) ?? 0) + c);
          }
        }
      }
    }
  }

  return ranges;
}

function sortMapByValueDesc(map) {
  return [...map.entries()].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value);
}

function groupMapForKind(range, kind) {
  if (kind === "cost") return { map: range.groupCost, total: range.totalCost };
  if (kind === "tokens") return { map: range.groupTokens, total: range.totalTokens };
  if (kind === "messages") return { map: range.groupMessages, total: range.totalMessages };
  return { map: range.groupSessions, total: range.sessions };
}

function choosePalette(range, kind, groupMode, topN = 6) {
  const { map: popularity } = groupMapForKind(range, kind);
  const orderedKeys = sortMapByValueDesc(popularity).slice(0, topN).map((x) => x.key);
  const keyColors = new Map();
  for (let i = 0; i < orderedKeys.length; i++) {
    const k = orderedKeys[i];
    const fixed = groupMode === "harness" ? HARNESS_COLORS.get(k) : undefined;
    keyColors.set(k, fixed ?? PALETTE[i % PALETTE.length]);
  }
  return { keyColors, otherColor: OTHER_RGB, orderedKeys };
}

function graphMetricForRange(range, requestedMode) {
  let mode = requestedMode;
  if (mode === "cost") {
    const maxCost = Math.max(0, ...range.days.map((d) => d.totalCost));
    if (maxCost > 0) return { kind: "cost", max: maxCost, denom: Math.log1p(maxCost) };
    mode = "tokens";
  }
  if (mode === "tokens") {
    const maxTokens = Math.max(0, ...range.days.map((d) => d.tokens));
    if (maxTokens > 0) return { kind: "tokens", max: maxTokens, denom: Math.log1p(maxTokens) };
    mode = "messages";
  }
  if (mode === "messages") {
    const maxMessages = Math.max(0, ...range.days.map((d) => d.messages));
    if (maxMessages > 0) return { kind: "messages", max: maxMessages, denom: Math.log1p(maxMessages) };
    mode = "sessions";
  }
  const maxSessions = Math.max(0, ...range.days.map((d) => d.sessions));
  return { kind: "sessions", max: maxSessions, denom: Math.log1p(maxSessions) };
}

function dayMetricValue(day, kind) {
  if (kind === "cost") return day.totalCost;
  return day[kind];
}

function dayMixedColor(day, keyColors, otherColor, kind) {
  let map = day.sessionsByKey;
  if (kind === "messages" && day.messages > 0) map = day.messagesByKey;
  if (kind === "tokens") {
    if (day.messages > 0) map = day.messagesByKey;
    if (day.tokens > 0) map = day.tokensByKey;
  }
  if (kind === "cost" && day.totalCost > 0) map = day.costByKey;

  const parts = [];
  let otherWeight = 0;
  for (const [k, w] of map.entries()) {
    const c = keyColors.get(k);
    if (c) parts.push({ color: c, weight: w });
    else otherWeight += w;
  }
  if (otherWeight > 0) parts.push({ color: otherColor, weight: otherWeight });
  return weightedMix(parts);
}

// --- Pure RGBA canvas + lossless PNG + Kitty Graphics Protocol encoder ---

function createCanvas(width, height, bg) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    data[o] = bg.r;
    data[o + 1] = bg.g;
    data[o + 2] = bg.b;
    data[o + 3] = 255;
  }
  return { width, height, data };
}

function blendPixel(canvas, x, y, rgb, alpha) {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height || alpha <= 0) return;
  const o = (y * canvas.width + x) * 4;
  if (alpha >= 1) {
    canvas.data[o] = rgb.r;
    canvas.data[o + 1] = rgb.g;
    canvas.data[o + 2] = rgb.b;
    canvas.data[o + 3] = 255;
    return;
  }
  const inv = 1 - alpha;
  canvas.data[o] = Math.round(canvas.data[o] * inv + rgb.r * alpha);
  canvas.data[o + 1] = Math.round(canvas.data[o + 1] * inv + rgb.g * alpha);
  canvas.data[o + 2] = Math.round(canvas.data[o + 2] * inv + rgb.b * alpha);
}

function fillRoundedRect(canvas, x, y, w, h, radius, rgb) {
  if (w <= 0 || h <= 0) return;
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(canvas.width, Math.ceil(x + w));
  const y1 = Math.min(canvas.height, Math.ceil(y + h));
  const cxLeft = x + r;
  const cxRight = x + w - r;
  const cyTop = y + r;
  const cyBottom = y + h - r;

  for (let py = y0; py < y1; py++) {
    const sampleY = py + 0.5;
    const dy = sampleY < cyTop ? cyTop - sampleY : sampleY > cyBottom ? sampleY - cyBottom : 0;
    for (let px = x0; px < x1; px++) {
      const sampleX = px + 0.5;
      const dx = sampleX < cxLeft ? cxLeft - sampleX : sampleX > cxRight ? sampleX - cxRight : 0;
      const dist = Math.hypot(dx, dy) - r;
      if (dist >= 0.5) continue;
      const alpha = dist <= -0.5 ? 1 : 0.5 - dist;
      blendPixel(canvas, px, py, rgb, alpha);
    }
  }
}

function strokeCardBorder(canvas, rgb) {
  for (let x = 0; x < canvas.width; x++) {
    blendPixel(canvas, x, 0, rgb, 1);
    blendPixel(canvas, x, canvas.height - 1, rgb, 1);
  }
  for (let y = 0; y < canvas.height; y++) {
    blendPixel(canvas, 0, y, rgb, 1);
    blendPixel(canvas, canvas.width - 1, y, rgb, 1);
  }
}

function drawBitmapText(canvas, text, x, y, scale, rgb) {
  let cursor = x;
  for (const ch of text.toUpperCase()) {
    const rows = GLYPHS[ch];
    if (!rows) {
      cursor += 4 * scale;
      continue;
    }
    for (let gy = 0; gy < 7; gy++) {
      const rowBits = rows[gy];
      for (let gx = 0; gx < 5; gx++) {
        if (((rowBits >> (4 - gx)) & 1) === 0) continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            blendPixel(canvas, cursor + gx * scale + sx, y + gy * scale + sy, rgb, 1);
          }
        }
      }
    }
    cursor += 6 * scale;
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  if (typeof zlib.crc32 === "function") return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, payload) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const body = Buffer.concat([typeBuf, payload]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function encodePng(canvas) {
  const stride = canvas.width * 4;
  const raw = Buffer.alloc((stride + 1) * canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    Buffer.from(canvas.data.buffer, y * stride, stride).copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(canvas.width, 0);
  ihdr.writeUInt32BE(canvas.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function renderBreakdownPng(range, palette, requestedMode) {
  const days = range.days;
  const start = days[0].date;
  const end = days[days.length - 1].date;
  const gridStart = addDaysLocal(start, -mondayIndex(start));
  const gridEnd = addDaysLocal(end, 6 - mondayIndex(end));
  const weeks = Math.ceil(countDaysInclusiveLocal(gridStart, gridEnd) / 7);
  const metric = graphMetricForRange(range, requestedMode);

  let cell = 20;
  let gap = 5;
  if (days.length <= 7) {
    cell = 34;
    gap = 8;
  } else if (days.length <= 30) {
    cell = 28;
    gap = 7;
  } else if (days.length <= 90) {
    cell = 24;
    gap = 6;
  } else {
    cell = 15;
    gap = 4;
  }

  const padX = 20;
  const padTop = 18;
  const labelLeft = 46;
  const monthHeaderH = 22;
  const rawCalendarW = weeks * (cell + gap) - gap;
  const gridW = Math.max(320, rawCalendarW);
  const gridH = 7 * (cell + gap) - gap;
  const sparkGapTop = 18;
  const sparkH = 52;
  const shareGapTop = 16;
  const shareH = 14;
  const padBottom = 18;

  const width = padX + labelLeft + gridW + padX;
  const height = padTop + monthHeaderH + gridH + sparkGapTop + sparkH + shareGapTop + shareH + padBottom;
  const canvas = createCanvas(width, height, CARD_BG);
  strokeCardBorder(canvas, CARD_BORDER);

  const gridX = padX + labelLeft;
  const gridY = padTop + monthHeaderH;
  const radius = Math.max(3, Math.round(cell * 0.24));

  const rowLabels = [
    [0, "MON"],
    [2, "WED"],
    [4, "FRI"],
  ];
  for (const [row, text] of rowLabels) {
    const ly = gridY + row * (cell + gap) + Math.max(0, Math.floor((cell - 14) / 2));
    drawBitmapText(canvas, text, padX, ly, 2, LABEL_RGB);
  }

  let lastMonth = -1;
  let lastLabelEndPx = -999;
  const maxMonthX = gridX + gridW - 34;
  for (let w = 0; w < weeks; w++) {
    let labelDate = addDaysLocal(gridStart, w * 7);
    if (labelDate < start) labelDate = start;
    if (labelDate > end) continue;
    const month = labelDate.getMonth();
    const wx = Math.min(maxMonthX, gridX + w * (cell + gap));
    if (month !== lastMonth && wx >= lastLabelEndPx + 10) {
      drawBitmapText(canvas, MONTHS[month], wx, padTop, 2, LABEL_RGB);
      lastLabelEndPx = wx + 34;
      lastMonth = month;
    }
  }

  const weekTotals = [];
  for (let w = 0; w < weeks; w++) {
    let weekVal = 0;
    const weekColorParts = [];
    for (let row = 0; row < 7; row++) {
      const cellDate = addDaysLocal(gridStart, w * 7 + row);
      if (cellDate < start || cellDate > end) continue;
      const cx = gridX + w * (cell + gap);
      const cy = gridY + row * (cell + gap);
      const day = range.dayByKey.get(toLocalDayKey(cellDate));
      const val = day ? dayMetricValue(day, metric.kind) : 0;
      if (!day || val <= 0) {
        fillRoundedRect(canvas, cx, cy, cell, cell, radius, EMPTY_CELL);
        continue;
      }
      const hue = dayMixedColor(day, palette.keyColors, palette.otherColor, metric.kind);
      const t = metric.denom > 0 ? clamp01(Math.log1p(val) / metric.denom) : 0;
      const intensity = 0.24 + 0.76 * t;
      fillRoundedRect(canvas, cx, cy, cell, cell, radius, mixRgb(CARD_BG, hue, intensity));
      weekVal += val;
      weekColorParts.push({ color: hue, weight: val });
    }
    weekTotals.push({ value: weekVal, color: weightedMix(weekColorParts) });
  }

  const sparkY = gridY + gridH + sparkGapTop;
  fillRoundedRect(canvas, gridX, sparkY, gridW, sparkH, 5, { r: 16, g: 19, b: 24 });
  const bars =
    days.length <= 90
      ? days.map((d) => ({
          value: dayMetricValue(d, metric.kind),
          color: dayMixedColor(d, palette.keyColors, palette.otherColor, metric.kind),
        }))
      : weekTotals;
  const maxBar = Math.max(0, ...bars.map((b) => b.value));
  if (bars.length > 0) {
    const innerPad = 6;
    const availW = gridW - innerPad * 2;
    const availH = sparkH - innerPad * 2;
    const barGap = bars.length > 60 ? 2 : 3;
    const barW = Math.max(2, Math.floor((availW - barGap * (bars.length - 1)) / bars.length));
    const totalBarsW = barW * bars.length + barGap * (bars.length - 1);
    const startX = gridX + innerPad + Math.max(0, Math.floor((availW - totalBarsW) / 2));
    for (let i = 0; i < bars.length; i++) {
      const bx = startX + i * (barW + barGap);
      const b = bars[i];
      if (b.value <= 0 || maxBar <= 0) {
        fillRoundedRect(canvas, bx, sparkY + innerPad + availH - 2, barW, 2, 1, EMPTY_CELL);
        continue;
      }
      const bh = Math.max(4, Math.round((b.value / maxBar) * availH));
      fillRoundedRect(canvas, bx, sparkY + innerPad + availH - bh, barW, bh, Math.min(3, barW / 2), b.color);
    }
  }

  const shareY = sparkY + sparkH + shareGapTop;
  fillRoundedRect(canvas, gridX, shareY, gridW, shareH, 6, EMPTY_CELL);
  const { map: perGroup, total: groupTotal } = groupMapForKind(range, metric.kind);
  if (groupTotal > 0) {
    const segments = [];
    let covered = 0;
    for (const k of palette.orderedKeys) {
      const val = perGroup.get(k) ?? 0;
      if (val <= 0) continue;
      covered += val;
      segments.push({ value: val, color: palette.keyColors.get(k) ?? OTHER_RGB });
    }
    const rest = Math.max(0, groupTotal - covered);
    if (rest > 0) segments.push({ value: rest, color: palette.otherColor });

    let sx = gridX;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const isLast = i === segments.length - 1;
      const sw = isLast ? gridX + gridW - sx : Math.max(3, Math.round((seg.value / groupTotal) * gridW));
      if (sw <= 0) continue;
      fillRoundedRect(canvas, sx, shareY, Math.min(sw, gridX + gridW - sx), shareH, 4, seg.color);
      sx += sw + 2;
      if (sx >= gridX + gridW) break;
    }
  }

  return { png: encodePng(canvas), widthPx: width, heightPx: height };
}

function supportsKittyGraphics(forceMode) {
  if (forceMode === "kitty") return true;
  if (forceMode === "ascii") return false;
  if (!process.stdout.isTTY) return false;
  const proto = (process.env.PI_IMAGE_PROTOCOL ?? "").toLowerCase();
  if (proto === "kitty") return true;
  if (proto === "none" || proto === "0") return false;
  const term = (process.env.TERM ?? "").toLowerCase();
  if (process.env.TMUX || term.startsWith("tmux") || term.startsWith("screen")) return false;
  if (process.env.REX_BLOCK) return true;
  const tp = (process.env.TERM_PROGRAM ?? "").toLowerCase();
  if (tp === "rex" || tp === "ghostty" || tp === "kitty" || tp === "wezterm" || tp === "herdr" || tp === "warpterminal") {
    return true;
  }
  return Boolean(
    term.includes("ghostty") ||
      term.includes("kitty") ||
      process.env.GHOSTTY_RESOURCES_DIR ||
      process.env.KITTY_WINDOW_ID ||
      process.env.WEZTERM_PANE,
  );
}

function encodeKittyPng(pngBuffer, columns, rows, imageId) {
  const base64 = pngBuffer.toString("base64");
  const chunkSize = 4096;
  const params = [`a=T`, `f=100`, `q=2`, `c=${columns}`, `r=${rows}`, `i=${imageId}`];
  if (base64.length <= chunkSize) {
    return `\x1b_G${params.join(",")};${base64}\x1b\\`;
  }
  const chunks = [];
  for (let offset = 0; offset < base64.length; offset += chunkSize) {
    const slice = base64.slice(offset, offset + chunkSize);
    const isLast = offset + chunkSize >= base64.length;
    if (offset === 0) {
      chunks.push(`\x1b_G${params.join(",")},m=1;${slice}\x1b\\`);
    } else {
      chunks.push(`\x1b_Gm=${isLast ? 0 : 1};${slice}\x1b\\`);
    }
  }
  return chunks.join("");
}

function deleteKittyImage(imageId) {
  return `\x1b_Ga=d,d=I,i=${imageId},q=2\x1b\\`;
}

// --- Text fallback & table rendering ---

function renderAsciiHeatmap(range, palette, requestedMode, termCols) {
  const days = range.days;
  const start = days[0].date;
  const end = days[days.length - 1].date;
  const gridStart = addDaysLocal(start, -mondayIndex(start));
  const gridEnd = addDaysLocal(end, 6 - mondayIndex(end));
  const weeks = Math.ceil(countDaysInclusiveLocal(gridStart, gridEnd) / 7);
  const metric = graphMetricForRange(range, requestedMode);

  const avail = Math.max(10, termCols - 5);
  const gap = weeks * 2 - 1 > avail ? 0 : 1;
  const cellW = Math.max(1, Math.min(3, Math.floor((avail + gap) / Math.max(1, weeks)) - gap));
  const block = "█".repeat(cellW);
  const gapStr = " ".repeat(gap);
  const labels = new Map([
    [0, "Mon"],
    [2, "Wed"],
    [4, "Fri"],
  ]);

  const lines = [];
  for (let row = 0; row < 7; row++) {
    let line = `${padRight(labels.get(row) ?? "", 3)} `;
    for (let w = 0; w < weeks; w++) {
      const cellDate = addDaysLocal(gridStart, w * 7 + row);
      const sep = w < weeks - 1 ? gapStr : "";
      if (cellDate < start || cellDate > end) {
        line += " ".repeat(cellW) + sep;
        continue;
      }
      const day = range.dayByKey.get(toLocalDayKey(cellDate));
      const val = day ? dayMetricValue(day, metric.kind) : 0;
      if (!day || val <= 0) {
        line += ansiFg(EMPTY_CELL, block) + sep;
        continue;
      }
      const hue = dayMixedColor(day, palette.keyColors, palette.otherColor, metric.kind);
      const t = metric.denom > 0 ? clamp01(Math.log1p(val) / metric.denom) : 0;
      line += ansiFg(mixRgb(CARD_BG, hue, 0.24 + 0.76 * t), block) + sep;
    }
    lines.push(line);
  }
  return lines;
}

function shortKeyName(k) {
  const idx = k.indexOf("/");
  return idx === -1 ? k : k.slice(idx + 1);
}

function swatchLabel(k, allOrdered) {
  const short = shortKeyName(k);
  let matches = 0;
  for (const other of allOrdered) {
    if (shortKeyName(other) === short) matches += 1;
  }
  return matches > 1 ? k : short;
}

function renderSummaryAndTable(range, days, requestedMode, harnessFilter, groupMode, palette, interactive) {
  const metric = graphMetricForRange(range, requestedMode);
  const kind = metric.kind;

  const rangeTabs = RANGE_DAYS.map((d) => {
    const label = d === 365 ? "1y" : `${d}d`;
    return d === days ? bold(`[${label}]`) : dim(` ${label} `);
  }).join(" ");

  const modeLabels = [
    ["tokens", "tok"],
    ["sessions", "sess"],
    ["messages", "msg"],
    ["cost", "cost"],
  ];
  const metricTabs = modeLabels
    .map(([m, label]) => (m === requestedMode ? bold(`[${label}]`) : dim(` ${label} `)))
    .join(" ");

  const groupTabs = GROUP_MODES.map((g) => (g === groupMode ? bold(`[by:${g}]`) : dim(`by:${g}`))).join(" ");
  const title = harnessFilter === "all" ? "Agent Usage Breakdown (all harnesses)" : `Agent Usage Breakdown (${harnessFilter})`;

  const lines = [];
  lines.push(`${bold(title)}  ${rangeTabs}  ${metricTabs}  ${groupTabs}`);
  if (interactive) {
    lines.push(dim("1-4/arrows: range | tab/m: metric | g: group (harness/model) | f: filter harness | q: quit"));
  }
  lines.push(
    `Last ${days} days: ${bold(formatCount(range.totalTokens))} tokens | ` +
      `${bold(formatCount(range.sessions))} sessions | ` +
      `${bold(formatCount(range.totalMessages))} msgs | ` +
      `${bold(formatUsd(range.totalCost))} api-eq`,
  );

  const { map: perGroup, total } = groupMapForKind(range, kind);
  const swatches = palette.orderedKeys.map(
    (k) => `${ansiFg(palette.keyColors.get(k), "●")} ${swatchLabel(k, palette.orderedKeys)}`,
  );
  if (perGroup.size > palette.orderedKeys.length) {
    swatches.push(`${ansiFg(palette.otherColor, "●")} other`);
  }
  if (swatches.length > 0) {
    lines.push(swatches.join("   "));
  }
  lines.push("");

  const rows = sortMapByValueDesc(perGroup).slice(0, 10);
  const colTitle = groupMode;
  const keyWidth = Math.min(44, Math.max(colTitle.length + 2, ...rows.map((r) => r.key.length)));

  const colHeader = (colKind, label, width) => {
    const padded = padLeft(label, width);
    return colKind === kind ? bold(padded) : padded;
  };

  lines.push(
    `  ${padRight(colTitle, keyWidth)}  ${colHeader("sessions", "sess", 7)}  ${colHeader("messages", "msgs", 8)}  ${colHeader("tokens", "tokens", 9)}  ${colHeader("cost", "api-eq", 10)}  ${padLeft("share", 6)}`,
  );
  lines.push(
    `  ${"-".repeat(keyWidth)}  ${"-".repeat(7)}  ${"-".repeat(8)}  ${"-".repeat(9)}  ${"-".repeat(10)}  ${"-".repeat(6)}`,
  );

  for (const r of rows) {
    const color = palette.keyColors.get(r.key) ?? palette.otherColor;
    const dot = ansiFg(color, "●");
    const val = perGroup.get(r.key) ?? 0;
    const sessText = padLeft(formatCount(range.groupSessions.get(r.key) ?? 0), 7);
    const msgText = padLeft(formatCount(range.groupMessages.get(r.key) ?? 0), 8);
    const tokText = padLeft(formatCount(range.groupTokens.get(r.key) ?? 0), 9);
    const rawCost = range.groupCost.get(r.key) ?? 0;
    const costText = rawCost > 0 ? padLeft(formatUsd(rawCost), 10) : dim(padLeft("$0.00", 10));
    const shareText = padLeft(total > 0 ? `${Math.round((val / total) * 100)}%` : "0%", 6);
    lines.push(
      `${dot} ${padRight(r.key.slice(0, keyWidth), keyWidth)}  ${sessText}  ${msgText}  ${tokText}  ${costText}  ${shareText}`,
    );
  }
  if (rows.length === 0) {
    lines.push(dim("  (no sessions recorded in this window)"));
  }
  return lines;
}

function renderView(ranges, rangeIdx, modeIdx, harnessFilter, groupMode, useKitty, interactive) {
  const days = RANGE_DAYS[rangeIdx];
  const mode = MODES[modeIdx];
  const range = ranges.get(days);
  const metric = graphMetricForRange(range, mode);
  const palette = choosePalette(range, metric.kind, groupMode);
  const termCols = Math.max(60, Math.min(120, process.stdout.columns || 96));

  const headerAndTable = renderSummaryAndTable(
    range,
    days,
    mode,
    harnessFilter,
    groupMode,
    palette,
    interactive,
  );
  const topCount = interactive ? 4 : 3;
  const topLines = headerAndTable.slice(0, topCount);
  const bottomLines = headerAndTable.slice(topCount);

  if (!useKitty) {
    const asciiLines = renderAsciiHeatmap(range, palette, mode, termCols);
    const all = [...topLines, "", ...asciiLines, ...bottomLines];
    return { output: `${all.join("\n")}\n`, lineCount: all.length };
  }

  const { png, widthPx, heightPx } = renderBreakdownPng(range, palette, mode);
  const cellW = 9;
  const cellH = 18;
  const maxCols = Math.max(44, Math.min(96, termCols - 2));
  const scale = Math.min(1, (maxCols * cellW) / widthPx);
  const imgCols = Math.max(20, Math.round((widthPx * scale) / cellW));
  const imgRows = Math.max(8, Math.round((heightPx * scale) / cellH));
  const kittySeq = encodeKittyPng(png, imgCols, imgRows, IMAGE_ID);

  const out = `${topLines.join("\n")}\n\n${kittySeq}\r\n${bottomLines.join("\n")}\n`;
  const lineCount = topLines.length + 1 + imgRows + bottomLines.length;
  return { output: out, lineCount, png };
}

function normalizeHarnessArg(raw) {
  const parts = raw
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      if (s === "agy" || s === "antigravity-cli") return "antigravity";
      if (s === "claude-code") return "claude";
      return s;
    });
  if (parts.length === 0 || parts.includes("all")) return "all";
  return parts.join(",");
}

function parseArgs(argv) {
  let rangeIdx = 1; // 30d
  let modeIdx = 0; // tokens
  let harnessFilter = "all";
  let groupMode = null;
  let forceProto = "auto";
  let once = false;
  let pngOut = null;
  let sessionsDir = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      console.log(
        [
          "Usage: agent-breakdown [7d|30d|90d|1y] [options]",
          "",
          "Options:",
          "  --harness <all|pi|codex|antigravity|claude|omp|opencode>  Filter harnesses (comma-separated)",
          "  -g, --group <harness|model>                               Group colors and rows (default: harness for all, model for single)",
          "  -m, --metric <tokens|sessions|messages|cost>              Initial metric (default: tokens)",
          "  --kitty                                                   Force Kitty graphics protocol output",
          "  --ascii                                                   Force ANSI block fallback",
          "  --once                                                    Print once and exit (non-interactive)",
          "  --png <file>                                              Write rendered PNG chart to file",
          "  --sessions-dir <dir>                                      Override Pi sessions directory",
        ].join("\n"),
      );
      process.exit(0);
    }
    if (arg === "7" || arg === "7d") rangeIdx = 0;
    else if (arg === "30" || arg === "30d") rangeIdx = 1;
    else if (arg === "90" || arg === "90d") rangeIdx = 2;
    else if (arg === "365" || arg === "365d" || arg === "1y") rangeIdx = 3;
    else if (arg === "--kitty") forceProto = "kitty";
    else if (arg === "--ascii") forceProto = "ascii";
    else if (arg === "--once" || arg === "--no-interactive") once = true;
    else if (arg === "--harness" && argv[i + 1]) {
      harnessFilter = normalizeHarnessArg(argv[++i]);
    } else if ((arg === "-g" || arg === "--group") && argv[i + 1]) {
      const g = argv[++i].toLowerCase();
      groupMode = g.startsWith("har") ? "harness" : "model";
    } else if ((arg === "-m" || arg === "--metric") && argv[i + 1]) {
      const m = argv[++i].toLowerCase();
      if (m.startsWith("ses")) modeIdx = 1;
      else if (m.startsWith("msg") || m.startsWith("mes")) modeIdx = 2;
      else if (m.startsWith("cost")) modeIdx = 3;
      else modeIdx = 0;
    } else if (arg === "--png" && argv[i + 1]) {
      pngOut = argv[++i];
    } else if (arg === "--sessions-dir" && argv[i + 1]) {
      sessionsDir = argv[++i];
      harnessFilter = "pi";
    }
  }

  const resolvedGroup = groupMode ?? (harnessFilter === "all" || harnessFilter.includes(",") ? "harness" : "model");
  return { rangeIdx, modeIdx, harnessFilter, groupMode: resolvedGroup, forceProto, once, pngOut, sessionsDir };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { now, sessions } = await loadAllSessions(opts.sessionsDir);

  let rangeIdx = opts.rangeIdx;
  let modeIdx = opts.modeIdx;
  let harnessFilter = opts.harnessFilter;
  let groupMode = opts.groupMode;
  let ranges = buildRanges(sessions, now, harnessFilter, groupMode);

  if (opts.pngOut) {
    const range = ranges.get(RANGE_DAYS[rangeIdx]);
    const metric = graphMetricForRange(range, MODES[modeIdx]);
    const palette = choosePalette(range, metric.kind, groupMode);
    const { png } = renderBreakdownPng(range, palette, MODES[modeIdx]);
    await fs.writeFile(opts.pngOut, png);
  }

  const useKitty = supportsKittyGraphics(opts.forceProto);
  const interactive = !opts.once && Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!interactive) {
    const { output } = renderView(ranges, rangeIdx, modeIdx, harnessFilter, groupMode, useKitty, false);
    process.stdout.write(output);
    return;
  }

  let prevLines = 0;

  const draw = () => {
    let prefix = "";
    if (prevLines > 0) {
      if (useKitty) prefix += deleteKittyImage(IMAGE_ID);
      prefix += `\x1b[${prevLines}A\r\x1b[J`;
    }
    const { output, lineCount } = renderView(
      ranges,
      rangeIdx,
      modeIdx,
      harnessFilter,
      groupMode,
      useKitty,
      true,
    );
    prevLines = lineCount;
    process.stdout.write(prefix + output);
  };

  draw();
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");

  const cleanupAndExit = () => {
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.exit(0);
  };

  process.stdin.on("data", (key) => {
    if (key === "\x03" || key === "q" || key === "Q" || key === "\x1b") {
      cleanupAndExit();
      return;
    }
    if (key === "\x1b[D" || key === "h" || key === "H") {
      rangeIdx = (rangeIdx + RANGE_DAYS.length - 1) % RANGE_DAYS.length;
      draw();
      return;
    }
    if (key === "\x1b[C" || key === "l" || key === "L") {
      rangeIdx = (rangeIdx + 1) % RANGE_DAYS.length;
      draw();
      return;
    }
    if (key === "1" || key === "2" || key === "3" || key === "4") {
      rangeIdx = Number(key) - 1;
      draw();
      return;
    }
    if (key === "\t" || key === "m" || key === "M" || key === "t" || key === "T") {
      modeIdx = (modeIdx + 1) % MODES.length;
      draw();
      return;
    }
    if (key === "\x1b[Z") {
      modeIdx = (modeIdx + MODES.length - 1) % MODES.length;
      draw();
      return;
    }
    if (key === "g" || key === "G") {
      groupMode = groupMode === "harness" ? "model" : "harness";
      ranges = buildRanges(sessions, now, harnessFilter, groupMode);
      draw();
      return;
    }
    if (key === "f" || key === "F") {
      const idx = FILTER_MODES.indexOf(harnessFilter);
      harnessFilter = FILTER_MODES[(idx + 1) % FILTER_MODES.length];
      if (harnessFilter !== "all" && groupMode === "harness") {
        groupMode = "model";
      }
      ranges = buildRanges(sessions, now, harnessFilter, groupMode);
      draw();
    }
  });
}

main().catch((err) => {
  console.error("agent-breakdown:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
