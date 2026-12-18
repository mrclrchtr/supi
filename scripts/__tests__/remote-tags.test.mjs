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
  [{ code: "ETIMEDOUT" }, 2],
  [{ stderr: "Permission denied (publickey). Connection closed" }, 1],
  [{ stderr: "Connection refused" }, 2],
  [{ stderr: "RPC failed; curl 56 Recv failure" }, 2],
  [{ stderr: "The requested URL returned error: 500" }, 2],
  [{ stderr: "unexpected failure" }, 1],
])("blocks unverifiable tags on %j", (failure, attempts) => {
  execFileSync.mockImplementation(() => {
    throw Object.assign(new Error(), failure);
  });
  expect(() => hasRemoteTag(["v1.0.0"])).toThrow();
  expect(execFileSync).toHaveBeenCalledTimes(attempts);
});
