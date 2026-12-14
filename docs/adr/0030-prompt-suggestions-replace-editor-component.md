# Prompt suggestions replace the editor component

[ADR 0033](0033-shared-input-owner.md) replaces package-local editor ownership. The decision to replace rather than wrap another editor still applies.

`@mrclrchtr/supi-prompt-suggestions` installs a package-owned `GhostTextEditor` via Pi's `setEditorComponent` during each `session_start`, rather than wrapping Pi's currently configured editor component. This replacement keeps the feature boundary small: the package owns ghost-text rendering, right-arrow acceptance, dismissal behavior, history reseeding, and app-keybinding inheritance through `CustomEditor` without needing a fragile generic adapter for arbitrary custom editors.

The trade-off is editor composition: another extension that also replaces the editor may be overwritten depending on load order. That is acceptable for the current package because prompt suggestions are an optional quality-of-life feature, Pi's custom-editor composition contract is factory-based rather than decorator-based, and wrapping arbitrary editors would add complexity without an immediate requirement. If editor composition becomes a real user need, it should be redesigned explicitly rather than partially approximated.

Replacing the editor creates a fresh editor instance on reload and session replacement, so in-memory editor history is re-seeded from persisted user messages on the active session branch. Ghost text is accepted via Right Arrow (inserts text without submitting). Escape dismisses the ghost suggestion and is consumed; a later Escape after ghost text is gone reaches Pi's normal interrupt/double-escape behavior. Typing hides the suggestion until the editor is empty again. Ghost text is rendered using dim styling for visual distinction from entered text.
