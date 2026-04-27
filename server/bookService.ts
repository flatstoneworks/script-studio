import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import matter from "gray-matter";
import { nanoid } from "nanoid";
import type {
  AgentJob,
  AgentRequestMode,
  Actor,
  Anchor,
  AiProviderConfig,
  AiProviderRuntime,
  BookSettings,
  BookState,
  DocumentMeta,
  DocumentType,
  DocumentVersion,
  EventRecord,
  LocalSettings,
  NotionSettings,
  PendingChange,
  Proposal,
  Thread,
  ThreadItem,
  ThreadStatus
} from "./types.js";

const execFileAsync = promisify(execFile);
const BOOKTOOL_DIR = ".booktool";
const EVENTS_FILE = path.join(BOOKTOOL_DIR, "events.jsonl");
const SETTINGS_FILE = path.join(BOOKTOOL_DIR, "settings.json");
const INDEX_DIR = path.join(BOOKTOOL_DIR, "indexes");
const THREADS_DIR = path.join(BOOKTOOL_DIR, "threads");
const LEGACY_THREADS_FILE = path.join(INDEX_DIR, "threads.json");
const VERSIONS_FILE = path.join(INDEX_DIR, "versions.json");
const AGENT_JOBS_FILE = path.join(INDEX_DIR, "agent-jobs.json");
const LOCAL_SETTINGS_FILE = path.join(BOOKTOOL_DIR, "local-settings.json");
const BOOKTOOL_GITIGNORE = path.join(BOOKTOOL_DIR, ".gitignore");
const NOTION_VERSION = "2026-03-11";
const AGENT_JOB_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_AGENT_OUTPUT_CHARS = 80_000;
const FIRST_PARTY_AI_PROVIDERS = new Set(["codexCli", "claudeCode"]);

export class BookService {
  private repoPath: string | null = null;
  private agentQueueRunning = new Set<string>();
  private knownGitHeads = new Map<string, string | null>();

  async createRepo(repoPath: string, title = "Untitled Book") {
    await fs.mkdir(repoPath, { recursive: true });
    await this.ensureGit(repoPath);
    await fs.mkdir(path.join(repoPath, INDEX_DIR), { recursive: true });
    await fs.mkdir(path.join(repoPath, THREADS_DIR), { recursive: true });
    await this.ensureLocalIgnore(repoPath);

    const summaryPath = path.join(repoPath, "summary.md");
    if (!(await exists(summaryPath))) {
      await fs.writeFile(summaryPath, `# ${title}\n\nWrite the working summary here.\n`, "utf8");
    }

    const settings: BookSettings = {
      schemaVersion: 1,
      title,
      parts: [{ id: "part-1", title: "Part 1", order: 0, collapsed: false }],
      documents: [{ path: "summary.md", title: "Summary", type: "summary", order: 0 }],
      actors: [ownerActor()],
      aiProviders: defaultAiProviders(),
      notion: defaultNotionSettings(),
      currentActorId: "human-owner"
    };

    await writeJson(path.join(repoPath, SETTINGS_FILE), settings);
    await writeJson(path.join(repoPath, VERSIONS_FILE), []);
    await writeJson(path.join(repoPath, AGENT_JOBS_FILE), []);
    await this.appendEvent(repoPath, "repo_created", settings.currentActorId, { title });
    await this.commit(repoPath, "Create Script Studio book repo");
    this.repoPath = repoPath;
    await this.markKnownGitState(repoPath);
    return this.getState();
  }

  async openRepo(repoPath: string) {
    if (!(await exists(path.join(repoPath, SETTINGS_FILE)))) {
      throw new Error("This folder is not a Script Studio repo.");
    }
    this.repoPath = repoPath;
    await this.ensureGit(repoPath);
    const localIgnoreChanged = await this.ensureLocalIgnore(repoPath);
    if (localIgnoreChanged) {
      await this.commit(repoPath, "Update local settings ignore");
    }
    await this.refreshDocumentsFromDisk();
    await this.recoverInterruptedAgentJobs(repoPath);
    await this.markKnownGitState(repoPath);
    void this.processAgentQueue(repoPath);
    return this.getState();
  }

  async getState(): Promise<BookState> {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const localSettings = await this.readLocalSettings();
    const documents = await Promise.all(
      settings.documents
        .slice()
        .sort((a, b) => a.order - b.order || a.path.localeCompare(b.path))
        .map(async (doc) => {
          const content = await readRepoTextFile(repoPath, doc.path, { extension: ".md", label: "Document path" });
          return { ...doc, content, hash: hashContent(content) };
        })
    );
    return {
      repoPath,
      settings,
      documents,
      threads: await this.readThreads(),
      versions: await this.readVersions(),
      agentJobs: await this.readAgentJobs(),
      pendingChanges: await this.readPendingChanges(repoPath),
      integrations: {
        notion: {
          hasToken: Boolean(localSettings.notion?.token)
        },
        aiProviders: await this.describeAiProviders(settings)
      }
    };
  }

