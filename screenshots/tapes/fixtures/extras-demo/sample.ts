// Deterministic mock for isolated screenshot recordings. It never contacts a
// provider or reads credentials: it answers the Codex quota request used by the
// footer and announces two background Agent Runs for the Herdr sidebar.
interface ModelRegistryMock {
  isUsingOAuth: () => boolean;
  getApiKeyAndHeaders: () => Promise<{ ok: true; apiKey: string }>;
}

interface ExtensionContextMock {
  modelRegistry: ModelRegistryMock;
}

interface EventsMock {
  emit: (name: string, data: unknown) => void;
}

interface ExtensionApiMock {
  events: EventsMock;
  on: (event: string, handler: (event: unknown, ctx: ExtensionContextMock) => void) => void;
}

const DEMO_TOKEN = `example.${Buffer.from(
  JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "demo" } }),
).toString("base64url")}.demo`;

export default function mockProvider(pi: ExtensionApiMock): void {
  pi.on("session_start", (_event, ctx) => {
    ctx.modelRegistry.isUsingOAuth = () => true;
    ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true, apiKey: DEMO_TOKEN });

    const resetAt = (month: number, day: number) =>
      Math.floor(new Date(2099, month, day, 22, 34, 0, 0).getTime() / 1000);
    const fetchMock = async (): Promise<Response> =>
      Response.json({
        rate_limit: {
          primary_window: {
            limit_window_seconds: 18000,
            used_percent: 62,
            reset_at: resetAt(11, 16),
          },
          secondary_window: {
            limit_window_seconds: 604800,
            used_percent: 38,
            reset_at: resetAt(11, 20),
          },
        },
      });
    (globalThis as { fetch: typeof fetch }).fetch = fetchMock as typeof fetch;

    setTimeout(() => pi.events.emit("supi:agent-runs:working", { working: 2 }), 1800);
  });
}
