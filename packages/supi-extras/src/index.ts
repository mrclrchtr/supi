import { isAgentRunChild } from "@mrclrchtr/supi-core/session";
import aliases from "./aliases.ts";
import bashCompact from "./bash-compact.ts";
import bashTimeout from "./bash-timeout.ts";
import blockMenu from "./block-menu.ts";
import cloneSession from "./clone-session.ts";
import codemodeCompact from "./codemode-compact.ts";
import copyPrompt from "./copy-prompt.ts";
import gitEditor from "./git-editor.ts";
import herdr from "./herdr.ts";
import imagePreview from "./image-preview.ts";
import input from "./input.ts";
import promptStash from "./prompt-stash.ts";
import retiredPackages from "./retired-packages.ts";
import sessionCapabilities from "./session-capabilities.ts";
import supiFooter from "./supi-footer.ts";
import tabSpinner from "./tab-spinner.ts";
import worktreeOverlap from "./worktree-overlap.ts";

export default function (pi: Parameters<typeof tabSpinner>[0]) {
  // User-facing only: an Agent Run child that loads the session's extensions skips it.
  if (isAgentRunChild(pi)) return;
  tabSpinner(pi);
  herdr(pi);
  promptStash(pi);
  copyPrompt(pi);
  input(pi);
  cloneSession(pi);
  gitEditor(pi);
  aliases(pi);
  sessionCapabilities(pi);
  supiFooter(pi);
  bashCompact(pi);
  bashTimeout(pi);
  retiredPackages(pi);
  codemodeCompact(pi);
  blockMenu(pi);
  imagePreview(pi);
  worktreeOverlap(pi);
}
