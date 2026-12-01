# supi-extras

Miscellaneous Pi session improvements and convenience features.

See also: root `GLOSSARY.md` (Quality-of-Life).

## Language

**Session Issue**:
A GitHub issue or pull request that the first user message on the current session branch refers to. A session can have several; none are set by hand.
_Avoid_: Linked Issue, task, ticket

**Landed**:
A branch is landed when every commit on it is reachable from the local Default Branch, as after a fast-forward landing.
_Avoid_: merged, integrated

**Landing Status**:
Whether the current branch is Landed, and how far it is ahead of and behind the local Default Branch.
_Avoid_: merge status, integration status

**Default Branch**:
The repository's trunk branch that work lands on, usually `main`.
_Avoid_: base branch, trunk

**Block Menu**:
The `⋯` control on a rendered, closed code block in the chat, and the small set of actions it opens for that block, such as copying its content.
_Avoid_: context menu, hover menu, code actions
