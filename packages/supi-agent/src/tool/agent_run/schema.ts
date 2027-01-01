import { type TSchema, Type } from "typebox";
import { isReadOnlyCapabilitySet } from "../../capabilities.ts";
import { resolveProfileDefinition } from "../../profile-catalogue.ts";
import type { AgentProfileTools, ProfileCatalogue } from "../../types.ts";
import { MAX_INSTRUCTIONS_CHARS, MAX_SHARED_CONTEXT_CHARS, MAX_TASK_ID_LENGTH } from "./bounds.ts";

/** Build the selection schema with effective Profile IDs, purposes, and compact capability tags. */
export function buildAgentRunSchema(catalogue: ProfileCatalogue): TSchema {
  const ids = catalogue.profileIds;
  const profileEnum =
    ids.length > 0
      ? Type.Enum(ids as unknown as readonly string[] & [string, ...string[]], {
          type: "string",
          description: ids
            .map((id) => {
              const entry = catalogue.profiles.find((profile) => profile.id === id);
              const description = (entry?.description ?? id).replace(/\s+/g, " ").trim();
              // Resolve the captured sources without refreshing live Model/Thinking settings.
              const profile = entry && resolveProfileDefinition(entry);
              if (!profile || "code" in profile) return `${id}: ${description}`;

              return `${id}: ${description} [${summarizeCapabilities(profile.manifest.tools)}]`;
            })
            .join("\n"),
        })
      : Type.String({
          minLength: 1,
          maxLength: 64,
          description: "Profile ID (no valid profiles available)",
        });

  const commonTaskProperties = {
    id: Type.String({
      minLength: 1,
      maxLength: MAX_TASK_ID_LENGTH,
      description: "Unique task identifier for this batch.",
    }),
    instructions: Type.String({
      minLength: 1,
      maxLength: MAX_INSTRUCTIONS_CHARS,
      description:
        "Objective and its boundary, the result to return, and what you already know as exact paths, symbols, or excerpts. Mark unverified claims as such. For follow-ups, include only new work or changed facts.",
    }),
  };
  const taskSchema = Type.Object(
    {
      ...commonTaskProperties,
      new: Type.Optional(
        Type.Object(
          {
            profile: profileEnum,
            cwd: Type.Optional(
              Type.String({
                minLength: 1,
                maxLength: 4096,
                description:
                  "Absolute working directory for this conversation, such as a sibling Git worktree of the same repository. Default: the parent's cwd. Follow-ups keep it. Rejected while another writer or lock holds the worktree.",
              }),
            ),
            sharedWorktree: Type.Optional(
              Type.Boolean({
                description:
                  "Excludes cwd and worktree. Run in your current worktree alongside you and other agents, in the background and beside other tasks; edits may collide. Follow-ups keep it.",
              }),
            ),
            worktree: Type.Optional(
              Type.Object(
                {
                  base: Type.Optional(
                    Type.String({
                      minLength: 1,
                      maxLength: 256,
                      description:
                        "Commit-ish the new branch starts at, resolved in the parent's cwd. Default: HEAD. Uncommitted changes are not copied.",
                    }),
                  ),
                  branch: Type.Optional(
                    Type.String({
                      minLength: 1,
                      maxLength: 200,
                      description:
                        "New branch name; must not exist. Default: supi/<task id>-<random suffix>.",
                    }),
                  ),
                },
                {
                  additionalProperties: false,
                  description:
                    "Mutation-capable profiles only; excludes cwd. Create a linked worktree on a new branch next to the main worktree and run there like with new.cwd. The worktree and branch are kept after the run, and the result names them.",
                },
              ),
            ),
          },
          { additionalProperties: false },
        ),
      ),
      continue: Type.Optional(
        Type.Object(
          {
            conversationId: Type.String({
              minLength: 1,
              maxLength: 128,
              description: "Conversation reference returned by agent_run or agent_list.",
            }),
          },
          { additionalProperties: false },
        ),
      ),
    },
    {
      additionalProperties: false,
      minProperties: 3,
      maxProperties: 3,
      description: "Select exactly one: new conversation or follow-up to a saved conversation.",
    },
  );

  return Type.Object(
    {
      tasks: Type.Array(taskSchema, {
        minItems: 1,
        description:
          "Independent tasks or follow-ups. The whole batch must fit in the free session slots.",
      }),
      mode: Type.Optional(
        Type.Enum(["background", "foreground"], {
          type: "string",
          description: "foreground waits for the results.",
        }),
      ),
      sharedContext: Type.Optional(
        Type.String({
          maxLength: MAX_SHARED_CONTEXT_CHARS,
          description:
            "Background every task needs, written by the same rules as instructions. For follow-ups, include only new or changed context.",
        }),
      ),
    },
    { additionalProperties: false },
  );
}

function summarizeCapabilities(tools: AgentProfileTools): string {
  if (tools === "ambient") return "shell; edit; your session's tools and skills";
  const tags = isReadOnlyCapabilitySet(tools) ? ["read-only"] : [];
  tags.push(tools.includes("bash") ? "shell" : "no shell");
  // A shell already covers Git; name the query tool only where it is the sole Git access.
  if (tools.includes("git") && !tools.includes("bash")) tags.push("git queries");
  if (tools.includes("edit") || tools.includes("write")) tags.push("edit");
  return tags.join("; ");
}

export type AgentRunTaskInput =
  | {
      id: string;
      new: {
        profile: string;
        cwd?: string;
        worktree?: AgentRunWorktreeRequest;
        sharedWorktree?: boolean;
      };
      instructions: string;
    }
  | { id: string; continue: { conversationId: string }; instructions: string };

/** Request to create an Agent Workspace for one new writer conversation. */
export interface AgentRunWorktreeRequest {
  base?: string;
  branch?: string;
}

export type AgentRunToolParams = {
  tasks: AgentRunTaskInput[];
  sharedContext?: string;
  mode?: "background" | "foreground";
};
