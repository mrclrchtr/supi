/** Shown when a script looks up the batch helper. */
export const description =
  "Run independent Bash commands in parallel. Pass strings or {command, timeout?, label?} (timeout in seconds). Results keep input order and exit_code, including nonzero exits. Default compact previews: 500 UTF-16 units on success, 2000 otherwise. Use full to filter longer results inside the script. Check clipped, truncated and full_output_error before treating output as complete. Read full_output_path when available. Never batch dependent commands.";