  async addDocument(input: { path: string; title: string; type: DocumentType; partId?: string; content?: string }) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const docPath = sanitizeRelativeMarkdownPath(input.path);
    if (settings.documents.some((doc) => doc.path === docPath)) {
      throw new Error("Document already exists in metadata.");
    }
    await writeRepoTextFile(repoPath, docPath, input.content ?? `# ${input.title}\n\n`, {
      extension: ".md",
      label: "Document path"
    });
    settings.documents.push({
      path: docPath,
      title: input.title,
      type: input.type,
      order: settings.documents.length,
      partId: input.type === "chapter" ? input.partId || settings.parts?.[0]?.id : undefined
    });
    await this.writeSettings(settings);
    await this.appendEvent(repoPath, "document_added", settings.currentActorId, { path: docPath });
    await this.commit(repoPath, `Add document ${docPath}`);
    return this.getState();
  }

  async updateDocumentMeta(input: { path: string; title: string; type: DocumentType; order: number }) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const docPath = sanitizeRelativeMarkdownPath(input.path);
    const document = settings.documents.find((doc) => doc.path === docPath);
    if (!document) throw new Error("Document not found.");
    Object.assign(document, { title: input.title, type: input.type, order: input.order });
    await this.writeSettings(settings);
    await this.appendEvent(repoPath, "document_meta_updated", settings.currentActorId, { path: docPath });
    await this.commit(repoPath, `Update document metadata for ${docPath}`);
    return this.getState();
  }

  async addPart(input: { title: string }) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    settings.parts ??= [];
    const part = {
      id: slug(input.title) || nanoid(),
      title: input.title,
      order: settings.parts.length,
      collapsed: false
    };
    if (settings.parts.some((candidate) => candidate.id === part.id)) {
      part.id = `${part.id}-${nanoid(5)}`;
    }
    settings.parts.push(part);
    await this.writeSettings(settings);
    await this.appendEvent(repoPath, "part_added", settings.currentActorId, { partId: part.id });
    await this.commit(repoPath, `Add part ${part.title}`);
    return this.getState();
  }

  async updatePart(input: { id: string; title?: string; order?: number; collapsed?: boolean }) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    settings.parts ??= [];
    const part = settings.parts.find((candidate) => candidate.id === input.id);
    if (!part) throw new Error("Part not found.");
    if (input.title !== undefined) part.title = input.title;
    if (input.order !== undefined) part.order = input.order;
    if (input.collapsed !== undefined) part.collapsed = input.collapsed;
    await this.writeSettings(settings);
    await this.appendEvent(repoPath, "part_updated", settings.currentActorId, { partId: part.id });
    await this.commit(repoPath, `Update part ${part.title}`);
    return this.getState();
  }

  async addThread(input: {
    documentPath: string;
    anchor: Anchor;
    body: string;
    itemType?: ThreadItem["type"];
    proposal?: Proposal;
  }) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const documentPath = sanitizeRelativeMarkdownPath(input.documentPath);
    const anchor = await this.hydrateAnchor(repoPath, settings, {
      ...input.anchor,
      documentPath
    });
    const now = new Date().toISOString();
    const thread: Thread = {
      id: nanoid(),
      documentPath,
      status: input.proposal ? "in_discussion" : "open",
      anchor,
      items: [
        {
          id: nanoid(),
          type: input.itemType ?? (input.proposal ? "proposal" : "comment"),
          actorId: settings.currentActorId,
          body: input.body,
          createdAt: now,
          proposal: input.proposal
        }
      ],
      createdAt: now,
      updatedAt: now
    };
    const threads = await this.readThreads();
    threads.unshift(thread);
    await this.writeThreads(threads);
    await this.appendEvent(repoPath, "thread_created", settings.currentActorId, { threadId: thread.id });
    await this.commit(repoPath, `Create thread ${thread.id}`);
    return this.getState();
  }

  async addThreadItem(threadId: string, input: { body: string; type: ThreadItem["type"]; proposal?: Proposal }) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const threads = await this.readThreads();
    const thread = findThread(threads, threadId);
    thread.items.push({
      id: nanoid(),
      type: input.type,
      actorId: settings.currentActorId,
      body: input.body,
      proposal: input.proposal,
      createdAt: new Date().toISOString()
    });
    thread.status = input.proposal ? "in_discussion" : thread.status;
    thread.updatedAt = new Date().toISOString();
    await this.writeThreads(threads);
    await this.appendEvent(repoPath, "thread_item_added", settings.currentActorId, { threadId });
    await this.commit(repoPath, `Add thread item ${threadId}`);
    return this.getState();
  }

  async enqueueAgentRequest(input: {
    threadId: string;
    documentPath: string;
    selectedText?: string;
    instruction: string;
    provider: string;
    mode?: AgentRequestMode;
  }) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const mode = input.mode ?? "ask";
    const documentPath = sanitizeRelativeMarkdownPath(input.documentPath);
    let providerConfig = settings.aiProviders[input.provider];
    if (!providerConfig) throw new Error("Agent provider is not configured.");
    if (!providerConfig.enabled && FIRST_PARTY_AI_PROVIDERS.has(input.provider)) {
      providerConfig = await this.enableFirstPartyAiProviderConfig(input.provider, providerConfig);
      settings.aiProviders[input.provider] = providerConfig;
      await this.writeSettings(settings);
      await this.appendEvent(repoPath, "ai_provider_enabled", settings.currentActorId, { provider: input.provider });
    }
    if (!providerConfig.enabled) throw new Error(`${formatProviderName(input.provider)} is disabled in Settings.`);

    const threads = await this.readThreads();
    const thread = findThread(threads, input.threadId);
    if (thread.documentPath !== documentPath) {
      throw new Error("Agent request document does not match the thread document.");
    }
    const now = new Date().toISOString();
    const job: AgentJob = {
      id: nanoid(),
      provider: input.provider,
      providerName: formatProviderName(input.provider),
      threadId: input.threadId,
      documentPath,
      selectedText: input.selectedText,
      instruction: input.instruction,
      mode,
      status: "queued",
      progress: 0,
      createdAt: now,
      command: `${providerConfig.command} ${providerArgsForMode(providerConfig, mode)}`.trim()
    };

    thread.items.push({
      id: nanoid(),
      type: "ai_request",
      actorId: settings.currentActorId,
      body: `Queued ${job.providerName} to ${mode === "edit" ? "edit this document" : "answer this request"}.${input.instruction ? `\n\nRequest: ${input.instruction}` : ""}`,
      createdAt: now
    });
    thread.status = thread.status === "open" ? "in_discussion" : thread.status;
    thread.updatedAt = now;

    const jobs = await this.readAgentJobs();
    jobs.unshift(job);
    await this.writeThreads(threads);
    await this.writeAgentJobs(jobs);
    await this.appendEvent(repoPath, "agent_request_queued", settings.currentActorId, {
      jobId: job.id,
      threadId: input.threadId,
      provider: input.provider
    });
    await this.commit(repoPath, `Queue agent request ${job.id}`);
    void this.processAgentQueue(repoPath);
    return this.getState();
  }

  async enableAiProvider(providerId: string) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const providerConfig = settings.aiProviders[providerId];
    if (!providerConfig) throw new Error("Agent provider is not configured.");
    if (!FIRST_PARTY_AI_PROVIDERS.has(providerId)) throw new Error("Only built-in providers can be auto-enabled.");
    settings.aiProviders[providerId] = await this.enableFirstPartyAiProviderConfig(providerId, providerConfig);
    await this.writeSettings(settings);
    await this.appendEvent(repoPath, "ai_provider_enabled", settings.currentActorId, { provider: providerId });
    await this.commit(repoPath, `Enable ${formatProviderName(providerId)}`);
    return this.getState();
  }

  async setThreadStatus(threadId: string, status: ThreadStatus) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const threads = await this.readThreads();
    const thread = findThread(threads, threadId);
    thread.status = status;
    thread.updatedAt = new Date().toISOString();
    await this.writeThreads(threads);
    await this.appendEvent(repoPath, "thread_status_changed", settings.currentActorId, { threadId, status });
    await this.commit(repoPath, status === "removed" ? `Remove thread ${threadId} from view` : `Set thread ${threadId} ${status}`);
    return this.getState();
  }

  async acceptProposal(threadId: string, proposalId: string) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const threads = await this.readThreads();
    const thread = findThread(threads, threadId);
    const proposalItem = thread.items.find((item) => item.proposal?.id === proposalId);
    const proposal = proposalItem?.proposal;
    if (!proposal) throw new Error("Proposal not found.");

    const current = await readRepoTextFile(repoPath, thread.documentPath, { extension: ".md", label: "Document path" });
    const next = applyProposal(current, thread.anchor, proposal);
    await writeRepoTextFile(repoPath, thread.documentPath, next, { extension: ".md", label: "Document path" });

    thread.status = "accepted";
    thread.updatedAt = new Date().toISOString();
    markChangedTextProposalsStale(threads, thread, current, next);
    await this.writeThreads(threads);

    await this.appendEvent(repoPath, "proposal_accepted", settings.currentActorId, { threadId, proposalId });
    await this.commit(repoPath, `Accept proposal ${proposalId}`);
    const commitHash = await this.currentCommit(repoPath);
    const version: DocumentVersion = {
      id: nanoid(),
      commitHash,
      documentPath: thread.documentPath,
      contentHash: hashContent(next),
      actorId: settings.currentActorId,
      proposalId,
      createdAt: new Date().toISOString()
    };
    const versions = await this.readVersions();
    versions.unshift(version);
    await this.writeVersions(versions);
    await this.appendEvent(repoPath, "document_version_created", settings.currentActorId, { versionId: version.id });
    await this.commit(repoPath, `Record document version ${version.id}`);
    return this.getState();
  }

  async updateSettings(settings: BookSettings) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const nextSettings = normalizeBookSettings(settings);
    await this.writeSettings(nextSettings);
    await this.appendEvent(repoPath, "settings_updated", nextSettings.currentActorId, {});
    await this.commit(repoPath, "Update Script Studio settings");
    return this.getState();
  }

  async updateNotionSettings(input: { token?: string; parentPageId: string; enabled: boolean }) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const localSettings = await this.readLocalSettings();
    if (input.token !== undefined) {
      localSettings.notion = { ...localSettings.notion, token: input.token.trim() || undefined };
      await this.writeLocalSettings(localSettings);
    }
    settings.notion = {
      ...(settings.notion ?? defaultNotionSettings()),
      enabled: input.enabled,
      parentPageId: normalizeNotionId(input.parentPageId)
    };
    await this.writeSettings(settings);
    await this.appendEvent(repoPath, "notion_settings_updated", settings.currentActorId, {
      enabled: input.enabled,
      parentPageId: settings.notion.parentPageId
    });
    await this.commit(repoPath, "Update Notion integration settings");
    return this.getState();
  }

  async testNotionConnection() {
    const { settings, token } = await this.requireNotion();
    const page = await notionRequest<{ id: string; url?: string }>(`/v1/pages/${settings.parentPageId}`, token);
    return { ok: true, pageId: page.id, url: page.url };
  }

  async publishDocumentToNotion(documentPath: string) {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const { settings, token, bookSettings } = await this.requireNotion();
    const requestedPath = sanitizeRelativeMarkdownPath(documentPath);
    const document = bookSettings.documents.find((doc) => doc.path === requestedPath);
    if (!document) throw new Error("Document not found.");
    const content = await readRepoTextFile(repoPath, document.path, { extension: ".md", label: "Document path" });
    const markdown = ensureMarkdownTitle(content, document.title);
    const existingPageId = settings.documentPageIds[document.path];
    const response = existingPageId
      ? await replaceNotionPageMarkdown(existingPageId, markdown, token)
      : await createNotionMarkdownPage(settings.parentPageId, markdown, token);
    settings.documentPageIds[document.path] = response.id;
    await this.writeSettings(bookSettings);
    await this.appendEvent(repoPath, "notion_document_published", bookSettings.currentActorId, {
      documentPath: document.path,
      pageId: response.id,
      url: response.url
    });
    await this.commit(repoPath, `Publish ${document.path} to Notion`);
    return { pageId: response.id, url: response.url };
  }

  async publishBookToNotion() {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const { settings, token, bookSettings } = await this.requireNotion();
    const chapters = bookSettings.documents
      .filter((doc) => doc.type === "chapter")
      .sort((a, b) => a.order - b.order);
    const docs = chapters.length ? chapters : bookSettings.documents.filter((doc) => doc.type !== "note");
    const parts = await Promise.all(
      docs.map(async (doc) =>
        ensureMarkdownTitle(await readRepoTextFile(repoPath, doc.path, { extension: ".md", label: "Document path" }), doc.title)
      )
    );
    const markdown = [`# ${bookSettings.title}`, ...parts].join("\n\n---\n\n");
    const response = settings.bookPageId
      ? await replaceNotionPageMarkdown(settings.bookPageId, markdown, token)
      : await createNotionMarkdownPage(settings.parentPageId, markdown, token);
    settings.bookPageId = response.id;
    await this.writeSettings(bookSettings);
    await this.appendEvent(repoPath, "notion_book_published", bookSettings.currentActorId, {
      pageId: response.id,
      url: response.url
    });
    await this.commit(repoPath, "Publish book to Notion");
    return { pageId: response.id, url: response.url };
  }

  async exportBook(format: "pdf" | "docx" | "epub") {
    const repoPath = this.requireRepo();
    await this.assertNoExternalGitChanges(repoPath);
    const settings = await this.readSettings();
    const docs = orderedBookDocuments(settings);
    if (!docs.length) throw new Error("There are no manuscript documents to export.");
    const combined = await buildBookExportMarkdown(repoPath, settings, docs);
    const exportDir = path.join(repoPath, BOOKTOOL_DIR, "exports");
    await fs.mkdir(exportDir, { recursive: true });
    const fileName = `${slug(settings.title)}.${format}`;
    const outPath = path.join(exportDir, fileName);
    await renderBookExport(format, settings.title, combined, outPath, repoPath);
    await this.appendEvent(repoPath, "book_exported", settings.currentActorId, { format, path: outPath });
    await this.commit(repoPath, `Export book as ${format.toUpperCase()}`);
    return { path: outPath };
  }

  async savePendingChanges(input: { message?: string } = {}) {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const pending = await this.readPendingChanges(repoPath);
    const documentPaths = pending
      .map((change) => change.path)
      .filter((changePath) => settings.documents.some((doc) => doc.path === changePath));
    if (!documentPaths.length) throw new Error("There are no pending document edits to save.");

    await this.commitPaths(repoPath, input.message?.trim() || "Save manuscript edits", documentPaths);
    const commitHash = await this.currentCommit(repoPath);
    const versions = await this.readVersions();
    for (const documentPath of documentPaths) {
      const content = await readRepoTextFile(repoPath, documentPath, { extension: ".md", label: "Document path" });
      versions.unshift({
        id: nanoid(),
        commitHash,
        documentPath,
        contentHash: hashContent(content),
        actorId: settings.currentActorId,
        createdAt: new Date().toISOString()
      });
    }
    await this.writeVersions(versions);
    await this.appendEvent(repoPath, "pending_changes_saved", settings.currentActorId, { paths: documentPaths });
    await this.commitPaths(repoPath, "Record saved document versions", [
      VERSIONS_FILE,
      EVENTS_FILE
    ]);
    return this.getState();
  }

  async revertPendingChanges() {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const pending = await this.readPendingChanges(repoPath);
    const documentPaths = pending
      .map((change) => change.path)
      .filter((changePath) => settings.documents.some((doc) => doc.path === changePath));
    if (!documentPaths.length) throw new Error("There are no pending document edits to revert.");
    await execFileAsync("git", ["restore", "--", ...documentPaths], { cwd: repoPath });
    await this.appendEvent(repoPath, "pending_changes_reverted", settings.currentActorId, { paths: documentPaths });
    await this.commitPaths(repoPath, "Record reverted manuscript edits", [EVENTS_FILE]);
    return this.getState();
  }

  private async processAgentQueue(repoPath: string) {
    if (this.agentQueueRunning.has(repoPath)) return;
    this.agentQueueRunning.add(repoPath);
    try {
      while (true) {
        const jobs = await this.readAgentJobsAt(repoPath);
        const nextJob = jobs
          .filter((job) => job.status === "queued")
          .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())[0];
        if (!nextJob) return;
        await this.runAgentJob(repoPath, nextJob.id);
      }
    } finally {
      this.agentQueueRunning.delete(repoPath);
    }
  }

  private async recoverInterruptedAgentJobs(repoPath: string) {
    const jobs = await this.readAgentJobsAt(repoPath);
    let changed = false;
    for (const job of jobs) {
      if (job.status !== "running") continue;
      job.status = "failed";
      job.progress = 100;
      job.completedAt = new Date().toISOString();
      job.error = "Agent run was interrupted before completion.";
      changed = true;
    }
    if (changed) {
      await this.assertNoExternalGitChanges(repoPath);
      await this.writeAgentJobsAt(repoPath, jobs);
      await this.appendEvent(repoPath, "agent_jobs_recovered", "system", {});
      await this.commit(repoPath, "Recover interrupted agent jobs");
    }
  }

  private async runAgentJob(repoPath: string, jobId: string) {
    let jobs = await this.readAgentJobsAt(repoPath);
    const job = findAgentJob(jobs, jobId);
    const settings = await this.readSettingsAt(repoPath);
    const providerConfig = settings.aiProviders[job.provider];
    const now = new Date().toISOString();

    try {
      await this.assertNoExternalGitChanges(repoPath);
      Object.assign(job, { status: "running", progress: 12, startedAt: now, error: undefined });
      await this.writeAgentJobsAt(repoPath, jobs);
      await this.appendEvent(repoPath, "agent_request_started", job.provider, { jobId, threadId: job.threadId });
      await this.commit(repoPath, `Start agent request ${jobId}`);

      if (!providerConfig) throw new Error("Agent provider is not configured.");
      if (!providerConfig.enabled) throw new Error(`${job.providerName} is disabled in Settings.`);
      if (!providerConfig.command.trim()) throw new Error(`${job.providerName} has no CLI command configured.`);

      const document = await readRepoTextFile(repoPath, job.documentPath, { extension: ".md", label: "Document path" });
      const prompt = buildAgentPrompt({ settings, job, document, repoPath });
      const providerRun = await runProviderCommand(providerConfig, job.mode, repoPath, prompt, {
        jobId: job.id,
        threadId: job.threadId,
        documentPath: job.documentPath,
        repoPath,
        selectedText: job.selectedText ?? "",
        instruction: job.instruction
      });
      const trimmedOutput = providerRun.output.trim();
      let editedDocument = false;
      if (job.mode === "edit" && providerRun.editedDocumentContent !== undefined && providerRun.editedDocumentContent !== document) {
        await writeRepoTextFile(repoPath, job.documentPath, providerRun.editedDocumentContent, {
          extension: ".md",
          label: "Document path"
        });
        editedDocument = true;
      }
      const allChanges = await this.readGitChanges(repoPath);
      const changedPaths = allChanges
        .filter((change) => !change.path.startsWith(`${BOOKTOOL_DIR}/`))
        .map((change) => change.path);
      const allChangedPaths = allChanges.map((change) => change.path);
      const unauthorizedChanges =
        job.mode === "edit" ? allChangedPaths.filter((changePath) => changePath !== job.documentPath) : allChangedPaths;
      if (unauthorizedChanges.length) {
        throw new Error(
          `${job.providerName} changed files outside its authorized scope: ${unauthorizedChanges.join(", ")}`
        );
      }
      editedDocument = editedDocument || (job.mode === "edit" && changedPaths.includes(job.documentPath));
      if (!trimmedOutput && !editedDocument) throw new Error(`${job.providerName} returned an empty response.`);

      const completedAt = new Date().toISOString();

      const threads = await this.readThreadsAt(repoPath);
      const thread = findThread(threads, job.threadId);
      thread.items.push({
        id: nanoid(),
        type: "comment",
        actorId: job.provider,
        body: editedDocument
          ? [
              `${job.providerName} edited ${job.documentPath}.`,
              "Review the pending document changes, then Save to commit them or Revert to discard them.",
              trimmedOutput ? `\n${trimmedOutput}` : ""
            ]
              .filter(Boolean)
              .join("\n\n")
          : trimmedOutput,
        createdAt: completedAt
      });
      thread.status = "in_discussion";
      thread.updatedAt = completedAt;
      await this.writeThreadsAt(repoPath, threads);

      jobs = await this.readAgentJobsAt(repoPath);
      const completedJob = findAgentJob(jobs, jobId);
      Object.assign(completedJob, {
        status: "completed",
        progress: 100,
        completedAt,
        result: trimmedOutput,
        changedPaths: editedDocument ? [job.documentPath] : [],
        error: undefined
      });
      await this.writeAgentJobsAt(repoPath, jobs);
      await this.appendEvent(repoPath, "agent_request_completed", job.provider, {
        jobId,
        threadId: job.threadId,
        mode: job.mode,
        changedPaths: editedDocument ? [job.documentPath] : []
      });
      await this.commitPaths(repoPath, `Complete agent request ${jobId}`, [
        THREADS_DIR,
        LEGACY_THREADS_FILE,
        AGENT_JOBS_FILE,
        EVENTS_FILE
      ]);
    } catch (error) {
      const failedAt = new Date().toISOString();
      jobs = await this.readAgentJobsAt(repoPath);
      const failedJob = findAgentJob(jobs, jobId);
      Object.assign(failedJob, {
        status: "failed",
        progress: 100,
        completedAt: failedAt,
        error: errorMessage(error)
      });
      await this.writeAgentJobsAt(repoPath, jobs);
      await this.appendEvent(repoPath, "agent_request_failed", job.provider, {
        jobId,
        threadId: job.threadId,
        error: errorMessage(error)
      });
      await this.commitPaths(repoPath, `Fail agent request ${jobId}`, [AGENT_JOBS_FILE, EVENTS_FILE]);
    }
  }

  private async refreshDocumentsFromDisk() {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const allMarkdown = await listMarkdownFiles(repoPath);
    const known = new Set(settings.documents.map((doc) => doc.path));
    let changed = false;
    for (const markdownPath of allMarkdown) {
      if (known.has(markdownPath)) continue;
      const content = await readRepoTextFile(repoPath, markdownPath, { extension: ".md", label: "Document path" });
      settings.documents.push({
        path: markdownPath,
        title: inferTitle(markdownPath, content),
        type: markdownPath === "summary.md" ? "summary" : "note",
        order: settings.documents.length
      });
      changed = true;
    }
    if (changed) {
      await this.assertNoExternalGitChanges(repoPath);
      await this.writeSettings(settings);
      await this.appendEvent(repoPath, "documents_refreshed", settings.currentActorId, {});
      await this.commit(repoPath, "Refresh documents from disk");
    }
  }

  private requireRepo() {
    if (!this.repoPath) throw new Error("No book repo is open.");
    return this.repoPath;
  }

  private async readSettings() {
    return this.readSettingsAt(this.requireRepo());
  }

  private async readSettingsAt(repoPath: string) {
    const settings = await readJson<BookSettings>(path.join(repoPath, SETTINGS_FILE));
    return normalizeBookSettings(settings);
  }

  private async writeSettings(settings: BookSettings) {
    await writeJson(path.join(this.requireRepo(), SETTINGS_FILE), normalizeBookSettings(settings));
  }

  private async describeAiProviders(settings: BookSettings): Promise<AiProviderRuntime[]> {
    return Promise.all(
      Object.entries(settings.aiProviders).map(async ([id, config]) => {
        const commandPath = await resolveCommandPath(config.command);
        const available = Boolean(commandPath);
        return {
          id,
          name: formatProviderName(id),
          enabled: config.enabled,
          available,
          ready: config.enabled && available,
          command: config.command,
          args: config.args,
          askArgs: config.askArgs,
          editArgs: config.editArgs,
          commandPath,
          recommendedArgs: defaultAiProviders()[id]?.args,
          recommendedAskArgs: defaultAiProviders()[id]?.askArgs,
          recommendedEditArgs: defaultAiProviders()[id]?.editArgs,
          reason: available
            ? config.enabled
              ? undefined
              : "Available but disabled. Asking or editing will enable it for this repo."
            : `${formatProviderName(id)} CLI was not found on PATH.`
        };
      })
    );
  }

  private async enableFirstPartyAiProviderConfig(providerId: string, config: AiProviderConfig): Promise<AiProviderConfig> {
    const defaults = defaultAiProviders()[providerId];
    if (!defaults) throw new Error("Unknown built-in provider.");
    const commandPath = await resolveCommandPath(config.command || defaults.command);
    if (!commandPath) throw new Error(`${formatProviderName(providerId)} CLI was not found on PATH.`);
    return {
      ...defaults,
      ...config,
      enabled: true,
      command: commandPath,
      args: shouldUseRecommendedProviderArgs(providerId, config.args) ? defaults.args : config.args,
      askArgs: shouldUseRecommendedProviderArgs(providerId, config.askArgs ?? config.args)
        ? defaults.askArgs
        : config.askArgs ?? config.args,
      editArgs: shouldUseRecommendedProviderArgs(providerId, config.editArgs ?? config.args)
        ? defaults.editArgs
        : config.editArgs ?? config.args,
      permissions: config.permissions?.length ? config.permissions : defaults.permissions
    };
  }

  private async readThreads() {
    return this.readThreadsAt(this.requireRepo());
  }

  private async readThreadsAt(repoPath: string) {
    const threadsDir = path.join(repoPath, THREADS_DIR);
    const threads = (await readThreadFiles(threadsDir)).map(normalizeThreadRecord);
    const legacyThreads = (await readJson<Thread[]>(path.join(repoPath, LEGACY_THREADS_FILE), [])).map(normalizeThreadRecord);
    if (!threads.length) return sortThreads(legacyThreads);
    const byId = new Map(legacyThreads.map((thread) => [thread.id, thread]));
    for (const thread of threads) byId.set(thread.id, thread);
    return sortThreads([...byId.values()]);
  }

  private async writeThreads(threads: Thread[]) {
    await this.writeThreadsAt(this.requireRepo(), threads);
  }

  private async writeThreadsAt(repoPath: string, threads: Thread[]) {
    const threadsDir = path.join(repoPath, THREADS_DIR);
    await fs.mkdir(threadsDir, { recursive: true });

    const fileNames = new Set<string>();
    for (const thread of threads) {
      const fileName = threadFileName(thread.id);
      fileNames.add(fileName);
      await writeJson(path.join(threadsDir, fileName), thread);
    }

    const entries = await fs.readdir(threadsDir, { withFileTypes: true });
    await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json") && !fileNames.has(entry.name))
        .map((entry) => fs.rm(path.join(threadsDir, entry.name), { force: true }))
    );
    await fs.rm(path.join(repoPath, LEGACY_THREADS_FILE), { force: true });
  }

  private async readVersions() {
    return this.readVersionsAt(this.requireRepo());
  }

  private async readVersionsAt(repoPath: string) {
    return readJson<DocumentVersion[]>(path.join(repoPath, VERSIONS_FILE), []);
  }

  private async writeVersions(versions: DocumentVersion[]) {
    await this.writeVersionsAt(this.requireRepo(), versions);
  }

  private async writeVersionsAt(repoPath: string, versions: DocumentVersion[]) {
    await writeJson(path.join(repoPath, VERSIONS_FILE), versions);
  }

  private async readAgentJobs() {
    return this.readAgentJobsAt(this.requireRepo());
  }

  private async readAgentJobsAt(repoPath: string) {
    return readJson<AgentJob[]>(path.join(repoPath, AGENT_JOBS_FILE), []);
  }

  private async writeAgentJobs(jobs: AgentJob[]) {
    await this.writeAgentJobsAt(this.requireRepo(), jobs);
  }

  private async writeAgentJobsAt(repoPath: string, jobs: AgentJob[]) {
    await writeJson(path.join(repoPath, AGENT_JOBS_FILE), jobs);
  }

  private async readLocalSettings() {
    return readJson<LocalSettings>(path.join(this.requireRepo(), LOCAL_SETTINGS_FILE), {});
  }

  private async writeLocalSettings(settings: LocalSettings) {
    await this.ensureLocalIgnore(this.requireRepo());
    await writeJson(path.join(this.requireRepo(), LOCAL_SETTINGS_FILE), settings);
  }

  private async hydrateAnchor(repoPath: string, settings: BookSettings, input: Anchor): Promise<Anchor> {
    const document = settings.documents.find((doc) => doc.path === input.documentPath);
    if (!document) throw new Error("Anchor document not found.");
    const content = await readRepoTextFile(repoPath, document.path, { extension: ".md", label: "Document path" });
    const version = await this.ensureDocumentVersion(repoPath, document.path, content, settings.currentActorId);
    const selectedText = input.selectedText?.trim();
    const range = selectedText ? findSelectedTextRange(content, selectedText, input) : null;
    if (selectedText && !range) {
      throw new Error("Selected text could not be located in the markdown source.");
    }
    const sourceStart = range?.start ?? input.sourceStart ?? input.start;
    const sourceEnd = range?.end ?? input.sourceEnd ?? input.end;
    return {
      ...input,
      documentPath: document.path,
      selectedText: selectedText || input.selectedText,
      start: sourceStart,
      end: sourceEnd,
      sourceStart,
      sourceEnd,
      documentVersionId: version.id,
      documentContentHash: version.contentHash,
      contextBefore: range ? content.slice(Math.max(0, range.start - 160), range.start) : input.contextBefore,
      contextAfter: range ? content.slice(range.end, Math.min(content.length, range.end + 160)) : input.contextAfter
    };
  }

  private async ensureDocumentVersion(repoPath: string, documentPath: string, content: string, actorId: string) {
    const commitHash = (await this.currentCommitOrNull(repoPath)) ?? "uncommitted";
    const contentHash = hashContent(content);
    const versions = await this.readVersionsAt(repoPath);
    const existing = versions.find(
      (version) =>
        version.documentPath === documentPath &&
        version.commitHash === commitHash &&
        version.contentHash === contentHash
    );
    if (existing) return existing;
    const version: DocumentVersion = {
      id: nanoid(),
      commitHash,
      documentPath,
      contentHash,
      actorId,
      createdAt: new Date().toISOString()
    };
    versions.unshift(version);
    await this.writeVersionsAt(repoPath, versions);
    return version;
  }

  private async ensureLocalIgnore(repoPath: string) {
    await fs.mkdir(path.join(repoPath, BOOKTOOL_DIR), { recursive: true });
    const ignorePath = path.join(repoPath, BOOKTOOL_GITIGNORE);
    const current = (await exists(ignorePath)) ? await fs.readFile(ignorePath, "utf8") : "";
    if (!current.includes("local-settings.json")) {
      await this.assertNoExternalGitChanges(repoPath);
      await fs.writeFile(ignorePath, `${current}${current.endsWith("\n") || !current ? "" : "\n"}local-settings.json\n`, "utf8");
      return true;
    }
    return false;
  }

  private async requireNotion() {
    const bookSettings = await this.readSettings();
    const settings = bookSettings.notion ?? defaultNotionSettings();
    const token = (await this.readLocalSettings()).notion?.token;
    if (!settings.enabled) throw new Error("Notion integration is disabled.");
    if (!settings.parentPageId) throw new Error("Set a Notion parent page ID first.");
    if (!token) throw new Error("Set a Notion integration token first.");
    return { bookSettings, settings, token };
  }

  private async appendEvent(repoPath: string, type: string, actorId: string, payload: Record<string, unknown>) {
    const event: EventRecord = { id: nanoid(), type, actorId, createdAt: new Date().toISOString(), payload };
    await fs.mkdir(path.join(repoPath, BOOKTOOL_DIR), { recursive: true });
    await fs.appendFile(path.join(repoPath, EVENTS_FILE), `${JSON.stringify(event)}\n`, "utf8");
  }

  private async ensureGit(repoPath: string) {
    if (!(await exists(path.join(repoPath, ".git")))) {
      await execFileAsync("git", ["init"], { cwd: repoPath });
    }
  }

  private async assertNoExternalGitChanges(repoPath: string) {
    const { stdout } = await execFileAsync("git", ["status", "--porcelain=v1", "--untracked-files=all"], {
      cwd: repoPath
    });
    const changes = stdout
      .split("\n")
      .map((line) => line.trimEnd())
      .filter(Boolean);
    if (changes.length) {
      const preview = changes.slice(0, 6).join("; ");
      throw new Error(
        `External git changes detected. Commit, stash, or discard them before Script Studio writes. Current changes: ${preview}`
      );
    }

    const currentHead = await this.currentCommitOrNull(repoPath);
    const knownHead = this.knownGitHeads.get(repoPath);
    if (knownHead !== undefined && currentHead !== knownHead) {
      throw new Error("The repo changed outside Script Studio since it was opened. Reload the repo before writing.");
    }
  }

  private async commit(repoPath: string, message: string) {
    await execFileAsync("git", ["add", "-A"], { cwd: repoPath });
    const { stdout } = await execFileAsync("git", ["status", "--porcelain"], { cwd: repoPath });
    if (!stdout.trim()) {
      await this.markKnownGitState(repoPath);
      return;
    }
    await execFileAsync("git", ["commit", "-m", message, "--author", "Script Studio <script-studio@local>"], {
      cwd: repoPath,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Script Studio",
        GIT_AUTHOR_EMAIL: "script-studio@local",
        GIT_COMMITTER_NAME: "Script Studio",
        GIT_COMMITTER_EMAIL: "script-studio@local"
      }
    });
    await this.markKnownGitState(repoPath);
  }

  private async commitPaths(repoPath: string, message: string, relativePaths: string[]) {
    const uniquePaths = Array.from(new Set(relativePaths));
    if (!uniquePaths.length) return;
    const stagePaths = await stageableGitPaths(repoPath, uniquePaths);
    if (!stagePaths.length) return;
    await execFileAsync("git", ["add", "-A", "--", ...stagePaths], { cwd: repoPath });
    try {
      await execFileAsync("git", ["diff", "--cached", "--quiet"], { cwd: repoPath });
      await this.markKnownGitState(repoPath);
      return;
    } catch {
      // git diff --quiet exits 1 when staged changes exist.
    }
    await execFileAsync("git", ["commit", "-m", message, "--author", "Script Studio <script-studio@local>"], {
      cwd: repoPath,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Script Studio",
        GIT_AUTHOR_EMAIL: "script-studio@local",
        GIT_COMMITTER_NAME: "Script Studio",
        GIT_COMMITTER_EMAIL: "script-studio@local"
      }
    });
    await this.markKnownGitState(repoPath);
  }

  private async readPendingChanges(repoPath: string): Promise<PendingChange[]> {
    return (await this.readGitChanges(repoPath)).filter((change) => !change.path.startsWith(`${BOOKTOOL_DIR}/`));
  }

  private async readGitChanges(repoPath: string): Promise<PendingChange[]> {
    const { stdout } = await execFileAsync("git", ["status", "--porcelain=v1", "--untracked-files=all"], {
      cwd: repoPath
    });
    return parseGitStatus(stdout);
  }

  private async currentCommit(repoPath: string) {
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: repoPath });
    return stdout.trim();
  }

  private async currentCommitOrNull(repoPath: string) {
    try {
      return await this.currentCommit(repoPath);
    } catch {
      return null;
    }
  }

  private async markKnownGitState(repoPath: string) {
    this.knownGitHeads.set(repoPath, await this.currentCommitOrNull(repoPath));
  }
}

