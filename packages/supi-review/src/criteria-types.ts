/** Source that resolved a selected Review Profile in the frozen target. */
export type ReviewProfileOrigin = "package" | "project";

/** Durable identity of one task's selected Review Profile. */
export interface ReviewProfileIdentity {
  readonly id: string;
  readonly origin: ReviewProfileOrigin;
  /** Frozen project profile manifest, when a project profile resolved the selection. */
  readonly manifest?: { readonly path: string; readonly sha256: string };
}

/** Checkpoint metadata for a resolved GitHub issue, without its body or excerpts. */
export interface ReviewIssueIdentity {
  readonly githubIssue: string;
  readonly url: string;
  readonly fetchedAt: string;
  readonly sha256: string;
  readonly excerptSha256: string;
  readonly selections: readonly (readonly string[] | null)[];
}

/** Durable identity of one task's resolved Review Criteria at a checkpoint. */
export interface ReviewCriteriaIdentity {
  readonly profile?: ReviewProfileIdentity;
  readonly packaged: readonly {
    readonly path: string;
    readonly sha256: string;
  }[];
  readonly files: readonly {
    readonly path: string;
    readonly selections: readonly (readonly string[] | null)[];
    readonly sha256: string;
    readonly excerptSha256: string;
  }[];
  readonly issueSources?: readonly ReviewIssueIdentity[];
  readonly instructionFiles: {
    readonly root?: {
      readonly path: string;
      readonly sha256: string;
      readonly lines: number;
    };
    readonly indexed: readonly {
      readonly path: string;
      readonly sha256: string;
      readonly lines: number;
    }[];
    readonly deleted: readonly string[];
  };
}

/** Lifecycle of one changed criteria resource between follow-up rounds. */
export type ReviewCriteriaFileStatus = "added" | "removed" | "changed";

/** One structured difference between predecessor and current Review Criteria. */
export type ReviewCriteriaChange =
  | {
      readonly kind: "profile-origin";
      readonly profile: string;
      readonly previous: ReviewProfileOrigin | null;
      readonly current: ReviewProfileOrigin | null;
    }
  | {
      readonly kind: "packaged-criteria";
      readonly path: string;
      readonly status: ReviewCriteriaFileStatus;
      readonly previousSha256?: string;
      readonly currentSha256?: string;
    }
  | {
      readonly kind: "criteria-file";
      readonly path: string;
      readonly status: ReviewCriteriaFileStatus;
      readonly previousSha256?: string;
      readonly currentSha256?: string;
      readonly previousExcerptSha256?: string;
      readonly currentExcerptSha256?: string;
      readonly previousSelections?: readonly (readonly string[] | null)[];
      readonly currentSelections?: readonly (readonly string[] | null)[];
    }
  | {
      readonly kind: "github-issue";
      readonly githubIssue: string;
      readonly status: ReviewCriteriaFileStatus;
      readonly previousSha256?: string;
      readonly currentSha256?: string;
      readonly previousExcerptSha256?: string;
      readonly currentExcerptSha256?: string;
      readonly previousSelections?: readonly (readonly string[] | null)[];
      readonly currentSelections?: readonly (readonly string[] | null)[];
    }
  | {
      readonly kind: "instruction-file";
      readonly path: string;
      readonly status: ReviewCriteriaFileStatus;
      readonly previousSha256?: string;
      readonly currentSha256?: string;
      readonly previousLines?: number;
      readonly currentLines?: number;
    };
