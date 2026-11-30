// Variants about when the model writes a codemode script. Frozen like those in variants.mjs.

export const CODEMODE_VARIANTS = {
  // Upper bound: the user tells the model to use scripts. Shows what a script saves on a task
  // before any rule has to make the model choose it.
  "codemode-forced-v1": {
    runMessage:
      "For this task, call the other tools from codemode scripts and return only what you need, instead of calling them directly.",
  },
  // A rule for the moment the runs under Pi's rule lose money: they call the list tool directly
  // and fetch the same list again in the script.
  "codemode-one-script-v1": {
    toolGuidelines: {
      codemode: [
        "When a task needs the same tool many times, make every call, also the first, in one codemode script and return only what answers the question.",
      ],
    },
  },
};
