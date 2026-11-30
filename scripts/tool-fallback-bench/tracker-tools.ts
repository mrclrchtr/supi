// Pi extension with two tools of an issue tracker, backed by generated data (tracker-data.mjs).
// It stands for tools that bash cannot replace, such as those of an MCP server: a question that
// needs many issues costs one direct call per issue, or one codemode script.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  issueDetail,
  KIND_ISSUES,
  KIND_ISSUES_LARGE,
  kindDetail,
  listEntry,
  REAL_ISSUES,
  realDetail,
  realEntry,
  TRACKER_ISSUES,
} from "./tracker-data.mjs";

// A task selects another data set through its `env`; the name says nothing about the task.
const DATA = process.env.TFB_DATA ?? "1";
type Issue = { number: number; state: string };
const SETS: Record<string, [Issue[], (issue: never) => unknown, (issue: never) => unknown]> = {
  "1": [TRACKER_ISSUES, listEntry, issueDetail],
  "2": [KIND_ISSUES, listEntry, kindDetail],
  "3": [KIND_ISSUES_LARGE, listEntry, kindDetail],
  "4": [REAL_ISSUES, realEntry, realDetail],
};
const [ISSUES, entry, detail] = SETS[DATA] ?? SETS["1"];

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  details: {},
});

export default function trackerTools(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "issue_list",
    label: "Issue list",
    description:
      "List the issues of this repository's tracker as a JSON array of { number, title, state, labels }.",
    promptSnippet: "List the issues of the tracker",
    parameters: Type.Object({
      state: Type.Optional(
        Type.Union([Type.Literal("open"), Type.Literal("closed"), Type.Literal("all")], {
          description: "Default: all",
        }),
      ),
    }),
    async execute(_id, params) {
      const state = params.state ?? "all";
      const issues = ISSUES.filter((issue) => state === "all" || issue.state === state);
      return text(issues.map((issue) => entry(issue as never)));
    },
  });

  pi.registerTool({
    name: "issue_get",
    label: "Issue get",
    description:
      "Get one issue as JSON: { number, title, state, labels, author, body, comments: [{ author, body }] }.",
    promptSnippet: "Get one issue of the tracker with body and comments",
    parameters: Type.Object({ number: Type.Number({ description: "Issue number" }) }),
    async execute(_id, params) {
      const issue = ISSUES.find((candidate) => candidate.number === params.number);
      if (!issue) throw new Error(`No issue ${params.number}.`);
      return text(detail(issue as never));
    },
  });
}
