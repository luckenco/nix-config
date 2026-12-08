#!/usr/bin/env node
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";

const SESSION_ROOT = path.join(os.homedir(), ".pi", "agent", "sessions");
const RANGE_DAYS = [7, 30, 90, 365];
const MAX_RANGE_DAYS = 365;
const MODES = ["sessions", "messages", "tokens", "cost"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const IMAGE_ID = 0x504942; // "PIB"

const CARD_BG = { r: 20, g: 23, b: 29 };
const CARD_BORDER = { r: 42, g: 48, b: 60 };
const EMPTY_CELL = { r: 30, g: 36, b: 46 };
const LABEL_RGB = { r: 139, g: 148, b: 158 };
const OTHER_RGB = { r: 145, g: 152, b: 161 };

const PALETTE = [
  { r: 64, g: 196, b: 99 },
  { r: 47, g: 129, b: 247 },
  { r: 163, g: 113, b: 247 },
  { r: 255, g: 159, b: 10 },
  { r: 244, g: 67, b: 54 },
];

// 5x7 uppercase bitmap font for axis labels inside the PNG card.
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
  return n.toLocaleString("en-US");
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
  return `${p}/${m}`;
}

function parseSessionStartFromFilename(name) {
  const m = name.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z_/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  if (!Number.isFinite(d.getTime())) return null;
  return d;
}

