---
status: accepted
---

# Package change review methods with the Review Engine

The caller should select a method without carrying its checklist. The Review Engine supplies change methods directly in the hashed Reviewer Packet, identified separately from repository evidence. The SuPi code-review skill requires these profiles rather than maintaining another copy for standalone use.

A trusted project can supply sources under the same ID while inheriting the method, or replace its instructions and references together. The session catalogue fixes which project overrides are required; a missing or invalid override cannot silently change the criteria back to package defaults. [ADR 0022](0022-resolve-review-profiles-from-the-frozen-target.md) still governs project content, and state reviews never inherit change methods.
