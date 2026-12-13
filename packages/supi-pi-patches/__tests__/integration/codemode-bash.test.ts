import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { expect, it } from "vitest";
import extension from "../../src/extension.ts";

it("reports silent exits and rejections once without exposing filtered Bash output", async () => {
  const offline = await createOfflineSession({ extensionFactories: [extension, extension] });
  try {
    const result = await offline.runScript(`
      const results = await Promise.allSettled([
        tools.bash({ command: "echo sibling" }),
        tools.bash({ command: "exit 7" }),
        tools.bash({}),
        tools.bash({ command: "printf hidden | grep -q missing" }),
        tools.bash({ command: "echo private; exit 9" }),
      ]);
      text(results[0].value.output);
      if (results[3].value.exit_code === 1) text("no match");
    `);
    expect(result.isError).toBe(false);
    const output = result.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("\n");
    expect(output).toContain("sibling");
    expect(output).toContain("no match");
    expect(output).not.toMatch(/hidden|private|#1/);
    expect(output.match(/#\d+: (?:exit code \d+|rejected)/g)).toEqual([
      "#2: exit code 7",
      "#3: rejected",
      "#4: exit code 1",
      "#5: exit code 9",
    ]);
  } finally {
    await offline.dispose();
  }
});
