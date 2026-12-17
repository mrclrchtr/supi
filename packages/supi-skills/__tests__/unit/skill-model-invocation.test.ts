import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatSkillsForPrompt, type Skill } from "@earendil-works/pi-coding-agent";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyPromptOverrides,
  persistInvocation,
  resolveInvocation,
} from "../../src/skill-model-invocation.ts";

const tempDirs: string[] = [];

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "supi-skill-model-"));
  tempDirs.push(dir);
  vi.stubEnv("PI_CODING_AGENT_DIR", join(dir, ".pi", "agent"));
  return dir;
}

function skill(disableModelInvocation = false, name = "review"): Skill {
  return {
    name,
    description: "Review code",
    filePath: `/skills/${name}/SKILL.md`,
    baseDir: `/skills/${name}`,
    sourceInfo: {
      path: `/skills/${name}/SKILL.md`,
      source: "test",
      scope: "user",
      origin: "top-level",
    },
    disableModelInvocation,
  };
}

afterEach(() => {
  resetDebugRegistry();
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("skill model invocation", () => {
  it("does not treat inherited object properties as overrides", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);

    expect(
      resolveInvocation({
        name: "constructor",
        sourceDefault: false,
        scope: "project",
        cwd,
        projectTrusted: true,
      }),
    ).toEqual({ disabled: false, source: "default" });
  });

  it("persists a __proto__ skill preference as data", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    persistInvocation({ name: "__proto__", disabled: true, scope: "global", cwd });

    expect(
      resolveInvocation({
        name: "__proto__",
        sourceDefault: false,
        scope: "global",
        cwd,
        projectTrusted: false,
      }),
    ).toEqual({ disabled: true, source: "global" });
  });

  it("resolves project then global then source preferences", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    persistInvocation({ name: "review", disabled: true, scope: "global", cwd });
    persistInvocation({ name: "review", disabled: false, scope: "project", cwd });

    expect(
      resolveInvocation({
        name: "review",
        sourceDefault: true,
        scope: "project",
        cwd,
        projectTrusted: true,
      }),
    ).toEqual({ disabled: false, source: "project" });
    expect(
      resolveInvocation({
        name: "review",
        sourceDefault: false,
        scope: "project",
        cwd,
        projectTrusted: false,
      }),
    ).toEqual({ disabled: true, source: "global" });
  });

  it("removes a globally disabled skill from Pi's generated prompt", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    const loadedSkill = skill();
    persistInvocation({ name: "review", disabled: true, scope: "global", cwd });
    const options = { cwd, skills: [loadedSkill] };
    const result = applyPromptOverrides({
      options,
      systemPrompt: `System${formatSkillsForPrompt(options.skills)}`,
      cwd,
      projectTrusted: true,
    });

    expect(result).toBeUndefined();
    expect(options.skills?.[0]?.disableModelInvocation).toBe(true);
    expect(formatSkillsForPrompt(options.skills)).toBe("");
  });

  it("updates the matching forced skills section", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    const visibleSkill = skill();
    const newlyEnabledSkill = skill(true, "implement");
    persistInvocation({ name: "implement", disabled: false, scope: "project", cwd });
    const skills = [visibleSkill, newlyEnabledSkill];
    const original = formatSkillsForPrompt(skills).trim();
    const foreignSkills = "<skills>\n<example>Keep this text</example>\n</skills>";
    const systemPrompt = `${foreignSkills}\n<skills>\n${original}\n</skills>`;
    const options = { cwd, skills, forceSystemPrompt: systemPrompt };

    expect(
      applyPromptOverrides({
        options,
        systemPrompt,
        cwd,
        projectTrusted: true,
      }),
    ).toBeUndefined();
    expect(options.forceSystemPrompt).toContain(foreignSkills);
    expect(options.forceSystemPrompt).toContain("<name>implement</name>");
    expect(formatSkillsForPrompt(options.skills)).toContain("<name>implement</name>");
  });

  it("hides session-disabled skills from normal and forced prompts", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    const visibleSkill = skill(false, "visible");
    const hiddenSkill = skill(false, "hidden");
    const skills = [visibleSkill, hiddenSkill];
    const originalSkills = formatSkillsForPrompt(skills).trim();
    const systemPrompt = `<skills>\n${originalSkills}\n</skills>`;
    const options = { cwd, skills, forceSystemPrompt: systemPrompt };

    expect(
      applyPromptOverrides({
        options,
        systemPrompt,
        cwd,
        projectTrusted: true,
        hiddenSkillNames: new Set(["hidden"]),
      }),
    ).toBeUndefined();
    expect(options.forceSystemPrompt).toContain("<name>visible</name>");
    expect(options.forceSystemPrompt).not.toContain("<name>hidden</name>");
    expect(options.skills?.map((item) => item.name)).toEqual(["visible"]);
  });

  it("updates a forced prompt that contains Pi's structured skills section", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    const loadedSkill = skill();
    persistInvocation({ name: "review", disabled: true, scope: "global", cwd });
    const skillsPrompt = formatSkillsForPrompt([loadedSkill]).trim();
    const systemPrompt = `<preamble>Custom policy</preamble>\n<skills>\n${skillsPrompt}\n</skills>`;
    const options = { cwd, skills: [loadedSkill], forceSystemPrompt: systemPrompt };

    expect(
      applyPromptOverrides({
        options,
        systemPrompt,
        cwd,
        projectTrusted: true,
      }),
    ).toBeUndefined();
    expect(options.forceSystemPrompt).toContain("Custom policy");
    expect(options.forceSystemPrompt).not.toContain("<name>review</name>");
    expect(formatSkillsForPrompt(options.skills)).toBe("");
  });

  it("records forced-prompt mismatches in the debug registry", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    const loadedSkill = skill();
    persistInvocation({ name: "review", disabled: true, scope: "global", cwd });
    configureDebugRegistry({ enabled: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    applyPromptOverrides({
      options: { cwd, skills: [loadedSkill], forceSystemPrompt: "System" },
      systemPrompt: "System",
      cwd,
      projectTrusted: true,
    });

    expect(getDebugEvents({ source: "supi-skills", category: "prompt-overrides" }).events).toEqual([
      expect.objectContaining({
        source: "supi-skills",
        level: "warning",
        category: "prompt-overrides",
        message: "Could not apply skill model-invocation overrides",
        data: expect.objectContaining({
          changedSkills: ["review"],
          forceSystemPrompt: true,
          hasSkillsSection: false,
        }),
      }),
    ]);
    expect(warn).toHaveBeenCalledWith(
      "[supi-skills] Could not apply skill model-invocation overrides",
    );
    warn.mockRestore();
  });

  it("uses bash when read is unavailable", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    const loadedSkill = skill();
    persistInvocation({ name: "review", disabled: true, scope: "global", cwd });
    const options = { cwd, skills: [loadedSkill], selectedTools: ["bash"] };

    expect(
      applyPromptOverrides({
        options,
        systemPrompt: "System",
        cwd,
        projectTrusted: true,
      }),
    ).toBeUndefined();
    expect(options.skills?.[0]?.disableModelInvocation).toBe(true);
    expect(formatSkillsForPrompt(options.skills, "bash")).toBe("");
  });

  it("does not apply overrides without a skill file tool", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    const loadedSkill = skill(true);
    persistInvocation({ name: "review", disabled: false, scope: "global", cwd });
    const options = { cwd, skills: [loadedSkill], selectedTools: ["edit"] };

    expect(
      applyPromptOverrides({
        options,
        systemPrompt: "System",
        cwd,
        projectTrusted: true,
      }),
    ).toBeUndefined();
    expect(options.skills?.[0]?.disableModelInvocation).toBe(true);
  });

  it("ignores project preferences of a project that Pi trusts only by default", () => {
    const root = tempRoot();
    const cwd = join(root, "default-trusted");
    persistInvocation({ name: "review", disabled: false, scope: "project", cwd });

    const options = { cwd, skills: [skill(true)] };
    applyPromptOverrides({ options, systemPrompt: "System", cwd, projectTrusted: true });

    expect(formatSkillsForPrompt(options.skills)).toBe("");
  });

  it("adds an author-disabled skill when a trusted project enables it", () => {
    const root = tempRoot();
    const cwd = join(root, "project");
    markSupiProjectTrusted(cwd);
    const loadedSkill = skill(true);
    persistInvocation({ name: "review", disabled: false, scope: "project", cwd });

    const options = { cwd, skills: [loadedSkill] };
    const result = applyPromptOverrides({
      options,
      systemPrompt: "System",
      cwd,
      projectTrusted: true,
    });

    expect(result).toBeUndefined();
    expect(formatSkillsForPrompt(options.skills)).toContain("<name>review</name>");
    const untrustedOptions = { cwd, skills: [loadedSkill] };
    expect(
      applyPromptOverrides({
        options: untrustedOptions,
        systemPrompt: "System",
        cwd,
        projectTrusted: false,
      }),
    ).toBeUndefined();
    expect(formatSkillsForPrompt(untrustedOptions.skills)).toBe("");
  });
});
