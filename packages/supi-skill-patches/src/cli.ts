import { syncSkillMirror, validateSkillMirror } from "./skill-mirror.ts";

const command = process.argv[2];
switch (command) {
  case "sync":
    syncSkillMirror();
    break;
  case "check": {
    const errors = validateSkillMirror();
    if (errors.length > 0) throw new Error(errors.join("\n"));
    break;
  }
  default:
    throw new Error(`Expected sync or check; received ${command ?? "nothing"}`);
}
