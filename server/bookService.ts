import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import matter from "gray-matter";
import { nanoid } from "nanoid";
import type {
  AgentJob,
  Actor,
  Anchor,
  BookSettings,
  BookState,
  DocumentMeta,
  DocumentType,
  DocumentVersion,
  EventRecord,
  LocalSettings,
  NotionSettings,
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
const THREADS_FILE = path.join(INDEX_DIR, "threads.json");
const VERSIONS_FILE = path.join(INDEX_DIR, "versions.json");
const AGENT_JOBS_FILE = path.join(INDEX_DIR, "agent-jobs.json");
const LOCAL_SETTINGS_FILE = path.join(BOOKTOOL_DIR, "local-settings.json");
const BOOKTOOL_GITIGNORE = path.join(BOOKTOOL_DIR, ".gitignore");
const NOTION_VERSION = "2026-03-11";
const AGENT_JOB_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_AGENT_OUTPUT_CHARS = 80_000;

export class BookService {
  private repoPath: string | null = null;
  private agentQueueRunning = new Set<string>();

  async createRepo(repoPath: string, title = "Untitled Book") {
    await fs.mkdir(repoPath, { recursive: true });
    await this.ensureGit(repoPath);
    await fs.mkdir(path.join(repoPath, INDEX_DIR), { recursive: true });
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
    await writeJson(path.join(repoPath, THREADS_FILE), []);
    await writeJson(path.join(repoPath, VERSIONS_FILE), []);
    await writeJson(path.join(repoPath, AGENT_JOBS_FILE), []);
    await this.appendEvent(repoPath, "repo_created", settings.currentActorId, { title });
    await this.commit(repoPath, "Create Script Studio book repo");
    this.repoPath = repoPath;
    return this.getState();
  }

  async openRepo(repoPath: string) {
    if (!(await exists(path.join(repoPath, SETTINGS_FILE)))) {
      throw new Error("This folder is not a Script Studio repo.");
    }
    this.repoPath = repoPath;
    await this.ensureLocalIgnore(repoPath);
    await this.refreshDocumentsFromDisk();
    await this.recoverInterruptedAgentJobs(repoPath);
    void this.processAgentQueue(repoPath);
    return this.getState();
  }

  async getState(): Promise<BookState> {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const documents = await Promise.all(
      settings.documents
        .slice()
        .sort((a, b) => a.order - b.order || a.path.localeCompare(b.path))
        .map(async (doc) => {
          const content = await fs.readFile(path.join(repoPath, doc.path), "utf8");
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
      integrations: {
        notion: {
          hasToken: Boolean((await this.readLocalSettings()).notion?.token)
        }
      }
    };
  }

  async addDocument(input: { path: string; title: string; type: DocumentType; partId?: string; content?: string }) {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const docPath = sanitizeRelativeMarkdownPath(input.path);
    if (settings.documents.some((doc) => doc.path === docPath)) {
      throw new Error("Document already exists in metadata.");
    }
    const absolutePath = path.join(repoPath, docPath);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, input.content ?? `# ${input.title}\n\n`, "utf8");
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
    const settings = await this.readSettings();
    const document = settings.documents.find((doc) => doc.path === input.path);
    if (!document) throw new Error("Document not found.");
    Object.assign(document, { title: input.title, type: input.type, order: input.order });
    await this.writeSettings(settings);
    await this.appendEvent(repoPath, "document_meta_updated", settings.currentActorId, { path: input.path });
    await this.commit(repoPath, `Update document metadata for ${input.path}`);
    return this.getState();
  }

  async addPart(input: { title: string }) {
    const repoPath = this.requireRepo();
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
    const settings = await this.readSettings();
    const now = new Date().toISOString();
    const thread: Thread = {
      id: nanoid(),
      documentPath: input.documentPath,
      status: input.proposal ? "in_discussion" : "open",
      anchor: input.anchor,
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
  }) {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const providerConfig = settings.aiProviders[input.provider];
    if (!providerConfig) throw new Error("Agent provider is not configured.");

    const threads = await this.readThreads();
    const thread = findThread(threads, input.threadId);
    const now = new Date().toISOString();
    const job: AgentJob = {
      id: nanoid(),
      provider: input.provider,
      providerName: formatProviderName(input.provider),
      threadId: input.threadId,
      documentPath: input.documentPath,
      selectedText: input.selectedText,
      instruction: input.instruction,
      status: "queued",
      progress: 0,
      createdAt: now,
      command: `${providerConfig.command} ${providerConfig.args}`.trim()
    };

    thread.items.push({
      id: nanoid(),
      type: "ai_request",
      actorId: settings.currentActorId,
      body: `Queued ${job.providerName} for this request.${input.instruction ? `\n\nRequest: ${input.instruction}` : ""}`,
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

  async setThreadStatus(threadId: string, status: ThreadStatus) {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const threads = await this.readThreads();
    const thread = findThread(threads, threadId);
    thread.status = status;
    thread.updatedAt = new Date().toISOString();
    await this.writeThreads(threads);
    await this.appendEvent(repoPath, "thread_status_changed", settings.currentActorId, { threadId, status });
    await this.commit(repoPath, `Set thread ${threadId} ${status}`);
    return this.getState();
  }

  async acceptProposal(threadId: string, proposalId: string) {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const threads = await this.readThreads();
    const thread = findThread(threads, threadId);
    const proposalItem = thread.items.find((item) => item.proposal?.id === proposalId);
    const proposal = proposalItem?.proposal;
    if (!proposal) throw new Error("Proposal not found.");

    const documentPath = path.join(repoPath, thread.documentPath);
    const current = await fs.readFile(documentPath, "utf8");
    const next = applyProposal(current, thread.anchor, proposal);
    await fs.writeFile(documentPath, next, "utf8");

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
    await this.writeSettings(settings);
    await this.appendEvent(repoPath, "settings_updated", settings.currentActorId, {});
    await this.commit(repoPath, "Update Script Studio settings");
    return this.getState();
  }

  async updateNotionSettings(input: { token?: string; parentPageId: string; enabled: boolean }) {
    const repoPath = this.requireRepo();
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
    const { settings, token, bookSettings } = await this.requireNotion();
    const document = bookSettings.documents.find((doc) => doc.path === documentPath);
    if (!document) throw new Error("Document not found.");
    const content = await fs.readFile(path.join(repoPath, document.path), "utf8");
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
    const { settings, token, bookSettings } = await this.requireNotion();
    const chapters = bookSettings.documents
      .filter((doc) => doc.type === "chapter")
      .sort((a, b) => a.order - b.order);
    const docs = chapters.length ? chapters : bookSettings.documents.filter((doc) => doc.type !== "note");
    const parts = await Promise.all(
      docs.map(async (doc) => ensureMarkdownTitle(await fs.readFile(path.join(repoPath, doc.path), "utf8"), doc.title))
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
    const settings = await this.readSettings();
    const chapters = settings.documents
      .filter((doc) => doc.type === "chapter")
      .sort((a, b) => a.order - b.order);
    const docs = chapters.length ? chapters : settings.documents.filter((doc) => doc.type !== "note");
    const body = await Promise.all(docs.map((doc) => fs.readFile(path.join(repoPath, doc.path), "utf8")));
    const exportDir = path.join(repoPath, BOOKTOOL_DIR, "exports");
    await fs.mkdir(exportDir, { recursive: true });
    const fileName = `${slug(settings.title)}.${format}`;
    const outPath = path.join(exportDir, fileName);
    const combined = body.join("\n\n---\n\n");
    await fs.writeFile(outPath, exportPlaceholder(format, settings.title, combined), "utf8");
    await this.appendEvent(repoPath, "book_exported", settings.currentActorId, { format, path: outPath });
    await this.commit(repoPath, `Export book as ${format.toUpperCase()}`);
    return { path: outPath };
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

    Object.assign(job, { status: "running", progress: 12, startedAt: now, error: undefined });
    await this.writeAgentJobsAt(repoPath, jobs);

    try {
      if (!providerConfig) throw new Error("Agent provider is not configured.");
      if (!providerConfig.enabled) throw new Error(`${job.providerName} is disabled in Settings.`);
      if (!providerConfig.command.trim()) throw new Error(`${job.providerName} has no CLI command configured.`);

      const document = await fs.readFile(path.join(repoPath, job.documentPath), "utf8");
      const prompt = buildAgentPrompt({ settings, job, document });
      const output = await runProviderCommand(repoPath, providerConfig, prompt, {
        jobId: job.id,
        threadId: job.threadId,
        documentPath: job.documentPath,
        selectedText: job.selectedText ?? "",
        instruction: job.instruction
      });
      const trimmedOutput = output.trim();
      if (!trimmedOutput) throw new Error(`${job.providerName} returned an empty response.`);

      const proposal = parseAgentProposal(trimmedOutput, job.selectedText);
      const proposalId = proposal.id;
      const completedAt = new Date().toISOString();

      const threads = await this.readThreadsAt(repoPath);
      const thread = findThread(threads, job.threadId);
      thread.items.push({
        id: nanoid(),
        type: "proposal",
        actorId: job.provider,
        body: proposal.rationale || `${job.providerName} proposed an edit.`,
        proposal,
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
        proposalId,
        error: undefined
      });
      await this.writeAgentJobsAt(repoPath, jobs);
      await this.appendEvent(repoPath, "agent_request_completed", job.provider, {
        jobId,
        threadId: job.threadId,
        proposalId
      });
      await this.commit(repoPath, `Complete agent request ${jobId}`);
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
      await this.commit(repoPath, `Fail agent request ${jobId}`);
    }
  }

  private async refreshDocumentsFromDisk() {
    const repoPath = this.requireRepo();
    const settings = await this.readSettings();
    const allMarkdown = await listMarkdownFiles(repoPath);
    const known = new Set(settings.documents.map((doc) => doc.path));
    for (const markdownPath of allMarkdown) {
      if (known.has(markdownPath)) continue;
      const content = await fs.readFile(path.join(repoPath, markdownPath), "utf8");
      settings.documents.push({
        path: markdownPath,
        title: inferTitle(markdownPath, content),
        type: markdownPath === "summary.md" ? "summary" : "note",
        order: settings.documents.length
      });
    }
    await this.writeSettings(settings);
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
    settings.notion ??= defaultNotionSettings();
    settings.parts ??= [];
    settings.aiProviders = { ...defaultAiProviders(), ...(settings.aiProviders ?? {}) };
    return settings;
  }

  private async writeSettings(settings: BookSettings) {
    await writeJson(path.join(this.requireRepo(), SETTINGS_FILE), settings);
  }

  private async readThreads() {
    return this.readThreadsAt(this.requireRepo());
  }

  private async readThreadsAt(repoPath: string) {
    return readJson<Thread[]>(path.join(repoPath, THREADS_FILE), []);
  }

  private async writeThreads(threads: Thread[]) {
    await this.writeThreadsAt(this.requireRepo(), threads);
  }

  private async writeThreadsAt(repoPath: string, threads: Thread[]) {
    await writeJson(path.join(repoPath, THREADS_FILE), threads);
  }

  private async readVersions() {
    return readJson<DocumentVersion[]>(path.join(this.requireRepo(), VERSIONS_FILE), []);
  }

  private async writeVersions(versions: DocumentVersion[]) {
    await writeJson(path.join(this.requireRepo(), VERSIONS_FILE), versions);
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

  private async ensureLocalIgnore(repoPath: string) {
    await fs.mkdir(path.join(repoPath, BOOKTOOL_DIR), { recursive: true });
    const ignorePath = path.join(repoPath, BOOKTOOL_GITIGNORE);
    const current = (await exists(ignorePath)) ? await fs.readFile(ignorePath, "utf8") : "";
    if (!current.includes("local-settings.json")) {
      await fs.writeFile(ignorePath, `${current}${current.endsWith("\n") || !current ? "" : "\n"}local-settings.json\n`, "utf8");
    }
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

  private async commit(repoPath: string, message: string) {
    await execFileAsync("git", ["add", "-A"], { cwd: repoPath });
    const { stdout } = await execFileAsync("git", ["status", "--porcelain"], { cwd: repoPath });
    if (!stdout.trim()) return;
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
  }

  private async currentCommit(repoPath: string) {
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: repoPath });
    return stdout.trim();
  }
}

function buildAgentPrompt({ settings, job, document }: { settings: BookSettings; job: AgentJob; document: string }) {
  const documentContext = job.selectedText ? excerptAroundSelection(document, job.selectedText) : document.slice(0, 60_000);
  return [
    `You are ${job.providerName}, an editing agent working in Script Studio.`,
    `Book: ${settings.title}`,
    `Document: ${job.documentPath}`,
    "",
    "End-user request:",
    job.instruction,
    "",
    job.selectedText
      ? ["Selected manuscript text:", job.selectedText].join("\n")
      : "No text selection was provided; consider the full document.",
    "",
    job.selectedText ? "Document context:" : "Full document:",
    documentContext,
    "",
    "Return either JSON or plain text.",
    "Preferred JSON shape:",
    JSON.stringify(
      {
        operation: job.selectedText ? "replace_selection" : "replace_document",
        replacement: "the edited manuscript text",
        rationale: "short explanation"
      },
      null,
      2
    ),
    "",
    "If you return plain text, it will be used directly as the replacement."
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
  cwd: string,
  config: { command: string; args: string },
  prompt: string,
  context: Record<string, string>
) {
  const command = config.command.trim();
  const { args } = buildCommandArgs(config.args, prompt, context);
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeout = setTimeout(() => {
      settled = true;
      child.kill("SIGTERM");
      reject(new Error(`Agent command timed out after ${Math.round(AGENT_JOB_TIMEOUT_MS / 60000)} minutes.`));
    }, AGENT_JOB_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      stdout = appendBounded(stdout, String(chunk));
    });
    child.stderr.on("data", (chunk) => {
      stderr = appendBounded(stderr, String(chunk));
    });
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
        resolve(stdout || stderr);
      } else {
        reject(new Error(stderr.trim() || stdout.trim() || `Agent command exited with code ${code ?? "unknown"}.`));
      }
    });
  });
}

function buildCommandArgs(argsText: string, prompt: string, context: Record<string, string>) {
  const tokens = splitCommandArgs(argsText);
  const replacements: Record<string, string> = { ...context, prompt };
  let usedPrompt = false;
  const args = tokens.map((token) =>
    token.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
      if (key === "prompt") usedPrompt = true;
      return replacements[key] ?? match;
    })
  );
  if (!usedPrompt) args.push(prompt);
  return { args };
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

