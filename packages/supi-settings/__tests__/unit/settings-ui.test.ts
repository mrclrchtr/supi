import { describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", async () => {
  const actual = await vi.importActual<typeof import("@earendil-works/pi-coding-agent")>(
    "@earendil-works/pi-coding-agent",
  );
  return {
    ...actual,
    getSettingsListTheme: () => ({}),
  };
});

import {
  type BoolField,
  registerSettings,
  type ScopedFieldValue,
  type SettingsModule,
} from "@mrclrchtr/supi-core/settings";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import {
  createInputSubmenu,
  createModelPickerSubmenu,
  openSettingsOverlay,
} from "../../src/api.ts";

const booleanField: BoolField = { kind: "boolean", key: "enabled", label: "Enable" };

function makeModuleRow(): ScopedFieldValue {
  return {
    field: booleanField,
    displayValue: "on (default)",
    editValue: "on",
    source: "default",
  };
}

function makeModule(overrides: Partial<SettingsModule> = {}): SettingsModule {
  return {
    id: "test",
    label: "Test",
    read: async () => ({ rows: [makeModuleRow()] }),
    apply: vi.fn(async () => ({})),
    ...overrides,
  };
}

/** A Pi mock whose extensions contributed `modules` through the settings registry. */
function makePi(modules: SettingsModule[]) {
  const pi = createPiMock();
  for (const module of modules) registerSettings(pi, module);
  return pi;
}

function makeTheme() {
  return {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  };
}

describe("createInputSubmenu", () => {
  it("calls done with the input value on Enter", () => {
    const done = vi.fn();
    const submenu = createInputSubmenu("hello", "Test Label", done);

    submenu.handleInput("\r");

    expect(done).toHaveBeenCalledWith("hello");
  });

  it("calls done without value on Escape", () => {
    const done = vi.fn();
    const submenu = createInputSubmenu("hello", "Test Label", done);

    submenu.handleInput("\u001b");

    expect(done).toHaveBeenCalledWith();
  });

  it("delegates text input then confirms with updated value", () => {
    const done = vi.fn();
    const submenu = createInputSubmenu("", "Label", done);

    submenu.handleInput("x");
    submenu.handleInput("\r");

    expect(done).toHaveBeenCalledWith("x");
  });

  it("renders label and hint lines", () => {
    const submenu = createInputSubmenu("val", "My Label", vi.fn());

    const lines = submenu.render(80);
    expect(lines[0]).toContain("My Label");
    expect(lines[lines.length - 1]).toContain("enter confirm");
  });
});

describe("createModelPickerSubmenu", () => {
  it("keeps an unavailable configured model selected instead of disabling it on Enter", () => {
    const done = vi.fn();
    const submenu = createModelPickerSubmenu("missing/reviewer", done);
    expect(submenu.render(80).join("\n")).toContain("unavailable");
    submenu.handleInput("\r");
    expect(done).toHaveBeenCalledWith("missing/reviewer");
  });

  it("keeps disabled as the default first choice", () => {
    const done = vi.fn();
    const submenu = createModelPickerSubmenu("disabled", done);

    submenu.handleInput("\r");

    expect(done).toHaveBeenCalledWith("disabled");
  });

  it("supports host-owned choices without offering disabled", () => {
    const done = vi.fn();
    const submenu = createModelPickerSubmenu("current", done, undefined, {
      includeDisabled: false,
      staticOptions: [
        {
          value: "current",
          label: "current session model",
          description: "Use the active session model",
        },
      ],
    });

    expect(submenu.render(80).join("\n")).toContain("current session model");
    expect(submenu.render(80).join("\n")).not.toContain("disabled");
    submenu.handleInput("\r");

    expect(done).toHaveBeenCalledWith("current");
  });

  it("keeps only the first static option for each persisted value", () => {
    const done = vi.fn();
    const submenu = createModelPickerSubmenu("disabled", done, undefined, {
      staticOptions: [
        { value: "current", label: "first current" },
        { value: "current", label: "duplicate current" },
        { value: "disabled", label: "host disabled" },
      ],
    });

    const rendered = submenu.render(80).join("\n");
    expect(rendered).toContain("first current");
    expect(rendered).not.toContain("duplicate current");
    expect(rendered).toContain("host disabled");
    expect(rendered).not.toContain("No model selected");
    submenu.handleInput("\r");

    expect(done).toHaveBeenCalledWith("disabled");
  });
});

