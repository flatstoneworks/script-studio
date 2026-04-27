export type DocumentType = "summary" | "chapter" | "note";
export type ActorType = "human" | "ai";
export type ThreadStatus =
  | "open"
  | "in_discussion"
  | "accepted"
  | "rejected"
  | "resolved"
  | "superseded"
  | "stale"
  | "removed";
export type ThreadItemType = "comment" | "question" | "ai_request" | "proposal" | "decision";
export type AnchorType = "selection" | "block" | "document" | "proposal";
export type AgentJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type AgentRequestMode = "ask" | "edit";
export type ProposalOperation =
  | "replace_selection"
  | "insert_after_selection"
  | "delete_selection"
  | "replace_document";

export interface Actor {
  id: string;
  name: string;
  type: ActorType;
  permissions: string[];
}

export interface DocumentMeta {
  path: string;
  title: string;
  type: DocumentType;
  order: number;
  partId?: string;
}

export interface BookPart {
  id: string;
  title: string;
  order: number;
  collapsed?: boolean;
}

export interface Anchor {
  type: AnchorType;
  documentPath: string;
  selectedText?: string;
  start?: number;
  end?: number;
  sourceStart?: number;
  sourceEnd?: number;
  documentVersionId?: string;
  documentContentHash?: string;
  contextBefore?: string;
  contextAfter?: string;
  blockIndex?: number;
  proposalId?: string;
}

export interface Proposal {
  id: string;
  operation: ProposalOperation;
  replacement?: string;
  rationale?: string;
}

export interface ThreadItem {
  id: string;
  type: ThreadItemType;
  actorId: string;
  body: string;
  createdAt: string;
  proposal?: Proposal;
}

export interface Thread {
  id: string;
  documentPath: string;
  status: ThreadStatus;
  anchor: Anchor;
  items: ThreadItem[];
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersion {
  id: string;
  commitHash: string;
  documentPath: string;
  contentHash: string;
  actorId: string;
  proposalId?: string;
  createdAt: string;
}

export interface BookSettings {
  schemaVersion: 1;
  title: string;
  parts?: BookPart[];
  documents: DocumentMeta[];
  actors: Actor[];
  aiProviders: Record<string, AiProviderConfig>;
  notion?: NotionSettings;
  currentActorId: string;
}

export interface NotionSettings {
  enabled: boolean;
  parentPageId: string;
  documentPageIds: Record<string, string>;
  bookPageId?: string;
}

export interface LocalSettings {
  notion?: {
    token?: string;
  };
}

export interface AiProviderConfig {
  enabled: boolean;
  command: string;
  args: string;
  askArgs?: string;
  editArgs?: string;
  permissions: string[];
}

export interface AiProviderRuntime {
  id: string;
  name: string;
  enabled: boolean;
  available: boolean;
  ready: boolean;
  command: string;
  args: string;
  askArgs?: string;
  editArgs?: string;
  commandPath?: string;
  recommendedArgs?: string;
  recommendedAskArgs?: string;
  recommendedEditArgs?: string;
  reason?: string;
}

export interface PendingChange {
  path: string;
  status: string;
}

export interface BookState {
  repoPath: string;
  settings: BookSettings;
  documents: Array<DocumentMeta & { content: string; hash: string }>;
  threads: Thread[];
  versions: DocumentVersion[];
  agentJobs: AgentJob[];
  pendingChanges: PendingChange[];
  integrations: {
    notion: {
      hasToken: boolean;
    };
    aiProviders: AiProviderRuntime[];
  };
}

export interface AgentJob {
  id: string;
  provider: string;
  providerName: string;
  threadId: string;
  documentPath: string;
  instruction: string;
  mode: AgentRequestMode;
  selectedText?: string;
  status: AgentJobStatus;
  progress: number;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  result?: string;
  proposalId?: string;
  changedPaths?: string[];
  command?: string;
}

export interface EventRecord {
  id: string;
  type: string;
  actorId: string;
  createdAt: string;
  payload: Record<string, unknown>;
}
