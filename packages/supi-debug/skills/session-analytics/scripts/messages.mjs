import { entryTime, inWindow, isoTime } from "./time.mjs";
import { excerpt, head, LIMITS } from "./truncate.mjs";

/** Pi's `/skill:name args` expansion: `<skill name="…" location="…">\n…\n</skill>\n\nargs`. */
const SKILL_BLOCK = /<skill name="([^"]*)" location="[^"]*">[\s\S]*?<\/skill>/g;
/** A `read` path to a skill file; the skill name is the directory name before it. */
const SKILL_FILE = /(?:^|[\\/])([^\\/]+)[\\/]SKILL\.md$/;

function promptText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
}

/** Collapse expanded skill blocks into their names, leaving only the text the user typed. */
function splitSkills(text) {
  const skills = [...text.matchAll(SKILL_BLOCK)].map((match) => match[1]);
  return { skills, text: text.replace(SKILL_BLOCK, "").trim() };
}

/** Text and visible thinking blocks of an assistant message; redacted thinking has no text. */
function assistantBlocks(content) {
  const blocks = [];
  for (const block of content) {
    if (block?.type === "text" && typeof block.text === "string" && block.text.trim())
      blocks.push({ kind: "text", text: block.text });
    if (block?.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim())
      blocks.push({ kind: "thinking", text: block.thinking });
  }
  return blocks;
}

function skillReads(content) {
  return content.flatMap((block) => {
    if (block?.type !== "toolCall" || block.name !== "read") return [];
    const path = block.arguments?.path;
    const match = typeof path === "string" ? SKILL_FILE.exec(path) : null;
    return match ? [match[1]] : [];
  });
}

/**
 * One record per user prompt, assistant text or thinking block, and model-initiated skill load
 * (a `read` call on `<dir>/SKILL.md`). `--match` keeps only text and thinking blocks whose full
 * text matches and exports an excerpt around the first match; prompts and skill loads are
 * always exported, so the aggregation can select sessions by `skills`.
 */
export function messageExporter(config, write) {
  const all = config.match ? new RegExp(config.match.source, "g") : null;

  function record(context, ms, fields) {
    write({
      sessionId: context.sessionId,
      sessionFile: context.sessionFile,
      line: context.line,
      cwd: context.cwd,
      timestamp: isoTime(ms),
      ...fields,
    });
  }

  function addBlock(block, context, ms, model) {
    const base = { role: "assistant", kind: block.kind, model, textChars: block.text.length };
    if (!config.match) {
      record(context, ms, {
        ...base,
        text: head(block.text, LIMITS.messageHead),
        skills: [],
      });
      return;
    }
    const first = config.match.exec(block.text);
    if (!first) return;
    record(context, ms, {
      ...base,
      text: excerpt(block.text, first.index, first[0].length),
      matchCount: [...block.text.matchAll(all)].length,
      skills: [],
    });
  }

  function addPrompt(message, context, ms) {
    const { skills, text } = splitSkills(promptText(message.content));
    record(context, ms, {
      role: "user",
      kind: "prompt",
      textChars: text.length,
      text: head(text, LIMITS.prompt),
      skills,
    });
  }

  function addAssistant(message, context, ms) {
    if (!Array.isArray(message.content)) return;
    const model = typeof message.model === "string" ? message.model : null;
    for (const block of assistantBlocks(message.content)) addBlock(block, context, ms, model);
    for (const skill of skillReads(message.content))
      record(context, ms, {
        role: "assistant",
        kind: "skill",
        model,
        textChars: 0,
        text: "",
        skills: [skill],
      });
  }

  return {
    accept: (raw) => raw.includes('"role":"user"') || raw.includes('"role":"assistant"'),
    entry(entry, context) {
      const message = entry.type === "message" ? entry.message : null;
      if (message?.role !== "user" && message?.role !== "assistant") return;
      const ms = entryTime(entry, message.timestamp);
      if (!inWindow(ms, config)) return;
      if (message.role === "user") addPrompt(message, context, ms);
      else addAssistant(message, context, ms);
    },
  };
}
