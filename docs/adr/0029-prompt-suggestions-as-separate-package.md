# Prompt suggestions as a separate package

Prompt suggestion behavior will live in a new `@mrclrchtr/supi-prompt-suggestions` package rather than in `supi-extras`. The feature shares the editor with the input frame ([ADR 0033](0033-shared-input-owner.md)) but has its own async suggestion lifecycle, settings, and tests, so a dedicated package gives it a clear boundary while keeping `supi-extras` focused on small quality-of-life utilities.
