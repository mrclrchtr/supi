import { registerBashTimeoutGuard } from "@mrclrchtr/supi-core/bash-timeout";
import type { SettingsModule } from "@mrclrchtr/supi-core/settings";
import { SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import bashTimeout from "../../src/bash-timeout.ts";

vi.mock("@mrclrchtr/supi-core/bash-timeout", () => ({
  registerBashTimeoutGuard: vi.fn(),
  BASH_TIMEOUT_DEFAULTS: { defaultTimeout: 600 },
}));

function collectModule(pi: ReturnType<typeof createPiMock>): SettingsModule | undefined {
  let captured: SettingsModule | undefined;
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, {
    add(module: SettingsModule) {
      captured = module;
    },
  });
  return captured;
}

describe("bashTimeout extension", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("registers settings and the session guard on factory call", () => {
    const pi = createPiMock();
    bashTimeout(pi as never);

    expect(collectModule(pi)).toMatchObject({ id: "bash-timeout", label: "Bash Timeout" });
    expect(registerBashTimeoutGuard).toHaveBeenCalledWith(pi, { origin: "session" });
  });
});
