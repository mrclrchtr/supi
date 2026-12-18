import { execFileSync } from "node:child_process";
import { beforeEach, expect, it, vi } from "vitest";
import { hasRemoteTag } from "../changelog-headings.mjs";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));

beforeEach(() => {
  execFileSync.mockReset();
});

it("uses the tag result after a transient connection failure", () => {
  execFileSync
    .mockImplementationOnce(() => {
      throw Object.assign(new Error(), { stderr: "Connection reset by peer" });
    })
    .mockReturnValueOnce("abc\trefs/tags/v1.0.0\n");
  expect(hasRemoteTag(["v1.0.0"])).toBe(true);
});

it.each([
  [{ code: "ETIMEDOUT" }, "timed out", 2],
  [{ stderr: "Permission denied (publickey). Connection closed" }, "authentication", 1],
  [{ stderr: "Connection refused" }, "connection", 2],
  [{ stderr: "RPC failed; curl 56 Recv failure" }, "connection", 2],
  [{ stderr: "The requested URL returned error: 500" }, "connection", 2],
  [{ stderr: "unexpected failure" }, "Git", 1],
])("blocks unverifiable tags on %j", (failure, reason, attempts) => {
  execFileSync.mockImplementation(() => {
    throw Object.assign(new Error(), failure);
  });
  expect(() => hasRemoteTag(["v1.0.0"])).toThrow(reason);
  expect(execFileSync).toHaveBeenCalledTimes(attempts);
});