function buildAgentPrompt({
  settings,
  job,
  document,
  repoPath
}: {
  settings: BookSettings;
  job: AgentJob;
  document: string;
  repoPath: string;
}) {
  const documentContext = job.selectedText ? excerptAroundSelection(document, job.selectedText) : document.slice(0, 60_000);
  if (job.mode === "edit") {
    return [
      `You are ${job.providerName}, an editing agent working in Script Studio.`,
      `Book: ${settings.title}`,
      "Workspace: the current working directory is an isolated copy of the authorized document.",
      `Authorized document: ${job.documentPath}`,
      "",
      "The user has authorized you to edit the authorized document in this repository.",
      "Rules:",
      "- Edit only the authorized document path listed above.",
      "- Do not edit .booktool files or any other manuscript files.",
      "- Do not run git add, git commit, git restore, git checkout, or destructive cleanup commands.",
      "- Leave your edits uncommitted. Script Studio will let the user Save or Revert after you finish.",
      "- If no edit is needed, leave the file unchanged and explain why in your final response.",
      "",
      "End-user request:",
      job.instruction,
      "",
      job.selectedText
        ? ["Selected manuscript text:", job.selectedText].join("\n")
        : "No text selection was provided; consider the full document.",
      "",
      job.selectedText ? "Document context:" : "Full document:",
      documentContext
    ].join("\n");
  }
  return [
    `You are ${job.providerName}, an assistant working in Script Studio.`,
    `Book: ${settings.title}`,
    `Document: ${job.documentPath}`,
    "",
    "Execution contract:",
    "- You are answering a question, not editing the manuscript.",
    "- Do not write files.",
    "- Return a normal, concise answer in plain text.",
    "",
    "End-user request:",
    job.instruction,
    "",
    job.selectedText
      ? ["Selected manuscript text:", job.selectedText].join("\n")
      : "No text selection was provided; consider the full document.",
    "",
    job.selectedText ? "Document context:" : "Full document:",
    documentContext
  ].join("\n");
}

