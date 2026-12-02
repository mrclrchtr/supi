import * as path from "node:path";
import { createEvidenceList } from "../../analysis/evidence.ts";
import type { ProjectDeclaration } from "../../analysis/workspace/types.ts";
import type { WorkspaceOrientationFacts } from "../../session/orientation/workspace-context.ts";
import type { OrientationItem, OrientationSectionData } from "../../session/orientation-types.ts";
import { code, plain, sourcePath } from "./workspace-format.ts";
import { projectObservations } from "./workspace-observations.ts";
import { projectListSection } from "./workspace-projects.ts";

/**
 * Workspace Overview presentation (#722): a topology map of directory sizes and project
 * declarations. Root files and extension counts stay in workspace Orientation and the capture,
 * because one `ls` or focused call recovers them and they change no first-turn decision.
 */
export function overviewSections(
  facts: WorkspaceOrientationFacts,
  directories: readonly { path: string; entryCount: number }[],
  limit: number,
  descriptions: boolean,
): OrientationSectionData[] {
  // Empty sections carry no navigation fact; the inventory note already states the counts.
  const sections: OrientationSectionData[] = [];
  if (directories.length > 0) sections.push(overviewDirectories(directories, limit));
  if (projectObservations(facts).nested.length > 0)
    sections.push(overviewProjects(facts, limit, descriptions));
  return sections;
}

function overviewDirectories(
  directories: readonly { path: string; entryCount: number }[],
  limit: number,
): OrientationSectionData {
  const evidence = createEvidenceList({
    key: "workspace.directories",
    items: directories,
    maxResults: limit,
  });
  return {
    key: "workspace.directories",
    title: "Directories (entries at all depths)",
    status: "complete",
    reason: null,
    confidence: "unavailable",
    provenance: [{ source: "filesystem", detail: "included paths" }],
    evidenceLists: [evidence.metadata],
    tableEvidenceKey: "workspace.directories",
    items: [
      {
        kind: "paragraph",
        text:
          evidence.items.map((entry) => `${code(entry.path)} ${entry.entryCount}`).join(" · ") ||
          "No entries shown.",
      },
    ],
  };
}

/**
 * List every declaration except those nested inside a member of a root-declared workspace,
 * such as test fixtures in a package; those collapse to per-kind counts under their member.
 * Selection rests on parsed membership declarations and path containment, never on directory
 * names (ADR 0003). A separate project beside the workspace, such as a Python service in a
 * Node monorepo, stays listed.
 */
function overviewProjects(
  facts: WorkspaceOrientationFacts,
  limit: number,
  descriptions: boolean,
): OrientationSectionData {
  const { nested } = projectObservations(facts);
  const members = nested.filter(isRootWorkspaceMember);
  const container = (project: ProjectDeclaration) =>
    isRootWorkspaceMember(project)
      ? undefined
      : members.find((member) => inside(project.directory, member.directory));
  const listed = nested.filter((project) => !container(project));
  const selected = listed.slice(0, limit);
  const items: OrientationItem[] = [];
  for (const group of groupDeclarations(selected)) {
    if (items.length > 0) items.push({ kind: "blank" });
    items.push(...groupItems(group, facts, descriptions));
  }
  for (const text of collapsedLines(nested, container, facts, limit)) {
    if (items.length > 0) items.push({ kind: "blank" });
    items.push({ kind: "paragraph", text });
  }
  const section = projectListSection("workspace.projects", "Project declarations", {
    totalCount: nested.length,
    shownCount: selected.length,
    items,
    detail: "parsed project metadata",
  });
  return { ...section, tableEvidenceKey: section.key };
}

/**
 * One count line per containing member, bounded by `limit` like the listed rows so the budget
 * loop can shrink it; remaining members fold into one aggregate line.
 */
function collapsedLines(
  nested: readonly ProjectDeclaration[],
  container: (project: ProjectDeclaration) => ProjectDeclaration | undefined,
  facts: WorkspaceOrientationFacts,
  limit: number,
): string[] {
  const byMember = new Map<ProjectDeclaration, ProjectDeclaration[]>();
  for (const project of nested) {
    const member = container(project);
    if (member) byMember.set(member, [...(byMember.get(member) ?? []), project]);
  }
  const groups = [...byMember];
  const lines = groups
    .slice(0, limit)
    .map(
      ([member, projects]) =>
        `Not listed: ${countText(projects, "nested declaration")} inside ${code(sourcePath(facts, member.directory))} (${kindCounts(projects)}).`,
    );
  const rest = groups.slice(limit);
  if (rest.length > 0) {
    const projects = rest.flatMap(([, entries]) => entries);
    lines.push(
      `Not listed: ${countText(projects, "nested declaration")} inside ${rest.length} other workspace member${rest.length === 1 ? "" : "s"} (${kindCounts(projects)}).`,
    );
  }
  return lines;
}

function countText(projects: readonly ProjectDeclaration[], noun: string): string {
  return `${projects.length} ${noun}${projects.length === 1 ? "" : "s"}`;
}

