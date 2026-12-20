<div align="center">
  <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-processes/assets/social-preview.png" alt="SuPi Processes" width="100%">
</div>

# @mrclrchtr/supi-processes — Internal background Bash tests

This private workspace package is loaded only by offline Pi tests.

Live snapshots reach the model through `process_result` and its own `tool_result` hooks. Bash’s final `tool_result` filters cannot redact earlier snapshots. After settlement, use only the filtered Bash result, never a previous snapshot or a spill path from Bash details.