function excerptAroundSelection(document: string, selectedText: string) {
  const index = document.indexOf(selectedText);
  if (index < 0) return document.slice(0, 12_000);
  const padding = 4000;
  const start = Math.max(0, index - padding);
  const end = Math.min(document.length, index + selectedText.length + padding);
  return `${start > 0 ? "[...]\n" : ""}${document.slice(start, end)}${end < document.length ? "\n[...]" : ""}`;
}

async function runProviderCommand(
  config: AiProviderConfig,
  mode: AgentRequestMode,
  repoPath: string,
  prompt: string,
  context: Record<string, string>
) {
  const command = config.command.trim();
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "script-studio-agent-"));
  const agentRepoPath = workdir;
  if (mode === "edit") {
    const documentPath = sanitizeRelativeMarkdownPath(context.documentPath);
    await writeRepoTextFile(
      workdir,
      documentPath,
      await readRepoTextFile(repoPath, documentPath, { extension: ".md", label: "Document path" }),
      { extension: ".md", label: "Document path" }
    );
  }
  const promptPath = path.join(workdir, "prompt.txt");
  const contextPath = path.join(workdir, "context.json");
  await fs.writeFile(promptPath, prompt, "utf8");
  await fs.writeFile(contextPath, `${JSON.stringify({ ...context, repoPath: agentRepoPath, workdir }, null, 2)}\n`, "utf8");
  const outputPath = path.join(workdir, ".booktool", "agent-output.txt");
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const argsText = providerArgsForMode(config, mode);
  const { args, stdinPrompt } = buildCommandArgs(argsText, prompt, {
    ...context,
    promptPath,
    contextPath,
    outputPath,
    repoPath: agentRepoPath,
    workdir
  });
  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: workdir,
        env: {
          ...process.env,
          SCRIPT_STUDIO_AGENT_WORKDIR: workdir,
          SCRIPT_STUDIO_AGENT_PROMPT_PATH: promptPath,
          SCRIPT_STUDIO_AGENT_CONTEXT_PATH: contextPath
        },
        stdio: [stdinPrompt ? "pipe" : "ignore", "pipe", "pipe"]
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      const timeout = setTimeout(() => {
        settled = true;
        child.kill("SIGTERM");
        reject(new Error(`Agent command timed out after ${Math.round(AGENT_JOB_TIMEOUT_MS / 60000)} minutes.`));
      }, AGENT_JOB_TIMEOUT_MS);

      child.stdout?.on("data", (chunk) => {
        stdout = appendBounded(stdout, String(chunk));
      });
      child.stderr?.on("data", (chunk) => {
        stderr = appendBounded(stderr, String(chunk));
      });
      if (stdinPrompt) {
        child.stdin?.end(prompt);
      }
      child.on("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(error);
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (code === 0) {
          void readProviderOutput(outputPath)
            .then((fileOutput) => resolve(fileOutput || stdout || stderr))
            .catch(reject);
        } else {
          reject(new Error(stderr.trim() || stdout.trim() || `Agent command exited with code ${code ?? "unknown"}.`));
        }
      });
    });
    const editedDocumentContent =
      mode === "edit"
        ? await readRepoTextFile(workdir, sanitizeRelativeMarkdownPath(context.documentPath), {
            extension: ".md",
            label: "Document path"
          })
        : undefined;
    return { output, editedDocumentContent };
  } finally {
    await removeIfExists(promptPath);
    await removeIfExists(contextPath);
    await removeIfExists(outputPath);
    await fs.rm(workdir, { recursive: true, force: true });
  }
}

