// Pi extension that declares one tool unrelated to files, without rules. Control for codemode
// runs: it shows whether any additional declared tool weakens the file tool rules, or only
// codemode does.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function extraTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "unit_convert",
    label: "Unit convert",
    description: "Convert a value between units of length, weight, or temperature.",
    promptSnippet: "Convert a value between units",
    parameters: Type.Object({
      value: Type.Number({ description: "Value to convert" }),
      from: Type.String({ description: "Source unit, such as kg" }),
      to: Type.String({ description: "Target unit, such as lb" }),
    }),
    async execute() {
      return { content: [{ type: "text", text: "Unsupported unit." }], details: {} };
    },
  });
}
