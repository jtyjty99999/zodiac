export type ScheduleMode = "off" | "hourly" | "daily";

export type SyncTrigger = "manual" | "schedule" | "cli";
export type SyncStatus = "running" | "success" | "failed";
export type SyncPhase = "queued" | "fetch" | "ingest" | "analyze" | "finalize" | "done";

export type CommitCategory =
  | "feature"
  | "performance"
  | "bugfix"
  | "refactor"
  | "docs"
  | "test"
  | "tooling"
  | "other";

export const COMMIT_CATEGORIES: readonly CommitCategory[] = [
  "feature",
  "performance",
  "bugfix",
  "refactor",
  "docs",
  "test",
  "tooling",
  "other",
];

export type SupportStatus = "yes" | "partial" | "no" | "unknown";

export const SUPPORT_STATUSES: readonly SupportStatus[] = ["yes", "partial", "no", "unknown"];

export type CandidateStatus = "pending" | "accepted" | "rejected";

export interface Harness {
  id: number;
  slug: string;
  name: string;
  repoUrl: string;
  branch: string;
  localPath: string | null;
  sortOrder: number;
  enabled: boolean;
  scheduleMode: ScheduleMode;
  dailyTime: string;
  backfillDays: number;
  baselineSha: string | null;
  /** When the most recent sync attempt started (set even while it is running). */
  lastAttemptAt: string | null;
  /** When the most recent attempt finished, regardless of success/failure. */
  lastSyncAt: string | null;
  lastSuccessAt: string | null;
  lastSha: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SyncRun {
  id: number;
  harnessId: number;
  trigger: SyncTrigger;
  phase: SyncPhase;
  status: SyncStatus;
  newCommits: number;
  newReleases: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** Last liveness signal; used to detect runs orphaned by an exited process. */
  heartbeatAt: string | null;
}

export interface Release {
  id: number;
  harnessId: number;
  tag: string;
  name: string | null;
  url: string | null;
  publishedAt: string | null;
  body: string | null;
}

export interface Commit {
  id: number;
  harnessId: number;
  sha: string;
  committerDate: string;
  day: string;
  author: string;
  subject: string;
  body: string | null;
  url: string | null;
  category: CommitCategory | null;
  rating: number | null;
  ratingReason: string | null;
  summaryMd: string | null;
  featureTags: string | null;
  filesChanged: number;
  insertions: number;
  deletions: number;
  diffPath: string | null;
  statsComplete: boolean;
  analyzedBy: string | null;
  analyzedAt: string | null;
}

export interface CommitFile {
  id: number;
  commitId: number;
  path: string;
  additions: number;
  deletions: number;
  status: string | null;
}

export interface DailyReport {
  id: number;
  harnessId: number;
  day: string;
  commitCount: number;
  categoryCounts: string;
  summaryMd: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FeatureModule {
  id: number;
  key: string;
  name: string;
  description: string | null;
  sortOrder: number;
}

export interface Feature {
  id: number;
  key: string;
  moduleId: number;
  name: string;
  description: string | null;
  tags: string | null;
  overviewMd: string | null;
  diffSummaryMd: string | null;
  isDeepDive: boolean;
  firstSeenDay: string | null;
  updatedDay: string | null;
  sortOrder: number;
  createdAt: string;
}

export interface FeatureSupport {
  id: number;
  featureId: number;
  harnessId: number;
  status: SupportStatus;
  notes: string | null;
  evidence: string | null;
  sinceVersion: string | null;
  updatedDay: string | null;
  updatedAt: string;
}

export interface FeatureDetail {
  id: number;
  featureId: number;
  harnessId: number;
  detailMd: string;
  evidence: string | null;
  updatedDay: string | null;
  updatedAt: string;
}

export interface FeatureHistory {
  id: number;
  featureId: number;
  harnessId: number | null;
  day: string;
  kind: string;
  summary: string;
  createdAt: string;
}

export interface CatalogVersion {
  id: number;
  version: string;
  note: string | null;
  harnessShas: string | null;
  snapshotJson: string;
  createdAt: string;
}

export type FeatureAuditStatus = "running" | "success" | "failed";
export type FeatureAuditEngine = "claude" | "claude-code" | "codex" | "deepseek";

export type HarnessOverviewStatus = "running" | "success" | "failed";

export interface HarnessOverview {
  id: number;
  harnessId: number;
  status: HarnessOverviewStatus;
  engine: FeatureAuditEngine | null;
  /** Commit SHA the overview was generated from; GitHub links use it. */
  rev: string | null;
  overviewMd: string | null;
  /** Verified `path:line` citations, one per entry. */
  evidence: string[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** When the current text was generated (unchanged by failed attempts). */
  updatedAt: string;
}

export type TrendReportStatus = "running" | "success" | "failed";
export type TrendWindowDays = 3 | 7 | 14;
export type TrendEngine = "claude-code";
export type TrendLinkKind = "x" | "github" | "web";

export interface TrendLink {
  url: string;
  title: string;
  /** Derived from the URL host on the server; the model does not supply it. */
  kind: TrendLinkKind;
}

export interface TrendGithubStats {
  stars: number;
  forks: number;
  pushedAt: string | null;
  defaultBranch: string | null;
}

export interface TrendItem {
  /** Stable identity: `github:owner/repo`, `repo:<host><path>` or `name:<slug>`. */
  key: string;
  name: string;
  /** Validated repository URL; null means the item cannot be tracked. */
  repoUrl: string | null;
  summary: string;
  /** 0–100 estimate from public-web discussion signals. */
  heatScore: number;
  /** Observable reasons behind the score. */
  heatReasons: string[];
  /** At least one link is required for an item to be kept. */
  links: TrendLink[];
  github: TrendGithubStats | null;
}

export interface TrendReport {
  id: number;
  status: TrendReportStatus;
  windowDays: TrendWindowDays;
  engine: TrendEngine;
  items: TrendItem[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  updatedAt: string;
}

export interface TrendReportSummary {
  id: number;
  status: TrendReportStatus;
  windowDays: TrendWindowDays;
  engine: TrendEngine;
  itemCount: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface FeatureAudit {
  id: number;
  featureId: number;
  status: FeatureAuditStatus;
  engine: FeatureAuditEngine;
  /** Catalog version created by a successful audit, for rollback. */
  version: string | null;
  resultJson: string | null;
  reportMd: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface Candidate {
  id: number;
  harnessId: number;
  commitId: number | null;
  moduleKey: string | null;
  name: string;
  description: string | null;
  evidence: string | null;
  confidence: number;
  status: CandidateStatus;
  createdDay: string;
  reviewedDay: string | null;
  createdAt: string;
}

export interface CandidateCheck {
  id: number;
  candidateId: number;
  harnessId: number;
  status: SupportStatus;
  evidence: string | null;
  note: string | null;
}

export interface FeatureWithSupport extends Feature {
  moduleKey: string;
  moduleName: string;
  support: Record<string, FeatureSupport>;
}

export interface HarnessStats {
  harnessId: number;
  totalCommits: number;
  commits7d: number;
  lastCommitDay: string | null;
  openCandidates: number;
}

export type ExplorationStatus = "running" | "success" | "failed";
export type ExplorationPhase = "search" | "explore" | "synthesize" | "done";
export type ExplorationEngine =
  | "heuristic"
  | "heuristic+claude"
  | "claude"
  | "claude-code"
  | "codex"
  | "deepseek";
export type ExplorationHarnessStatus = "ok" | "empty" | "missing" | "error";

export interface ExplorationMatchedFeature {
  id: number;
  key: string;
  name: string;
}

export interface ExplorationSnippet {
  line: number;
  text: string;
}

export interface ExplorationFileEvidence {
  path: string;
  /** Number of matching lines in the whole file. */
  total: number;
  snippets: ExplorationSnippet[];
}

export interface ExplorationHarnessEvidence {
  harnessId: number;
  slug: string;
  name: string;
  status: ExplorationHarnessStatus;
  rev: string | null;
  totalFiles: number;
  totalMatches: number;
  files: ExplorationFileEvidence[];
  note: string | null;
  /** True when grep output or file selection hit a limit. */
  truncated: boolean;
}

export interface ExplorationEvidence {
  generatedAt: string;
  patterns: string[];
  harnesses: ExplorationHarnessEvidence[];
  /** Matched catalog features with per-harness support status keyed by slug. */
  relatedFeatures: Array<{
    featureId: number;
    key: string;
    name: string;
    support: Record<string, SupportStatus>;
  }>;
  truncated: boolean;
}

export interface Exploration {
  id: number;
  proposition: string;
  harnessIds: number[];
  keywords: string[];
  matchedFeatures: ExplorationMatchedFeature[];
  status: ExplorationStatus;
  phase: ExplorationPhase;
  engine: ExplorationEngine;
  reportMd: string | null;
  evidence: ExplorationEvidence | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export type WritingStatus = "running" | "success" | "failed";
export type WritingEngine = "claude-code";
export type WritingEditStatus = "running" | "success" | "failed";

export interface WritingSource {
  title: string;
  url: string;
}

export interface WritingSocial {
  summary: string;
  thread: string[];
}

export interface WritingDraft {
  title: string;
  dek: string;
  contentMd: string;
  social: WritingSocial;
  sources: WritingSource[];
}

export interface Writing {
  id: number;
  status: WritingStatus;
  topic: string;
  sourceExplorationId: number | null;
  harnessIds: number[];
  extraInstructions: string | null;
  promptSnapshot: string;
  engine: WritingEngine;
  title: string | null;
  dek: string | null;
  contentMd: string | null;
  social: WritingSocial | null;
  sources: WritingSource[];
  error: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

/** List row without the large article/social/sources payloads. */
export interface WritingSummary {
  id: number;
  status: WritingStatus;
  topic: string;
  sourceExplorationId: number | null;
  harnessIds: number[];
  engine: WritingEngine;
  title: string | null;
  dek: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface WritingEdit {
  id: number;
  writingId: number;
  status: WritingEditStatus;
  instruction: string;
  summary: string | null;
  /** Full proposed draft; null in list queries. */
  result: WritingDraft | null;
  engine: WritingEngine;
  error: string | null;
  appliedAt: string | null;
  createdAt: string;
  finishedAt: string | null;
}