function providerArgsForMode(config: AiProviderConfig, mode: AgentRequestMode) {
  const modeArgs = mode === "edit" ? config.editArgs : config.askArgs;
  return (modeArgs?.trim() ? modeArgs : config.args).trim();
}

function buildCommandArgs(argsText: string, prompt: string, context: Record<string, string>) {
  const tokens = splitCommandArgs(argsText);
  const replacements: Record<string, string> = { ...context, prompt };
  let usedPrompt = false;
  let stdinPrompt = false;
  const args = tokens.map((token) =>
    token.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
      if (key === "prompt") usedPrompt = true;
      if (key === "promptStdin") {
        usedPrompt = true;
        stdinPrompt = true;
        return "-";
      }
      return replacements[key] ?? match;
    })
  );
  if (!usedPrompt) args.push(prompt);
  return { args, stdinPrompt };
}

async function readProviderOutput(outputPath: string) {
  if (!(await exists(outputPath))) return "";
  return fs.readFile(outputPath, "utf8");
}

async function removeIfExists(filePath: string) {
  await fs.rm(filePath, { force: true }).catch(() => undefined);
}

function splitCommandArgs(value: string) {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaping = false;
  for (const char of value.trim()) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }
    if (char === "\\") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (escaping) current += "\\";
  if (current) args.push(current);
  return args;
}

