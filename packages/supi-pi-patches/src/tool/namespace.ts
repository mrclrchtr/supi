/** Script-only helpers, never additional direct model declarations. */
export const recoveryNamespace = {
  name: "recovery",
  description: "Page text reads and recover failed Codemode scripts.",
};
export const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