function parseAgentProposal(output: string, selectedText?: string): Proposal {
  const parsed = parseJsonObject(output);
  const operation = proposalOperationFromValue(parsed?.operation, selectedText);
  const replacement =
    typeof parsed?.replacement === "string"
      ? parsed.replacement
      : typeof parsed?.text === "string"
        ? parsed.text
        : typeof parsed?.content === "string"
          ? parsed.content
          : output;
  const rationale =
    typeof parsed?.rationale === "string"
      ? parsed.rationale
      : typeof parsed?.reason === "string"
        ? parsed.reason
        : undefined;
  return {
    id: nanoid(),
    operation,
    replacement,
    rationale
  };
}

function parseJsonObject(value: string): Record<string, unknown> | null {
  const trimmed = value.trim();
  const candidates = [
    trimmed,
    trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1]?.trim(),
    trimmed.match(/\{[\s\S]*\}/)?.[0]?.trim()
  ].filter((candidate): candidate is string => Boolean(candidate));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // Keep trying less strict candidates.
    }
  }
  return null;
}

function proposalOperationFromValue(value: unknown, selectedText?: string): Proposal["operation"] {
  const allowed: Proposal["operation"][] = [
    "replace_selection",
    "insert_after_selection",
    "delete_selection",
    "replace_document"
  ];
  return typeof value === "string" && allowed.includes(value as Proposal["operation"])
    ? (value as Proposal["operation"])
    : selectedText
      ? "replace_selection"
      : "replace_document";
}