function appendBounded(current: string, next: string) {
  const combined = current + next;
  return combined.length > MAX_AGENT_OUTPUT_CHARS ? combined.slice(-MAX_AGENT_OUTPUT_CHARS) : combined;
}

function parseGitStatus(stdout: string): PendingChange[] {
  return stdout
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => {
      const status = line.slice(0, 2).trim() || line.slice(0, 2);
      const rawPath = line.slice(3);
      const renamePath = rawPath.includes(" -> ") ? rawPath.split(" -> ").at(-1) ?? rawPath : rawPath;
      return { status, path: renamePath.replace(/^"|"$/g, "") };
    });
}

function findSelectedTextRange(content: string, selectedText: string, input: Anchor) {
  const directStart = content.indexOf(selectedText);
  if (directStart >= 0) return { start: directStart, end: directStart + selectedText.length };

  const hintedStart = input.sourceStart ?? input.start;
  const hintedEnd = input.sourceEnd ?? input.end;
  if (
    typeof hintedStart === "number" &&
    typeof hintedEnd === "number" &&
    hintedStart >= 0 &&
    hintedEnd >= hintedStart &&
    hintedEnd <= content.length &&
    equivalentAnchorText(content.slice(hintedStart, hintedEnd), selectedText)
  ) {
    return { start: hintedStart, end: hintedEnd };
  }

  const whitespaceMatch = findWhitespaceFlexibleRange(content, selectedText);
  if (whitespaceMatch) return whitespaceMatch;
  return null;
}

function findWhitespaceFlexibleRange(content: string, selectedText: string) {
  const pattern = selectedText
    .trim()
    .split(/\s+/)
    .map(escapeRegExp)
    .join("\\s+");
  if (!pattern) return null;
  const match = new RegExp(pattern).exec(content);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

function equivalentAnchorText(left: string, right: string) {
  return normalizeAnchorText(left) === normalizeAnchorText(right);
}

function normalizeAnchorText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveAnchorRange(current: string, anchor: Anchor) {
  const selectedText = anchor.selectedText ?? "";
  if (!selectedText) throw new Error("Selection-based proposal has no selected text anchor.");

  const sourceStart = anchor.sourceStart ?? anchor.start;
  const sourceEnd = anchor.sourceEnd ?? anchor.end;
  if (
    typeof sourceStart === "number" &&
    typeof sourceEnd === "number" &&
    sourceStart >= 0 &&
    sourceEnd >= sourceStart &&
    sourceEnd <= current.length &&
    equivalentAnchorText(current.slice(sourceStart, sourceEnd), selectedText)
  ) {
    return { start: sourceStart, end: sourceEnd };
  }

  const candidates = allAnchorOccurrences(current, selectedText);
  if (!candidates.length) throw new Error("Anchored text was not found in the current document.");
  if (!anchor.contextBefore && !anchor.contextAfter) return candidates[0];

  return candidates
    .map((candidate) => ({
      candidate,
      score:
        contextScore(current.slice(Math.max(0, candidate.start - 160), candidate.start), anchor.contextBefore, "before") +
        contextScore(current.slice(candidate.end, Math.min(current.length, candidate.end + 160)), anchor.contextAfter, "after")
    }))
    .sort((a, b) => b.score - a.score)[0].candidate;
}

function allAnchorOccurrences(current: string, selectedText: string) {
  const found: Array<{ start: number; end: number }> = [];
  let index = current.indexOf(selectedText);
  while (index >= 0) {
    found.push({ start: index, end: index + selectedText.length });
    index = current.indexOf(selectedText, index + Math.max(1, selectedText.length));
  }
  if (found.length) return found;
  const match = findWhitespaceFlexibleRange(current, selectedText);
  return match ? [match] : [];
}

function contextScore(actual: string, expected: string | undefined, side: "before" | "after") {
  if (!expected) return 0;
  const normalizedActual = normalizeAnchorText(actual);
  const normalizedExpected = normalizeAnchorText(expected);
  if (!normalizedActual || !normalizedExpected) return 0;
  if (side === "before" && normalizedActual.endsWith(normalizedExpected)) return normalizedExpected.length;
  if (side === "after" && normalizedActual.startsWith(normalizedExpected)) return normalizedExpected.length;
  let score = 0;
  const max = Math.min(normalizedActual.length, normalizedExpected.length);
  for (let length = 1; length <= max; length += 1) {
    const actualSlice =
      side === "before" ? normalizedActual.slice(normalizedActual.length - length) : normalizedActual.slice(0, length);
    const expectedSlice =
      side === "before" ? normalizedExpected.slice(normalizedExpected.length - length) : normalizedExpected.slice(0, length);
    if (actualSlice === expectedSlice) score = length;
  }
  return score;
}

function applyProposal(current: string, anchor: Anchor, proposal: Proposal) {
  if (proposal.operation === "replace_document") return proposal.replacement ?? "";
  const range = resolveAnchorRange(current, anchor);
  if (proposal.operation === "replace_selection") {
    return `${current.slice(0, range.start)}${proposal.replacement ?? ""}${current.slice(range.end)}`;
  }
  if (proposal.operation === "insert_after_selection") {
    return `${current.slice(0, range.end)}${proposal.replacement ?? ""}${current.slice(range.end)}`;
  }
  if (proposal.operation === "delete_selection") {
    return `${current.slice(0, range.start)}${current.slice(range.end)}`;
  }
  return current;
}

function markChangedTextProposalsStale(threads: Thread[], acceptedThread: Thread, oldContent: string, newContent: string) {
  if (oldContent === newContent) return;
  for (const thread of threads) {
    if (thread.id === acceptedThread.id || thread.documentPath !== acceptedThread.documentPath) continue;
    if (!["open", "in_discussion"].includes(thread.status)) continue;
    const text = thread.anchor.selectedText;
    if (text && oldContent.includes(text) && !newContent.includes(text)) {
      thread.status = "stale";
      thread.updatedAt = new Date().toISOString();
    }
  }
}

function findThread(threads: Thread[], threadId: string) {
  const thread = threads.find((candidate) => candidate.id === threadId);
  if (!thread) throw new Error("Thread not found.");
  return thread;
}

async function readThreadFiles(threadsDir: string) {
  if (!(await exists(threadsDir))) return [];
  const entries = await fs.readdir(threadsDir, { withFileTypes: true });
  return Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => readJson<Thread>(path.join(threadsDir, entry.name)))
  );
}

