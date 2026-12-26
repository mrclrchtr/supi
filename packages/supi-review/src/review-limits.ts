/** Nonblank text for JSON Schema search and provider decoders that match the whole string. */
export const REVIEW_NONBLANK_PATTERN = /^\s*\S[\s\S]*$/.source;

/** Centralized provider and runtime bounds for persisted review input/output. */
export const REVIEW_LIMITS = {
  taskIdCharacters: 64,
  sharedContextCharacters: 16_000,
  criteriaBytes: 100_000,
  criteriaFileBytes: 4_000_000,
  criteriaPathCharacters: 4096,
  profileDescriptionCharacters: 200,
  profileCount: 32,
  taskInstructionCharacters: 16_000,
  summaryCharacters: 8_000,
  findingsPerTask: 20,
  findingTitleCharacters: 200,
  findingDescriptionCharacters: 8_000,
  locationPathCharacters: 4_096,
  /**
   * Size of the workspace-root instruction file, the only one embedded in every Reviewer Packet.
   * A larger file fails the Review before fan-out instead of being embedded partially.
   */
  instructionFileBytes: 100_000,
  criteriaCoverageReasonCharacters: 500,
  reconciliationExplanationCharacters: 2_000,
  recoveryDeclineReasonCharacters: 2_000,
  reviewScopePathsPerTarget: 16,
  reviewScopePathCharacters: 4_096,
} as const;
