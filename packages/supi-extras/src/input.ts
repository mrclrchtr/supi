import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  defineSupiConfigSection,
  loadSupiConfig,
  UNTRUSTED_SUPI_PROJECT,
} from "@mrclrchtr/supi-core/config";
import { registerInputFrame } from "@mrclrchtr/supi-core/input";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";

const defaults = { frame: false };
const inputConfig = defineSupiConfigSection({
  section: "input",
  defaults,
  trustExemptKeys: ["frame"],
});

/** Contribute the frame preference without taking over Pi's editor. */
export default function input(pi: ExtensionAPI, homeDir?: string): void {
  const readFrame = ({ cwd }: { cwd: string }) =>
    loadSupiConfig(inputConfig, cwd, UNTRUSTED_SUPI_PROJECT, { homeDir }).frame === true;
  const setFrame = registerInputFrame(pi, readFrame);

  registerSettings(
    pi,
    defineConfigSettings({
      id: "input",
      homeDir,
      label: "Input",
      section: "input",
      defaults,
      fields: [
        {
          kind: "boolean",
          key: "frame",
          label: "Frame",
          description: "Show a rounded frame and colored π prompt in the main editor.",
        },
      ],
      afterPersist: (change) => setFrame(readFrame(change)),
    }),
  );
}