function threadFileName(threadId: string) {
  return `${encodeURIComponent(threadId)}.json`;
}

function sortThreads(threads: Thread[]) {
  return threads
    .slice()
    .sort(
      (a, b) =>
        new Date(b.updatedAt ?? b.createdAt).getTime() - new Date(a.updatedAt ?? a.createdAt).getTime() ||
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
        a.id.localeCompare(b.id)
    );
}

function findAgentJob(jobs: AgentJob[], jobId: string) {
  const job = jobs.find((candidate) => candidate.id === jobId);
  if (!job) throw new Error("Agent job not found.");
  return job;
}

function ownerActor(): Actor {
  return {
    id: "human-owner",
    name: "Owner",
    type: "human",
    permissions: ["comment", "propose", "accept", "reject", "manage_agents", "manage_repo"]
  };
}

const CODEX_ASK_ARGS =
  "--ask-for-approval never --sandbox read-only exec --ephemeral --skip-git-repo-check -o {outputPath} {promptStdin}";
const CODEX_EDIT_ARGS =
  "--ask-for-approval never --sandbox workspace-write --cd {repoPath} exec --ephemeral --skip-git-repo-check -o {outputPath} {promptStdin}";
const CLAUDE_ASK_ARGS = "-p --no-session-persistence --permission-mode default --output-format text {prompt}";
const CLAUDE_EDIT_ARGS = "-p --no-session-persistence --permission-mode acceptEdits --output-format text {prompt}";

function defaultAiProviders(): Record<string, AiProviderConfig> {
  return {
    codexCli: {
      enabled: false,
      command: "codex",
      args: CODEX_ASK_ARGS,
      askArgs: CODEX_ASK_ARGS,
      editArgs: CODEX_EDIT_ARGS,
      permissions: ["comment", "propose"]
    },
    claudeCode: {
      enabled: false,
      command: "claude",
      args: CLAUDE_ASK_ARGS,
      askArgs: CLAUDE_ASK_ARGS,
      editArgs: CLAUDE_EDIT_ARGS,
      permissions: ["comment", "propose"]
    }
  };
}

function normalizeAiProviders(configured: Record<string, AiProviderConfig>) {
  const defaults = defaultAiProviders();
  const providers: Record<string, AiProviderConfig> = { ...defaults, ...configured };
  for (const [id, config] of Object.entries(providers)) {
    providers[id] = {
      ...(defaults[id] ?? { enabled: false, command: id, args: "{prompt}", permissions: ["comment", "propose"] }),
      ...config,
      args: shouldUseRecommendedProviderArgs(id, config.args) ? (defaults[id]?.args ?? config.args) : config.args,
      askArgs: shouldUseRecommendedProviderArgs(id, config.askArgs ?? config.args)
        ? defaults[id]?.askArgs
        : config.askArgs ?? config.args,
      editArgs: shouldUseRecommendedProviderArgs(id, config.editArgs ?? config.args)
        ? defaults[id]?.editArgs
        : config.editArgs ?? config.args,
      permissions: config.permissions?.length ? config.permissions : ["comment", "propose"]
    };
  }
  return providers;
}

function normalizeBookSettings(settings: BookSettings): BookSettings {
  const documents = settings.documents.map((doc) => ({
    ...doc,
    path: sanitizeRelativeMarkdownPath(doc.path)
  }));
  const seenDocumentPaths = new Set<string>();
  for (const document of documents) {
    if (seenDocumentPaths.has(document.path)) throw new Error(`Duplicate document path in settings: ${document.path}`);
    seenDocumentPaths.add(document.path);
  }

  return {
    ...settings,
    notion: settings.notion ?? defaultNotionSettings(),
    parts: settings.parts ?? [],
    documents,
    aiProviders: normalizeAiProviders(settings.aiProviders ?? {})
  };
}

function normalizeThreadRecord(thread: Thread): Thread {
  const documentPath = sanitizeRelativeMarkdownPath(thread.documentPath);
  return {
    ...thread,
    documentPath,
    anchor: {
      ...thread.anchor,
      documentPath: sanitizeRelativeMarkdownPath(thread.anchor?.documentPath ?? documentPath)
    }
  };
}

function shouldUseRecommendedProviderArgs(providerId: string, args: string | undefined) {
  const trimmed = args?.trim() ?? "";
  if (!trimmed) return true;
  if (providerId === "codexCli") {
    return (
      trimmed === "exec {prompt}" ||
      trimmed === CODEX_ASK_ARGS ||
      trimmed === CODEX_EDIT_ARGS ||
      trimmed ===
        "exec --ephemeral --skip-git-repo-check --sandbox read-only --ask-for-approval never --output-schema {schemaPath} -o {outputPath} {promptStdin}" ||
      trimmed ===
        "--ask-for-approval never exec --ephemeral --skip-git-repo-check --sandbox read-only --output-schema {schemaPath} -o {outputPath} {promptStdin}" ||
      trimmed.includes("--output-schema") ||
      trimmed.includes("{schemaPath}")
    );
  }
  if (providerId === "claudeCode") {
    return (
      trimmed === "-p {prompt}" ||
      trimmed === CLAUDE_ASK_ARGS ||
      trimmed === CLAUDE_EDIT_ARGS ||
      trimmed.includes("--json-schema") ||
      trimmed.includes("{jsonSchema}")
    );
  }
  return false;
}

function formatProviderName(id: string) {
  if (id === "codexCli") return "Codex";
  if (id === "claudeCode") return "Claude";
  return id
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function defaultNotionSettings(): NotionSettings {
  return {
    enabled: false,
    parentPageId: "",
    documentPageIds: {}
  };
}

function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Unknown error";
}

function normalizeNotionId(value: string) {
  const trimmed = value.trim();
  const compactId = trimmed.match(/[0-9a-fA-F]{32}/)?.[0];
  const dashedId = trimmed.match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/)?.[0];
  return (compactId ?? dashedId ?? trimmed).replace(/-/g, "");
}

