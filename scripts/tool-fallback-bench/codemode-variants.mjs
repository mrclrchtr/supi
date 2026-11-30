// Variants about when the model writes a codemode script. Frozen like those in variants.mjs.

export const CODEMODE_VARIANTS = {
  // Upper bound: the user tells the model to use scripts. Shows what a script saves on a task
  // before any rule has to make the model choose it.
  "codemode-forced-v1": {
    runMessage:
      "For this task, call the other tools from codemode scripts and return only what you need, instead of calling them directly.",
  },
};
