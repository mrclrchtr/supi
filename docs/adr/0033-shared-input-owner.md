---
status: accepted
---

# Share one Pi editor across input contributions

Pi has one custom editor slot. Instead of making either extension depend on the other or requiring a third package, `supi-core/input` owns editor installation, history, and rendering. This replaces the package-local ownership in [ADR 0030](0030-prompt-suggestions-replace-editor-component.md).

The first contributor registers the session handlers. Other contributors discover the same owner synchronously on Pi's event bus, even with separate bundled copies of core. Importing core alone does nothing. Extras supplies the frame preference and prompt suggestions supplies suggestion interactions; neither needs to know which registered first.