function ensureMarkdownTitle(content: string, title: string) {
  return content.match(/^#\s+/m) ? content : `# ${title}\n\n${content}`;
}

async function createNotionMarkdownPage(parentPageId: string, markdown: string, token: string) {
  return notionRequest<{ id: string; url?: string }>("/v1/pages", token, {
    method: "POST",
    body: {
      parent: { page_id: parentPageId },
      markdown
    }
  });
}

async function replaceNotionPageMarkdown(pageId: string, markdown: string, token: string) {
  const result = await notionRequest<{ id: string }>(`/v1/pages/${pageId}/markdown`, token, {
    method: "PATCH",
    body: {
      type: "replace_content",
      replace_content: {
        new_str: markdown
      }
    }
  });
  return { id: result.id, url: `https://www.notion.so/${result.id.replace(/-/g, "")}` };
}

async function notionRequest<T>(
  endpoint: string,
  token: string,
  options: { method?: string; body?: Record<string, unknown> } = {}
): Promise<T> {
  const response = await fetch(`https://api.notion.com${endpoint}`, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Notion-Version": NOTION_VERSION
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const payload = (await response.json().catch(() => ({}))) as { message?: unknown };
  if (!response.ok) {
    const message = typeof payload.message === "string" ? payload.message : `Notion request failed with ${response.status}`;
    throw new Error(message);
  }
  return payload as T;
}

function sanitizeRelativeMarkdownPath(input: string) {
  return sanitizeRepoRelativePath(input, { extension: ".md", label: "Document path" });
}

function sanitizeRepoRelativePath(
  input: string,
  options: { extension?: string; label?: string } = {}
) {
  const label = options.label ?? "Path";
  if (typeof input !== "string" || !input.trim()) throw new Error(`${label} is required.`);
  if (input.includes("\0")) throw new Error(`${label} cannot contain null bytes.`);
  if (path.isAbsolute(input)) throw new Error(`${label} must be relative to the repo.`);

  const normalizedSlashes = input.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const normalized = path.posix.normalize(normalizedSlashes);
  if (
    !normalized ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../")
  ) {
    throw new Error(`${label} must stay inside the repo.`);
  }
  if (options.extension && !normalized.endsWith(options.extension)) {
    throw new Error(`${label} must end with ${options.extension}.`);
  }
  return normalized;
}

function resolveRepoPath(
  repoPath: string,
  relativePath: string,
  options: { extension?: string; label?: string } = {}
) {
  const clean = sanitizeRepoRelativePath(relativePath, options);
  const root = path.resolve(repoPath);
  const resolved = path.resolve(root, clean);
  if (!isPathInside(root, resolved)) throw new Error(`${options.label ?? "Path"} must stay inside the repo.`);
  return resolved;
}

async function readRepoTextFile(
  repoPath: string,
  relativePath: string,
  options: { extension?: string; label?: string } = {}
) {
  const filePath = resolveRepoPath(repoPath, relativePath, options);
  await assertRealPathInsideRepo(repoPath, filePath);
  return fs.readFile(filePath, "utf8");
}

async function writeRepoTextFile(
  repoPath: string,
  relativePath: string,
  content: string,
  options: { extension?: string; label?: string } = {}
) {
  const filePath = resolveRepoPath(repoPath, relativePath, options);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await assertParentRealPathInsideRepo(repoPath, filePath);
  await fs.writeFile(filePath, content, "utf8");
}

async function assertRealPathInsideRepo(repoPath: string, filePath: string) {
  const [rootReal, fileReal] = await Promise.all([fs.realpath(repoPath), fs.realpath(filePath)]);
  if (!isPathInside(rootReal, fileReal)) throw new Error("Resolved file path escapes the repo.");
}

async function assertParentRealPathInsideRepo(repoPath: string, filePath: string) {
  const [rootReal, parentReal] = await Promise.all([fs.realpath(repoPath), fs.realpath(path.dirname(filePath))]);
  if (!isPathInside(rootReal, parentReal)) throw new Error("Resolved file path escapes the repo.");
}

function isPathInside(root: string, candidate: string) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function listMarkdownFiles(root: string) {
  const found: string[] = [];
  async function walk(directory: string) {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === BOOKTOOL_DIR) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(absolute);
      if (entry.isFile() && entry.name.endsWith(".md")) {
        found.push(sanitizeRelativeMarkdownPath(path.relative(root, absolute)));
      }
    }
  }
  await walk(root);
  return found.sort();
}

function inferTitle(markdownPath: string, content: string) {
  const parsed = matter(content);
  const heading = parsed.content.match(/^#\s+(.+)$/m)?.[1];
  return heading ?? path.basename(markdownPath, ".md");
}

function orderedBookDocuments(settings: BookSettings) {
  const chapters = settings.documents.filter((doc) => doc.type === "chapter");
  if (!chapters.length) {
    return settings.documents.filter((doc) => doc.type !== "note").sort(sortDocumentMeta);
  }

  const partIds = new Set((settings.parts ?? []).map((part) => part.id));
  const ordered: DocumentMeta[] = [];
  for (const part of (settings.parts ?? []).slice().sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))) {
    ordered.push(...chapters.filter((doc) => doc.partId === part.id).sort(sortDocumentMeta));
  }
  ordered.push(...chapters.filter((doc) => !doc.partId || !partIds.has(doc.partId)).sort(sortDocumentMeta));
  return ordered;
}

function sortDocumentMeta(a: DocumentMeta, b: DocumentMeta) {
  return a.order - b.order || a.title.localeCompare(b.title) || a.path.localeCompare(b.path);
}

async function buildBookExportMarkdown(repoPath: string, settings: BookSettings, docs: DocumentMeta[]) {
  const chaptersByPart = new Map<string | undefined, DocumentMeta[]>();
  for (const doc of docs) {
    const key = doc.type === "chapter" ? doc.partId : undefined;
    chaptersByPart.set(key, [...(chaptersByPart.get(key) ?? []), doc]);
  }

  const chunks = [`---\ntitle: ${JSON.stringify(settings.title)}\n---`];
  const parts = (settings.parts ?? []).slice().sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  const hasPartStructure = parts.some((part) => chaptersByPart.has(part.id));

  if (hasPartStructure) {
    for (const part of parts) {
      const partDocs = chaptersByPart.get(part.id) ?? [];
      if (!partDocs.length) continue;
      chunks.push(`# ${part.title}`);
      for (const doc of partDocs) {
        chunks.push(ensureMarkdownTitle(await readRepoTextFile(repoPath, doc.path, { extension: ".md", label: "Document path" }), doc.title));
      }
    }
    for (const doc of chaptersByPart.get(undefined) ?? []) {
      chunks.push(ensureMarkdownTitle(await readRepoTextFile(repoPath, doc.path, { extension: ".md", label: "Document path" }), doc.title));
    }
  } else {
    for (const doc of docs) {
      chunks.push(ensureMarkdownTitle(await readRepoTextFile(repoPath, doc.path, { extension: ".md", label: "Document path" }), doc.title));
    }
  }

  return chunks.join("\n\n\\pagebreak\n\n");
}

async function renderBookExport(
  format: "pdf" | "docx" | "epub",
  title: string,
  markdown: string,
  outPath: string,
  cwd: string
) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "script-studio-export-"));
  const inputPath = path.join(tempDir, "book.md");
  await fs.writeFile(inputPath, markdown, "utf8");
  try {
    const args = [inputPath, "--metadata", `title=${title}`, "-o", outPath];
    if (format === "pdf" && (await commandExists("typst"))) {
      args.splice(args.length - 2, 0, "--pdf-engine=typst");
    }
    await execFileAsync("pandoc", args, { cwd });
    const stat = await fs.stat(outPath);
    if (!stat.size) throw new Error(`Pandoc created an empty ${format.toUpperCase()} export.`);
  } catch (error) {
    throw new Error(`Failed to export ${format.toUpperCase()} with Pandoc: ${errorMessage(error)}`);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function commandExists(command: string) {
  try {
    await execFileAsync(command, ["--version"]);
    return true;
  } catch {
    return false;
  }
}

async function resolveCommandPath(command: string) {
  const trimmed = command.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes(path.sep) || path.isAbsolute(trimmed)) {
    return (await exists(trimmed)) ? trimmed : undefined;
  }
  try {
    const lookupCommand = process.platform === "win32" ? "where" : "which";
    const { stdout } = await execFileAsync(lookupCommand, [trimmed]);
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
  } catch {
    return undefined;
  }
}

async function exists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function stageableGitPaths(repoPath: string, relativePaths: string[]) {
  const stagePaths: string[] = [];
  for (const rawRelativePath of relativePaths) {
    const relativePath = sanitizeRepoRelativePath(rawRelativePath, { label: "Git path" });
    if (await exists(resolveRepoPath(repoPath, relativePath, { label: "Git path" }))) {
      stagePaths.push(relativePath);
      continue;
    }
    try {
      await execFileAsync("git", ["ls-files", "--error-unmatch", "--", relativePath], { cwd: repoPath });
      stagePaths.push(relativePath);
    } catch {
      // Missing and untracked paths cannot be passed to git add.
    }
  }
  return stagePaths;
}

async function readJson<T>(filePath: string, fallback?: T): Promise<T> {
  if (!(await exists(filePath))) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing file: ${filePath}`);
  }
  return JSON.parse(await fs.readFile(filePath, "utf8")) as T;
}

async function writeJson(filePath: string, value: unknown) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function hashContent(content: string) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "book";
}