function firstNumber(...values) {
  for (const value of values) {
    if (typeof value !== "number" && typeof value !== "string") continue;
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

function extractProviderModelAndUsage(obj) {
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

function entryDate(obj, fallback) {
  const msg = isRecord(obj.message) ? obj.message : null;
  for (const value of [msg?.timestamp, obj.timestamp]) {
    if (typeof value !== "number" && typeof value !== "string") continue;
    const d = new Date(value);
    if (Number.isFinite(d.getTime())) return d;
  }
  return fallback;
}

function extractCostTotal(usage) {
  if (!usage) return 0;
  const costObj = isRecord(usage.cost) ? usage.cost : null;
  return firstNumber(usage.cost, costObj?.total);
}

function extractTokensTotal(usage) {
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

function subagentResults(obj) {
  const msg = isRecord(obj.message) ? obj.message : null;
  if (!msg || msg.role !== "toolResult" || msg.toolName !== "subagent") return null;
  if (!isRecord(msg.details)) return [];
  return recordList(msg.details, "results");
}

function usageTotals(entries) {
  let tokens = 0;
  let cost = 0;
  for (const entry of entries) {
    const { usage } = extractProviderModelAndUsage(entry);
    tokens += extractTokensTotal(usage);
    cost += extractCostTotal(usage);
  }
  return { tokens, cost };
}

async function walkSessionFiles(root, startCutoffLocal) {
  const out = [];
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
      if (!ent.isFile() || !ent.name.endsWith(".jsonl")) continue;
      try {
        const st = await fs.stat(fullPath);
        if (localMidnight(new Date(st.mtimeMs)) >= startCutoffLocal) {
          out.push(fullPath);
        }
      } catch {
        // Ignore unreadable or removed files.
      }
    }
  }
  return out;
}

async function parseSessionFile(filePath, seenEntries) {
  let startedAt = parseSessionStartFromFilename(path.basename(filePath));
  let currentModel = null;
  const modelsUsed = new Set();
  const activityByDay = new Map();

  function daySlot(obj, fallback) {
    const d = entryDate(obj, fallback ?? startedAt);
    if (!d) return null;
    const key = toLocalDayKey(d);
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

  function addUsage(mk, tokenCount, cost, slot) {
    if (!slot) return;
    slot.tokens += tokenCount;
    slot.totalCost += cost;
    slot.tokensByModel.set(mk, (slot.tokensByModel.get(mk) ?? 0) + tokenCount);
    slot.costByModel.set(mk, (slot.costByModel.get(mk) ?? 0) + cost);
  }

  function recordUsage(obj, fallbackModel, fallbackDate) {
    const { provider, model, modelId, usage } = extractProviderModelAndUsage(obj);
    if (!usage) return;
    const mk = modelKeyFromParts(provider, model ?? modelId) ?? fallbackModel ?? currentModel ?? "unknown";
    modelsUsed.add(mk);
    addUsage(mk, extractTokensTotal(usage), extractCostTotal(usage), daySlot(obj, fallbackDate));
  }

  function recordMessage(obj, fallbackModel, includeUsage, fallbackDate) {
    const { provider, model, modelId, usage } = extractProviderModelAndUsage(obj);
    const mk =
      modelKeyFromParts(provider, model) ??
      modelKeyFromParts(provider, modelId) ??
      fallbackModel ??
      currentModel ??
      "unknown";
    modelsUsed.add(mk);
    const slot = daySlot(obj, fallbackDate);
    if (slot) {
      slot.messages += 1;
      slot.messagesByModel.set(mk, (slot.messagesByModel.get(mk) ?? 0) + 1);
    }
    if (includeUsage) {
      addUsage(mk, extractTokensTotal(usage), extractCostTotal(usage), slot);
    }
  }

  const stream = createReadStream(filePath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(obj)) continue;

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
        const identity = `${obj.id}/${obj.timestamp}`;
        if (seenEntries.has(identity)) continue;
        seenEntries.add(identity);
      }

      if (obj.type !== "message") {
        recordUsage(obj);
        continue;
      }

      const children = subagentResults(obj);
      if (children === null) {
        recordMessage(obj, null, true);
        continue;
      }

      recordMessage(obj, null, false);
      const fallbackDate = entryDate(obj, startedAt) ?? undefined;
      let childTokens = 0;
      let childCost = 0;
      for (const child of children) {
        const { provider, model, modelId, usage } = extractProviderModelAndUsage(child);
        const mk = modelKeyFromParts(provider, model ?? modelId) ?? "subagent/unknown";
        const messages = recordList(child, "messages");
        const entries = recordList(child, "usageEntries");
        for (const msg of messages) recordMessage(msg, mk, true, fallbackDate);
        for (const entry of entries) recordUsage(entry, mk, fallbackDate);
        const detailed = usageTotals([...messages, ...entries]);
        const missingTokens = Math.max(0, extractTokensTotal(usage) - detailed.tokens);
        const missingCost = Math.max(0, extractCostTotal(usage) - detailed.cost);
        if (missingTokens > 0 || missingCost > 1e-12) {
          modelsUsed.add(mk);
          addUsage(mk, missingTokens, missingCost, daySlot(child, fallbackDate));
        }
        childTokens += detailed.tokens + missingTokens;
        childCost += detailed.cost + missingCost;
      }

      const { usage: aggregate } = extractProviderModelAndUsage(obj);
      const missingTokens = Math.max(0, extractTokensTotal(aggregate) - childTokens);
      const missingCost = Math.max(0, extractCostTotal(aggregate) - childCost);
      if (missingTokens > 0 || missingCost > 1e-12) {
        modelsUsed.add("subagent/unknown");
        addUsage("subagent/unknown", missingTokens, missingCost, daySlot(obj));
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  if (!startedAt) return null;
  return {
    dayKeyLocal: toLocalDayKey(startedAt),
    activityByDay,
    modelsUsed,
  };
}

function buildRangeAgg(days, now) {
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
      costByModel: new Map(),
      sessionsByModel: new Map(),
      messagesByModel: new Map(),
      tokensByModel: new Map(),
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
    modelCost: new Map(),
    modelSessions: new Map(),
    modelMessages: new Map(),
    modelTokens: new Map(),
  };
}

function addSessionToRange(range, session) {
  const startDay = range.dayByKey.get(session.dayKeyLocal);
  if (startDay) {
    range.sessions += 1;
    startDay.sessions += 1;
    for (const mk of session.modelsUsed) {
      startDay.sessionsByModel.set(mk, (startDay.sessionsByModel.get(mk) ?? 0) + 1);
      range.modelSessions.set(mk, (range.modelSessions.get(mk) ?? 0) + 1);
    }
  }

  for (const [key, activity] of session.activityByDay) {
    const day = range.dayByKey.get(key);
    if (!day) continue;
    range.totalMessages += activity.messages;
    range.totalTokens += activity.tokens;
    range.totalCost += activity.totalCost;
    day.messages += activity.messages;
    day.tokens += activity.tokens;
    day.totalCost += activity.totalCost;

    for (const [mk, n] of activity.messagesByModel) {
      day.messagesByModel.set(mk, (day.messagesByModel.get(mk) ?? 0) + n);
      range.modelMessages.set(mk, (range.modelMessages.get(mk) ?? 0) + n);
    }
    for (const [mk, n] of activity.tokensByModel) {
      day.tokensByModel.set(mk, (day.tokensByModel.get(mk) ?? 0) + n);
      range.modelTokens.set(mk, (range.modelTokens.get(mk) ?? 0) + n);
    }
    for (const [mk, cost] of activity.costByModel) {
      day.costByModel.set(mk, (day.costByModel.get(mk) ?? 0) + cost);
      range.modelCost.set(mk, (range.modelCost.get(mk) ?? 0) + cost);
    }
  }
}

async function computeBreakdown(sessionRoot) {
  const now = new Date();
  const ranges = new Map();
  for (const d of RANGE_DAYS) ranges.set(d, buildRangeAgg(d, now));
  const start = ranges.get(MAX_RANGE_DAYS).days[0].date;
  const files = await walkSessionFiles(sessionRoot, start);
  const seenEntries = new Set();
  for (const filePath of files) {
    const session = await parseSessionFile(filePath, seenEntries);
    if (!session) continue;
    for (const range of ranges.values()) addSessionToRange(range, session);
  }
  return ranges;
}

function sortMapByValueDesc(map) {
  return [...map.entries()].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value);
}

function choosePalette(range, kind, topN = 5) {
  const { map: popularity } = modelMapForKind(range, kind);
  const orderedModels = sortMapByValueDesc(popularity).slice(0, topN).map((x) => x.key);
  const modelColors = new Map();
  for (let i = 0; i < orderedModels.length; i++) {
    modelColors.set(orderedModels[i], PALETTE[i % PALETTE.length]);
  }
  return { modelColors, otherColor: OTHER_RGB, orderedModels };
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

function modelMapForKind(range, kind) {
  if (kind === "cost") return { map: range.modelCost, total: range.totalCost };
  if (kind === "tokens") return { map: range.modelTokens, total: range.totalTokens };
  if (kind === "messages") return { map: range.modelMessages, total: range.totalMessages };
  return { map: range.modelSessions, total: range.sessions };
}

function dayMixedColor(day, modelColors, otherColor, kind) {
  let map = day.sessionsByModel;
  if (kind === "messages" && day.messages > 0) map = day.messagesByModel;
  if (kind === "tokens") {
    if (day.messages > 0) map = day.messagesByModel;
    if (day.tokens > 0) map = day.tokensByModel;
  }
  if (kind === "cost" && day.totalCost > 0) map = day.costByModel;

  const parts = [];
  let otherWeight = 0;
  for (const [mk, w] of map.entries()) {
    const c = modelColors.get(mk);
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
    raw[rowStart] = 0; // filter: None
    Buffer.from(canvas.data.buffer, y * stride, stride).copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(canvas.width, 0);
  ihdr.writeUInt32BE(canvas.height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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
  const calendarX = gridX;
  const gridY = padTop + monthHeaderH;
  const radius = Math.max(3, Math.round(cell * 0.24));

  // Weekday labels (MON, WED, FRI).
  const rowLabels = [
    [0, "MON"],
    [2, "WED"],
    [4, "FRI"],
  ];
  for (const [row, text] of rowLabels) {
    const ly = gridY + row * (cell + gap) + Math.max(0, Math.floor((cell - 14) / 2));
    drawBitmapText(canvas, text, padX, ly, 2, LABEL_RGB);
  }

  // Month labels above week columns where the month changes.
  let lastMonth = -1;
  let lastLabelEndPx = -999;
  const maxMonthX = gridX + gridW - 34;
  for (let w = 0; w < weeks; w++) {
    let labelDate = addDaysLocal(gridStart, w * 7);
    if (labelDate < start) labelDate = start;
    if (labelDate > end) continue;
    const month = labelDate.getMonth();
    const wx = Math.min(maxMonthX, calendarX + w * (cell + gap));
    if (month !== lastMonth && wx >= lastLabelEndPx + 10) {
      drawBitmapText(canvas, MONTHS[month], wx, padTop, 2, LABEL_RGB);
      lastLabelEndPx = wx + 34;
      lastMonth = month;
    }
  }

  // Calendar rounded cells + per-week totals for sparkline bars.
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
      const hue = dayMixedColor(day, palette.modelColors, palette.otherColor, metric.kind);
      const t = metric.denom > 0 ? clamp01(Math.log1p(val) / metric.denom) : 0;
      const intensity = 0.24 + 0.76 * t;
      fillRoundedRect(canvas, cx, cy, cell, cell, radius, mixRgb(CARD_BG, hue, intensity));
      weekVal += val;
      weekColorParts.push({ color: hue, weight: val });
    }
    weekTotals.push({ value: weekVal, color: weightedMix(weekColorParts) });
  }

  // Daily (<=90d) or weekly (365d) volume sparkbars directly below the calendar.
  const sparkY = gridY + gridH + sparkGapTop;
  fillRoundedRect(canvas, gridX, sparkY, gridW, sparkH, 5, { r: 16, g: 19, b: 24 });
  const bars =
    days.length <= 90
      ? days.map((d) => ({
          value: dayMetricValue(d, metric.kind),
          color: dayMixedColor(d, palette.modelColors, palette.otherColor, metric.kind),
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

  // Stacked horizontal model-share bar along the bottom of the card.
  const shareY = sparkY + sparkH + shareGapTop;
  fillRoundedRect(canvas, gridX, shareY, gridW, shareH, 6, EMPTY_CELL);
  const { map: perModel, total: modelTotal } = modelMapForKind(range, metric.kind);
  if (modelTotal > 0) {
    const segments = [];
    let covered = 0;
    for (const mk of palette.orderedModels) {
      const val = perModel.get(mk) ?? 0;
      if (val <= 0) continue;
      covered += val;
      segments.push({ value: val, color: palette.modelColors.get(mk) ?? OTHER_RGB });
    }
    const rest = Math.max(0, modelTotal - covered);
    if (rest > 0) segments.push({ value: rest, color: palette.otherColor });

    let sx = gridX;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const isLast = i === segments.length - 1;
      const sw = isLast ? gridX + gridW - sx : Math.max(3, Math.round((seg.value / modelTotal) * gridW));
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
      const hue = dayMixedColor(day, palette.modelColors, palette.otherColor, metric.kind);
      const t = metric.denom > 0 ? clamp01(Math.log1p(val) / metric.denom) : 0;
      line += ansiFg(mixRgb(CARD_BG, hue, 0.24 + 0.76 * t), block) + sep;
    }
    lines.push(line);
  }
  return lines;
}

function shortModelName(mk) {
  const idx = mk.indexOf("/");
  return idx === -1 ? mk : mk.slice(idx + 1);
}

function swatchLabel(mk, allOrdered) {
  const short = shortModelName(mk);
  let matches = 0;
  for (const other of allOrdered) {
    if (shortModelName(other) === short) matches += 1;
  }
  return matches > 1 ? mk : short;
}

function renderSummaryAndTable(range, days, requestedMode, palette, interactive) {
  const metric = graphMetricForRange(range, requestedMode);
  const kind = metric.kind;

  const rangeTabs = RANGE_DAYS.map((d) => {
    const label = d === 365 ? "1y" : `${d}d`;
    return d === days ? bold(`[${label}]`) : dim(` ${label} `);
  }).join(" ");

  const modeLabels = [
    ["sessions", "sess"],
    ["messages", "msg"],
    ["tokens", "tok"],
    ["cost", "cost"],
  ];
  const metricTabs = modeLabels
    .map(([m, label]) => (m === requestedMode ? bold(`[${label}]`) : dim(` ${label} `)))
    .join(" ");

  const lines = [];
  lines.push(`${bold("Pi Session Breakdown")}  ${rangeTabs}   ${metricTabs}`);
  if (interactive) {
    lines.push(dim("1-4 or left/right: range | tab/m: metric | q: quit"));
  }
  lines.push(
    `Last ${days} days: ${bold(formatCount(range.sessions))} sessions | ` +
      `${bold(formatCount(range.totalMessages))} msgs | ` +
      `${bold(formatCount(range.totalTokens))} tokens | ` +
      `${bold(formatUsd(range.totalCost))} recorded-equivalent`,
  );

  const swatches = palette.orderedModels.map(
    (mk) => `${ansiFg(palette.modelColors.get(mk), "●")} ${swatchLabel(mk, palette.orderedModels)}`,
  );
  if (range.modelSessions.size > palette.orderedModels.length) {
    swatches.push(`${ansiFg(palette.otherColor, "●")} other`);
  }
  if (swatches.length > 0) {
    lines.push(swatches.join("   "));
  }
  lines.push("");

  const { map: perModel, total } = modelMapForKind(range, kind);
  const rows = sortMapByValueDesc(perModel).slice(0, 8);
  const modelWidth = Math.min(44, Math.max(5, ...rows.map((r) => r.key.length)));

  const colHeader = (colKind, title, width) => {
    const padded = padLeft(title, width);
    return colKind === kind ? bold(padded) : padded;
  };

  lines.push(
    `  ${padRight("model", modelWidth)}  ${colHeader("sessions", "sess", 6)}  ${colHeader("messages", "msgs", 8)}  ${colHeader("tokens", "tokens", 9)}  ${colHeader("cost", "cost", 10)}  ${padLeft("share", 6)}`,
  );
  lines.push(
    `  ${"-".repeat(modelWidth)}  ${"-".repeat(6)}  ${"-".repeat(8)}  ${"-".repeat(9)}  ${"-".repeat(10)}  ${"-".repeat(6)}`,
  );

  for (const r of rows) {
    const color = palette.modelColors.get(r.key) ?? palette.otherColor;
    const dot = ansiFg(color, "●");
    const val = perModel.get(r.key) ?? 0;
    const sessText = padLeft(formatCount(range.modelSessions.get(r.key) ?? 0), 6);
    const msgText = padLeft(formatCount(range.modelMessages.get(r.key) ?? 0), 8);
    const tokText = padLeft(formatCount(range.modelTokens.get(r.key) ?? 0), 9);
    const costText = padLeft(formatUsd(range.modelCost.get(r.key) ?? 0), 10);
    const shareText = padLeft(total > 0 ? `${Math.round((val / total) * 100)}%` : "0%", 6);
    lines.push(
      `${dot} ${padRight(r.key.slice(0, modelWidth), modelWidth)}  ${sessText}  ${msgText}  ${tokText}  ${costText}  ${shareText}`,
    );
  }
  if (rows.length === 0) {
    lines.push(dim("  (no sessions recorded in this window)"));
  }
  return lines;
}

function renderView(ranges, rangeIdx, modeIdx, useKitty, interactive) {
  const days = RANGE_DAYS[rangeIdx];
  const mode = MODES[modeIdx];
  const range = ranges.get(days);
  const metric = graphMetricForRange(range, mode);
  const palette = choosePalette(range, metric.kind);
  const termCols = Math.max(60, Math.min(120, process.stdout.columns || 96));

  const headerAndTable = renderSummaryAndTable(range, days, mode, palette, interactive);
  const topLines = headerAndTable.slice(0, interactive ? 4 : 3);
  const bottomLines = headerAndTable.slice(interactive ? 4 : 3);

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

  // Without C=1, Kitty/Ghostty/Rex advances the cursor below the placed image rows;
  // follow with `\r\n` so subsequent table lines start cleanly at column 0 below the card.
  const out = `${topLines.join("\n")}\n\n${kittySeq}\r\n${bottomLines.join("\n")}\n`;
  const lineCount = topLines.length + 1 + imgRows + bottomLines.length;
  return { output: out, lineCount, png };
}

function parseArgs(argv) {
  let rangeIdx = 1; // 30d
  let modeIdx = 0; // sessions
  let forceProto = "auto";
  let once = false;
  let pngOut = null;
  let sessionRoot = SESSION_ROOT;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      console.log(
        [
          "Usage: pi-breakdown [7d|30d|90d|1y] [options]",
          "",
          "Options:",
          "  -m, --metric <sessions|messages|tokens|cost>  Initial metric (default: sessions)",
          "  --kitty                                       Force Kitty graphics protocol output",
          "  --ascii                                       Force ANSI block fallback",
          "  --once                                        Print once and exit (non-interactive)",
          "  --png <file>                                  Write rendered PNG chart to file",
          "  --sessions-dir <dir>                          Override ~/.pi/agent/sessions path",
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
    else if ((arg === "-m" || arg === "--metric") && argv[i + 1]) {
      const m = argv[++i].toLowerCase();
      if (m.startsWith("tok")) modeIdx = 2;
      else if (m.startsWith("cost")) modeIdx = 3;
      else if (m.startsWith("msg") || m.startsWith("mes")) modeIdx = 1;
      else modeIdx = 0;
    } else if (arg === "--png" && argv[i + 1]) {
      pngOut = argv[++i];
    } else if (arg === "--sessions-dir" && argv[i + 1]) {
      sessionRoot = argv[++i];
    }
  }

  return { rangeIdx, modeIdx, forceProto, once, pngOut, sessionRoot };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ranges = await computeBreakdown(opts.sessionRoot);

  if (opts.pngOut) {
    const range = ranges.get(RANGE_DAYS[opts.rangeIdx]);
    const metric = graphMetricForRange(range, MODES[opts.modeIdx]);
    const palette = choosePalette(range, metric.kind);
    const { png } = renderBreakdownPng(range, palette, MODES[opts.modeIdx]);
    await fs.writeFile(opts.pngOut, png);
  }

  const useKitty = supportsKittyGraphics(opts.forceProto);
  const interactive = !opts.once && Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!interactive) {
    const { output } = renderView(ranges, opts.rangeIdx, opts.modeIdx, useKitty, false);
    process.stdout.write(output);
    return;
  }

  let rangeIdx = opts.rangeIdx;
  let modeIdx = opts.modeIdx;
  let prevLines = 0;

  const draw = () => {
    let prefix = "";
    if (prevLines > 0) {
      if (useKitty) prefix += deleteKittyImage(IMAGE_ID);
      prefix += `\x1b[${prevLines}A\r\x1b[J`;
    }
    const { output, lineCount } = renderView(ranges, rangeIdx, modeIdx, useKitty, true);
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
    }
  });
}

main().catch((err) => {
  console.error("pi-breakdown:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
