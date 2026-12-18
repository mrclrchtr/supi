import { expect, it } from "vitest";
import { runGitWithInput } from "../../src/git-command.ts";

it("preserves Git's exit code when Git exits before reading stdin", async () => {
  // Exceed the pipe buffer so the write is still pending when Git rejects the missing revision.
  const input = "x".repeat(4 * 1024 * 1024);
  await expect(
    runGitWithInput(process.cwd(), ["rev-parse", "--verify"], input),
  ).rejects.toMatchObject({
    code: 128,
  });
});