describe("openSettingsOverlay", () => {
  it("notifies when no settings are contributed", async () => {
    const notify = vi.fn();
    const custom = vi.fn();
    const pi = makePi([]);

    await openSettingsOverlay(pi, { cwd: "/tmp", ui: { notify, custom } } as never);

    expect(notify).toHaveBeenCalledWith("No settings registered by SuPi extensions", "info");
    expect(custom).not.toHaveBeenCalled();
  });

  it("renders Skills after all other settings modules", async () => {
    const pi = makePi([
      makeModule({ id: "skills", label: "Skills" }),
      makeModule({ id: "other", label: "Other" }),
    ]);
    let component: { render(width: number): string[] } | undefined;
    const custom = vi.fn((factory: (...args: unknown[]) => unknown) => {
      component = factory(
        { requestRender: vi.fn() },
        makeTheme(),
        undefined,
        vi.fn(),
      ) as typeof component;
      return Promise.resolve();
    });

    await openSettingsOverlay(pi, {
      cwd: "/tmp",
      ui: { custom, notify: vi.fn() },
    } as never);

    const lines = component?.render(80) ?? [];
    const rendered = lines.join("\n");
    const titleLine = lines.find((line) => line.includes("SuPi Settings"));
    expect(titleLine?.startsWith(" SuPi Settings")).toBe(true);
    expect(titleLine?.startsWith("  SuPi Settings")).toBe(false);
    expect(rendered.indexOf("Other")).toBeLessThan(rendered.indexOf("Skills"));
  });

  it("starts in project scope and reloads settings on Tab", async () => {
    const readScopes: Array<"project" | "global"> = [];
    const pi = makePi([
      makeModule({
        read: async ({ scope }) => {
          readScopes.push(scope);
          return {
            rows: [
              {
                field: booleanField,
                displayValue: "on (default)",
                editValue: "on",
                source: "default",
              } satisfies ScopedFieldValue,
            ],
          };
        },
      }),
    ]);

    let component: { handleInput?: (data: string) => boolean } | undefined;
    const requestRender = vi.fn();
    const custom = vi.fn((factory: (...args: unknown[]) => unknown) => {
      component = factory({ requestRender }, makeTheme(), undefined, vi.fn()) as {
        handleInput?: (data: string) => boolean;
      };
      return Promise.resolve();
    });

    await openSettingsOverlay(pi, {
      cwd: "/tmp",
      ui: { custom, notify: vi.fn() },
    } as never);

    expect(custom).toHaveBeenCalledOnce();
    expect(readScopes).toEqual(["project"]);
    expect(component?.handleInput?.("\t")).toBe(true);
    await vi.waitFor(() => {
      expect(readScopes).toEqual(["project", "global"]);
      expect(requestRender).toHaveBeenCalled();
    });
  });

  it("keeps Tab in an open setting menu", async () => {
    const readScopes: Array<"project" | "global"> = [];
    const pi = makePi([
      makeModule({
        read: async ({ scope }) => {
          readScopes.push(scope);
          return { rows: [makeModuleRow()] };
        },
      }),
    ]);
    let component: { handleInput?: (data: string) => boolean } | undefined;
    const custom = vi.fn((factory: (...args: unknown[]) => unknown) => {
      component = factory(
        { requestRender: vi.fn() },
        makeTheme(),
        undefined,
        vi.fn(),
      ) as typeof component;
      return Promise.resolve();
    });

    await openSettingsOverlay(pi, {
      cwd: "/tmp",
      ui: { custom, notify: vi.fn() },
    } as never);
    component?.handleInput?.("\r");
    component?.handleInput?.("\t");

    expect(readScopes).toEqual(["project"]);
  });

  it("delegates Escape to close", async () => {
    const pi = makePi([makeModule()]);
    let component: { handleInput?: (data: string) => boolean } | undefined;
    const done = vi.fn();
    const custom = vi.fn((factory: (...args: unknown[]) => unknown) => {
      component = factory({ requestRender: vi.fn() }, makeTheme(), undefined, done) as {
        handleInput?: (data: string) => boolean;
      };
      return Promise.resolve();
    });

    await openSettingsOverlay(pi, {
      cwd: "/tmp",
      ui: { custom, notify: vi.fn() },
    } as never);

    expect(component?.handleInput?.("\u001b")).toBe(true);
    expect(done).toHaveBeenCalled();
  });

  it("renders duplicate contribution warnings in the overlay status line", async () => {
    const pi = makePi([makeModule({ label: "First" }), makeModule({ label: "Second" })]);
    let _component: { render(width: number): string[] } | undefined;
    const custom = vi.fn((factory: (...args: unknown[]) => unknown) => {
      _component = factory({ requestRender: vi.fn() }, makeTheme(), undefined, vi.fn()) as {
        render(width: number): string[];
      };
      return Promise.resolve();
    });

    await openSettingsOverlay(pi, {
      cwd: "/tmp",
      ui: { custom, notify: vi.fn() },
    } as never);

    expect(custom).toHaveBeenCalledOnce();
  });

  it("renders the config path without a reload notice until a change requires reload", async () => {
    const pi = makePi([makeModule()]);
    let component: { render(width: number): string[] } | undefined;
    const custom = vi.fn((factory: (...args: unknown[]) => unknown) => {
      component = factory({ requestRender: vi.fn() }, makeTheme(), undefined, vi.fn()) as {
        render(width: number): string[];
      };
      return Promise.resolve();
    });

    await openSettingsOverlay(pi, {
      cwd: "/tmp",
      ui: { custom, notify: vi.fn() },
    } as never);

    const rendered = component?.render(80).join("\n") ?? "";
    expect(rendered).toContain("Config: /tmp/.pi/supi/config.json");
    expect(rendered).not.toContain("Reload");
  });

  describe("reload offer on close", () => {
    /**
     * Open the overlay over a stateful boolean setting, press Space `toggles` times,
     * then close it. Each apply flips the stored value and returns `applyResult`.
     */
    async function toggleAndClose(
      applyResult: Awaited<ReturnType<SettingsModule["apply"]>>,
      { confirm, reload }: { confirm: () => Promise<boolean>; reload: () => Promise<void> },
      toggles = 1,
    ) {
      let value = "on";
      const apply = vi.fn(async () => {
        value = value === "on" ? "off" : "on";
        return applyResult;
      });
      const read = async () => ({
        rows: [{ ...makeModuleRow(), editValue: value, displayValue: `state-${value}` }],
      });
      const pi = makePi([makeModule({ apply, read })]);
      const notify = vi.fn();
      let rendered = "";
      const custom = vi.fn(async (factory: (...args: unknown[]) => unknown) => {
        const component = factory({ requestRender: vi.fn() }, makeTheme(), undefined, vi.fn()) as {
          handleInput(data: string): boolean;
          render(width: number): string[];
        };
        for (let count = 1; count <= toggles; count++) {
          component.handleInput(" ");
          await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(count));
          // Wait until the list has refreshed and accepts the next action.
          await vi.waitFor(() =>
            expect(component.render(120).join("\n")).toContain(`state-${value}`),
          );
        }
        rendered = component.render(120).join("\n");
      });

      await openSettingsOverlay(pi, {
        cwd: "/tmp",
        ui: { custom, notify, confirm },
        reload,
      } as never);
      return { notify, rendered };
    }

    it("reloads after the user confirms", async () => {
      const confirm = vi.fn(async () => true);
      const reload = vi.fn(async () => {});
      const { notify, rendered } = await toggleAndClose(
        { reloadRequired: true },
        { confirm, reload },
      );

      expect(rendered).toContain("Reload pending");
      expect(confirm).toHaveBeenCalledOnce();
      expect(reload).toHaveBeenCalledOnce();
      expect(notify).not.toHaveBeenCalled();
    });

    it("leaves a /reload hint when the user declines", async () => {
      const reload = vi.fn(async () => {});
      const { notify } = await toggleAndClose(
        { reloadRequired: true },
        { confirm: vi.fn(async () => false), reload },
      );

      expect(reload).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledWith(expect.stringContaining("/reload"), "info");
    });

    it("does not ask after a reload-requiring change is set back before closing", async () => {
      const confirm = vi.fn(async () => true);
      const reload = vi.fn(async () => {});
      const { rendered } = await toggleAndClose({ reloadRequired: true }, { confirm, reload }, 2);

      expect(rendered).not.toContain("Reload pending");
      expect(confirm).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });

    it("does not ask when no change requires reload", async () => {
      const confirm = vi.fn(async () => true);
      const reload = vi.fn(async () => {});
      await toggleAndClose({}, { confirm, reload });

      expect(confirm).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });
  });
});
