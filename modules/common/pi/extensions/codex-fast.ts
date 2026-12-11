import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  clampThinkingLevel,
  InMemoryCredentialStore,
  type Api,
  type ApiStreamOptions,
  type Model,
} from "@earendil-works/pi-ai";
import {
  type ExtensionAPI,
  type ExtensionContext,
  getAgentDir,
  ModelRuntime,
} from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "codex-fast";

export function supportsFast(model: Model<Api> | undefined): model is Model<"openai-responses"> {
  return (
    model?.provider === "openai" &&
    model.api === "openai-responses" &&
    model.baseUrl === "https://api.openai.com/v1"
  );
}

function wantsPriority(
  model: Model<Api>,
  apiKey: string | undefined,
): model is Model<"openai-responses"> {
  // Match Pi's OpenAI Responses detection of Sign in with ChatGPT tokens.
  return supportsFast(model) && apiKey !== undefined && !apiKey.startsWith("sk-");
}

const configPath = (agentDir: string) => join(agentDir, "extensions", "codex-fast.json");

export function loadFastMode(agentDir: string): boolean {
  try {
    const parsed: unknown = JSON.parse(readFileSync(configPath(agentDir), "utf8"));
    if (typeof parsed !== "object" || parsed === null) return false;
    return (parsed as { enabled?: unknown }).enabled === true;
  } catch {
    return false;
  }
}

function saveFastMode(agentDir: string, enabled: boolean): void {
  const path = configPath(agentDir);
  mkdirSync(join(agentDir, "extensions"), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;

  try {
    writeFileSync(temp, `${JSON.stringify({ enabled }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export default async function codexFast(pi: ExtensionAPI, agentDir = getAgentDir()) {
  const runtime = await ModelRuntime.create({
    modelsPath: null,
    credentials: new InMemoryCredentialStore(),
    refreshOnCreate: false,
  });

  const provider = runtime.getProvider("openai");
  if (!provider) throw new Error("OpenAI provider is unavailable");
  let enabled = loadFastMode(agentDir);

  const syncStatus = (ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    const active = enabled && supportsFast(ctx.model) && ctx.modelRegistry.isUsingOAuth(ctx.model);
    const status = active ? ctx.ui.theme.fg("accent", "⚡ Fast") : undefined;
    ctx.ui.setStatus(STATUS_KEY, status);
  };

  pi.registerProvider({
    ...provider,
    stream(model, context, options) {
      if (!enabled || !wantsPriority(model, options?.apiKey)) {
        return provider.stream(model, context, options);
      }
      const fastOptions = options as ApiStreamOptions<"openai-responses"> | undefined;
      return provider.stream<"openai-responses">(model, context, {
        ...fastOptions,
        serviceTier: "priority",
      });
    },
    streamSimple(model, context, options) {
      if (!enabled || !wantsPriority(model, options?.apiKey)) {
        return provider.streamSimple(model, context, options);
      }
      if (!options?.apiKey) throw new Error(`No API key for provider: ${model.provider}`);
      const effort = options.reasoning ? clampThinkingLevel(model, options.reasoning) : undefined;
      return provider.stream<"openai-responses">(model, context, {
        ...options,
        reasoningEffort: effort === "off" ? undefined : effort,
        serviceTier: "priority",
      });
    },
  });

  pi.on("session_start", (_event, ctx) => syncStatus(ctx));
  pi.on("model_select", (_event, ctx) => syncStatus(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    pi.unregisterProvider("openai");
    ctx.ui.setStatus(STATUS_KEY, undefined);
  });

  pi.registerCommand("fast", {
    description: "Request OpenAI subscription priority service (increased usage); toggle or on/off",
    handler: async (args, ctx) => {
      const action = args.trim().toLowerCase();
      if (action !== "" && action !== "on" && action !== "off") {
        ctx.ui.notify("Usage: /fast [on|off]", "warning");
        return;
      }

      const next = action === "on" || (action === "" && !enabled);
      try {
        saveFastMode(agentDir, next);
      } catch (error) {
        ctx.ui.notify(`Could not save Fast Mode: ${String(error)}`, "error");
        return;
      }

      enabled = next;
      syncStatus(ctx);
      ctx.ui.notify(`Fast Mode ${enabled ? "enabled" : "disabled"}`, "info");
    },
  });
}