function applyProposal(current: string, anchor: Anchor, proposal: Proposal) {
  if (proposal.operation === "replace_document") return proposal.replacement ?? "";
  const selectedText = anchor.selectedText ?? "";
  if (!selectedText) throw new Error("Selection-based proposal has no selected text anchor.");
  const index = current.indexOf(selectedText);
  if (index < 0) throw new Error("Anchored text was not found in the current document.");
  if (proposal.operation === "replace_selection") {
    return `${current.slice(0, index)}${proposal.replacement ?? ""}${current.slice(index + selectedText.length)}`;
  }
  if (proposal.operation === "insert_after_selection") {
    return `${current.slice(0, index + selectedText.length)}${proposal.replacement ?? ""}${current.slice(index + selectedText.length)}`;
  }
  if (proposal.operation === "delete_selection") {
    return `${current.slice(0, index)}${current.slice(index + selectedText.length)}`;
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

function defaultAiProviders() {
  return {
    codexCli: { enabled: false, command: "codex", args: "exec {prompt}", permissions: ["comment", "propose"] },
    claudeCode: { enabled: false, command: "claude", args: "-p {prompt}", permissions: ["comment", "propose"] }
  };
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
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof payload.message === "string" ? payload.message : `Notion request failed with ${response.status}`;
    throw new Error(message);
  }
  return payload as T;
}

function sanitizeRelativeMarkdownPath(input: string) {
  const clean = input.replace(/^\/+/, "");
  if (clean.includes("..")) throw new Error("Document path must stay inside the repo.");
  if (!clean.endsWith(".md")) throw new Error("Document path must end with .md.");
  return clean;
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
        found.push(path.relative(root, absolute));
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

async function exists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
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

function exportPlaceholder(format: string, title: string, markdown: string) {
  return [
    `Script Studio ${format.toUpperCase()} export placeholder`,
    `Title: ${title}`,
    "",
    "Install a production renderer such as Pandoc to replace this V1 stub with binary output.",
    "",
    markdown
  ].join("\n");
}