function kindCounts(projects: readonly ProjectDeclaration[]): string {
  const kinds = new Map<string, number>();
  for (const project of projects) kinds.set(project.kind, (kinds.get(project.kind) ?? 0) + 1);
  return [...kinds].map(([kind, count]) => `${kind} ${count}`).join(", ");
}

function isRootWorkspaceMember(project: ProjectDeclaration): boolean {
  return project.memberships.some((membership) => !membership.manifestPath.includes("/"));
}

/** Strict containment of root-relative POSIX directories. */
function inside(directory: string, parent: string): boolean {
  return directory.startsWith(`${parent}/`);
}

interface DeclarationGroup {
  readonly kind: ProjectDeclaration["kind"];
  /** Manifest-relative identity source, such as `package.json#name`. */
  readonly identity: string;
  /** Root workspace fields that declared membership, such as `pnpm-workspace.yaml#packages`. */
  readonly membership: readonly string[];
  readonly projects: ProjectDeclaration[];
}

function groupDeclarations(projects: readonly ProjectDeclaration[]): DeclarationGroup[] {
  const groups = new Map<string, DeclarationGroup>();
  for (const project of projects) {
    const manifest = path.posix.relative(project.directory, project.manifestPath);
    const identity = `${manifest}${project.nameField ? `#${project.nameField}` : ""}`;
    const membership = [
      ...new Set(
        project.memberships
          .filter((entry) => !entry.manifestPath.includes("/"))
          .map((entry) => `${entry.manifestPath}#${entry.field}`),
      ),
    ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const key = JSON.stringify([project.kind, identity, membership]);
    let group = groups.get(key);
    if (!group) {
      group = { kind: project.kind, identity, membership, projects: [] };
      groups.set(key, group);
    }
    group.projects.push(project);
  }
  return [...groups.values()];
}

function groupItems(
  group: DeclarationGroup,
  facts: WorkspaceOrientationFacts,
  descriptions: boolean,
): OrientationItem[] {
  const count = group.projects.length;
  const membership = group.membership.length
    ? `, workspace members via ${group.membership.map(code).join(", ")}`
    : "";
  const lead = `${count} ${group.kind} declaration${count === 1 ? "" : "s"}${membership}; identity: ${code(group.identity)} in each directory`;
  const withDescriptions =
    descriptions && group.projects.some((project) => project.description !== null);
  // Descriptions keep their source field (ADR 0003): once per group when all share it.
  const descriptionFields = new Set(
    group.projects.flatMap((project) =>
      project.description && project.descriptionField
        ? [
            `${path.posix.relative(project.directory, project.manifestPath)}#${project.descriptionField}`,
          ]
        : [],
    ),
  );
  const sharedDescription = descriptionFields.size === 1 ? [...descriptionFields][0] : null;
  const pattern = withDescriptions ? null : namePattern(group.projects, facts);
  if (pattern) {
    return [
      {
        kind: "paragraph",
        text: `${lead}. Each ${code(`${pattern.parent}<dir>`)} is named ${code(`${pattern.prefix}<dir>`)}:`,
      },
      { kind: "paragraph", text: `${pattern.dirs.map(code).join(", ")}.` },
    ];
  }
  return [
    {
      kind: "paragraph",
      text: `${lead}${withDescriptions && sharedDescription ? `; description: ${code(sharedDescription)}` : ""}.`,
    },
    {
      kind: "table",
      headers: ["Name", "Path", ...(withDescriptions ? ["Declared description"] : [])],
      rows: group.projects.map((project) => [
        code(project.name ?? "Unnamed declaration"),
        code(sourcePath(facts, project.directory)),
        ...(withDescriptions ? [descriptionCell(project, facts, sharedDescription)] : []),
      ]),
    },
  ];
}

function descriptionCell(
  project: ProjectDeclaration,
  facts: WorkspaceOrientationFacts,
  shared: string | null,
): string {
  if (!project.description) return "—";
  if (shared) return plain(project.description);
  return `${plain(project.description)} (${code(`${sourcePath(facts, project.manifestPath)}#${project.descriptionField}`)})`;
}

/**
 * One exact pattern for groups where every name is a shared prefix plus its directory basename
 * under one parent. Any mismatch keeps the per-row table, so no name or path is approximated.
 */
function namePattern(
  projects: readonly ProjectDeclaration[],
  facts: WorkspaceOrientationFacts,
): { parent: string; prefix: string; dirs: string[] } | null {
  if (projects.length < 2) return null;
  let parent: string | null = null;
  let prefix: string | null = null;
  const dirs: string[] = [];
  for (const project of projects) {
    const display = sourcePath(facts, project.directory);
    const base = path.posix.basename(display);
    const dir = display.slice(0, display.length - base.length);
    const name = project.name;
    if (!name || !dir || !name.endsWith(base) || /[|`\s\p{Cc}\p{Cf}]/u.test(name + display))
      return null;
    const namePrefix = name.slice(0, name.length - base.length);
    if ((parent !== null && parent !== dir) || (prefix !== null && prefix !== namePrefix))
      return null;
    parent = dir;
    prefix = namePrefix;
    dirs.push(base);
  }
  return parent === null || prefix === null ? null : { parent, prefix, dirs };
}
