import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  type FooterContribution,
  type FooterRenderContext,
  footerContributions,
} from "@mrclrchtr/supi-core/footer-registry";

const BACKEND = "https://chatgpt.com/backend-api";
const CACHE_MS = 60_000;
const clockOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
const todayClock = new Intl.DateTimeFormat(undefined, clockOptions);
const laterClock = new Intl.DateTimeFormat(undefined, { ...clockOptions, weekday: "short" });

interface QuotaWindow {
  label: string;
  used: number;
  reset: number;
}

interface RateLimit {
  primary_window?: unknown;
  secondary_window?: unknown;
}

/** Window duration, not position, identifies weekly-only plans. */
function parseWindow(raw: unknown): QuotaWindow[] {
  if (!raw || typeof raw !== "object") return [];
  const {
    used_percent: used,
    limit_window_seconds: seconds,
    reset_at,
  } = raw as Record<string, unknown>;
  const label = seconds === 18000 ? "5h" : seconds === 604800 ? "7d" : undefined;
  if (!label || typeof used !== "number" || !Number.isFinite(used) || typeof reset_at !== "number")
    return [];
  const reset = reset_at * 1000;
  if (!Number.isFinite(new Date(reset).getTime())) return [];
  return [{ label, used: Math.max(0, Math.min(100, used)), reset }];
}

/** Use the same workspace claim as Pi's Codex provider. Never forward custom headers or follow redirects. */
async function readQuota(
  ctx: ExtensionContext,
  model: NonNullable<ExtensionContext["model"]>,
  signal: AbortSignal,
) {
  const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
  if (!auth.ok || !auth.apiKey || signal.aborted) return [];
  const payload = auth.apiKey.split(".")[1];
  if (!payload) return [];
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  const account = claims?.["https://api.openai.com/auth"]?.chatgpt_account_id;
  if (typeof account !== "string" || !account) return [];
  const response = await fetch(`${BACKEND}/wham/usage`, {
    headers: { authorization: `Bearer ${auth.apiKey}`, "chatgpt-account-id": account },
    signal,
    redirect: "error",
  });
  if (!response.ok) return [];
  const data = (await response.json()) as {
    rate_limit?: RateLimit;
    additional_rate_limits?: Record<string, { limit_name?: string; rate_limit?: RateLimit }>;
  };
  const limits = model.id.includes("spark")
    ? Object.values(data.additional_rate_limits ?? {}).find(
        (entry) => entry.limit_name === "GPT-5.3-Codex-Spark",
      )?.rate_limit
    : data.rate_limit;
  return [limits?.primary_window, limits?.secondary_window].flatMap(parseWindow);
}

function formatQuota(windows: QuotaWindow[], { style, glyphMode }: FooterRenderContext) {
  const now = new Date();
  const active = windows.filter((w) => w.reset > now.getTime());
  if (!active.length) return "";
  const parts = active.map(({ label, used }) => {
    const alert = used >= 90 ? "error" : used >= 75 ? "warning" : undefined;
    const cells = Math.max(used > 0 ? 1 : 0, Math.round(used / 20));
    const bar =
      glyphMode === "ascii"
        ? ""
        : `${style(alert ?? "accent", "▰".repeat(cells))}${style("dim", "▱".repeat(5 - cells))} `;
    return style("muted", `${label} `) + bar + style(alert ?? "muted", `${Math.round(used)}%`);
  });
  const reset = new Date(active.reduce((a, b) => (a.used >= b.used ? a : b)).reset);
  const clock = (reset.toDateString() === now.toDateString() ? todayClock : laterClock).format(
    reset,
  );
  const icon = glyphMode === "ascii" ? "reset" : glyphMode === "nerd" ? "\u{F051F}" : "↻";
  parts.push(style("muted", `${icon} ${clock}`));
  return parts.join(style("dim", " · "));
}

/** Refresh only on activity. A superseded request must not republish another model's quota. */
export function createCodexFooter(redraw: () => void) {
  let windows: QuotaWindow[] = [];
  let request: AbortController | undefined;
  let nextRefresh = 0;
  const contribution: FooterContribution = {
    key: "supi-codex-usage",
    placement: "stats-end",
    render: (ctx) => (ctx ? formatQuota(windows, ctx) : ""),
  };

  function clear() {
    request?.abort();
    request = undefined;
    windows = [];
    nextRefresh = 0;
    footerContributions.unregisterIfCurrent(contribution);
  }

  function refresh(ctx: ExtensionContext, model = ctx.model) {
    if (
      ctx.mode !== "tui" ||
      model?.provider !== "openai-codex" ||
      model.baseUrl !== BACKEND ||
      !ctx.modelRegistry.isUsingOAuth(model)
    ) {
      clear();
      return;
    }
    if (Date.now() < nextRefresh) return;
    nextRefresh = Date.now() + CACHE_MS;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    footerContributions.register(contribution);
    void readQuota(ctx, model, signal)
      .catch(() => [])
      .then((result) => {
        if (request !== controller) return;
        request = undefined;
        windows = signal.aborted ? [] : result;
        redraw();
      });
  }

  return { refresh, clear };
}
