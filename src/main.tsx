import React from "react";
import { createRoot } from "react-dom/client";
import { marked } from "marked";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CheckCircle2,
  Clock,
  Cloud,
  Copy,
  FileText,
  FilePlus,
  Folder,
  FolderPlus,
  FolderOpen,
  History,
  Library,
  ListOrdered,
  Loader2,
  MessageSquarePlus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Upload,
  X,
  XCircle
} from "lucide-react";
import "./styles.css";

type DocumentType = "summary" | "chapter" | "note";
type Status = "open" | "in_discussion" | "accepted" | "rejected" | "resolved" | "superseded" | "stale";
type Operation = "replace_selection" | "insert_after_selection" | "delete_selection" | "replace_document";
type AgentJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
type AgentRequestMode = "ask" | "edit";

interface DocumentMeta {
  path: string;
  title: string;
  type: DocumentType;
  order: number;
  partId?: string;
  content: string;
  hash: string;
}

interface BookPart {
  id: string;
  title: string;
  order: number;
  collapsed?: boolean;
}

interface Anchor {
  type: "selection" | "block" | "document" | "proposal";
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
}

interface Proposal {
  id: string;
  operation: Operation;
  replacement?: string;
  rationale?: string;
}

interface ThreadItem {
  id: string;
  type: "comment" | "question" | "ai_request" | "proposal" | "decision";
  actorId: string;
  body: string;
  createdAt: string;
  proposal?: Proposal;
}

interface Thread {
  id: string;
  documentPath: string;
  status: Status;
  anchor: Anchor;
  items: ThreadItem[];
  createdAt: string;
  updatedAt: string;
}

interface Version {
  id: string;
  commitHash: string;
  documentPath: string;
  contentHash: string;
  actorId: string;
  proposalId?: string;
  createdAt: string;
}

interface AgentJob {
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

interface AiProviderRuntime {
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

interface PendingChange {
  path: string;
  status: string;
}

interface SettingsState {
  title: string;
  currentActorId: string;
  actors: Array<{ id: string; name: string; type: string; permissions: string[] }>;
  aiProviders: Record<
    string,
    { enabled: boolean; command: string; args: string; askArgs?: string; editArgs?: string; permissions: string[] }
  >;
  notion?: {
    enabled: boolean;
    parentPageId: string;
    documentPageIds: Record<string, string>;
    bookPageId?: string;
  };
  parts?: BookPart[];
  documents: Array<Omit<DocumentMeta, "content" | "hash">>;
  schemaVersion: 1;
}

interface BookState {
  repoPath: string;
  settings: SettingsState;
  documents: DocumentMeta[];
  threads: Thread[];
  versions: Version[];
  agentJobs: AgentJob[];
  pendingChanges: PendingChange[];
  integrations: {
    notion: {
      hasToken: boolean;
    };
    aiProviders: AiProviderRuntime[];
  };
}

interface DirectoryListing {
  path: string;
  parentPath: string | null;
  directories: Array<{ name: string; path: string }>;
  isScriptStudioRepo: boolean;
}

interface PickedFolder {
  path: string;
}

interface AgentOption {
  id: string;
  name: string;
  enabled: boolean;
  configured: boolean;
  available: boolean;
  ready: boolean;
  reason?: string;
}

interface DocumentHighlight {
  id: string;
  text: string;
  active: boolean;
  variant?: "thread" | "draft";
}

interface SelectionToolbarState {
  selectedText: string;
  top: number;
  left: number;
  placement: "side" | "above";
}

interface SelectionCommentDraft {
  selectedText: string;
  documentPath: string;
}

const api = {
  async request<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) }
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? payload.message ?? "Request failed");
    return payload;
  }
};

const DEFAULT_REPO_PATH = "/tmp/script-studio-book";
const DEFAULT_BOOK_TITLE = "New Manuscript";
const RECENT_REPOS_KEY = "script-studio.recentRepos";
const REPO_SLUGS_KEY = "script-studio.repoSlugs";
const SIDEBAR_WIDTHS_KEY = "script-studio.sidebarWidths";
const READER_FONT_SIZE_KEY = "script-studio.readerFontSize";

function App() {
  const documentRef = React.useRef<HTMLElement | null>(null);
  const selectionToolbarRef = React.useRef<HTMLDivElement | null>(null);
  const selectionCommentComposerRef = React.useRef<HTMLElement | null>(null);
  const selectionCommentInputRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [state, setState] = React.useState<BookState | null>(null);
  const [activePath, setActivePath] = React.useState<string>("");
  const [repoPath, setRepoPath] = React.useState(DEFAULT_REPO_PATH);
  const [title, setTitle] = React.useState(DEFAULT_BOOK_TITLE);
  const [error, setError] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [leftOpen, setLeftOpen] = React.useState(true);
  const [leftPreviewOpen, setLeftPreviewOpen] = React.useState(false);
  const [rightOpen, setRightOpen] = React.useState(true);
  const [theme, setTheme] = React.useState<"dark" | "light">("dark");
  const [focusedThreadId, setFocusedThreadId] = React.useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [repoSwitcherOpen, setRepoSwitcherOpen] = React.useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = React.useState(false);
  const [pickerPath, setPickerPath] = React.useState(DEFAULT_REPO_PATH);
  const [pickerListing, setPickerListing] = React.useState<DirectoryListing | null>(null);
  const [switchRepoPath, setSwitchRepoPath] = React.useState(DEFAULT_REPO_PATH);
  const [recentRepos, setRecentRepos] = React.useState<string[]>(() => readRecentRepos());
  const [sidebarWidths, setSidebarWidths] = React.useState(() => readSidebarWidths());
  const [resizingSidebar, setResizingSidebar] = React.useState<"left" | "right" | null>(null);
  const [readerFontSize, setReaderFontSize] = React.useState(() => readReaderFontSize());
  const [readerAtTop, setReaderAtTop] = React.useState(true);
  const [selectionToolbar, setSelectionToolbar] = React.useState<SelectionToolbarState | null>(null);
  const [selectionCommentDraft, setSelectionCommentDraft] = React.useState<SelectionCommentDraft | null>(null);
  const [selectionComment, setSelectionComment] = React.useState("");
  const [selectionAction, setSelectionAction] = React.useState<"comment" | "fact-check" | null>(null);
  const [hoveredDocument, setHoveredDocument] = React.useState<{ doc: DocumentMeta; top: number; left: number } | null>(null);

  React.useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  React.useEffect(() => {
    if (leftOpen) setLeftPreviewOpen(false);
  }, [leftOpen]);

  React.useEffect(() => {
    if (!resizingSidebar) return;
    document.body.classList.add("is-resizing-sidebar");
    function onPointerMove(event: PointerEvent) {
      setSidebarWidths((current) => {
        const next =
          resizingSidebar === "left"
            ? { ...current, left: clamp(event.clientX, 220, 440) }
            : { ...current, right: clamp(window.innerWidth - event.clientX, 280, 560) };
        localStorage.setItem(SIDEBAR_WIDTHS_KEY, JSON.stringify(next));
        return next;
      });
    }
    function onPointerUp() {
      setResizingSidebar(null);
      document.body.classList.remove("is-resizing-sidebar");
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp, { once: true });
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      document.body.classList.remove("is-resizing-sidebar");
    };
  }, [resizingSidebar]);

  React.useEffect(() => {
    const slug = readCurrentRepoSlug();
    if (!slug) {
      void api
        .request<BookState>("/api/state")
        .then((nextState) => {
          if (nextState.documents.length > 0) {
            void load(nextState);
          }
        })
        .catch(() => {
          // No repo is open yet; keep the welcome screen.
        });
      return;
    }
    const path = readRepoSlugMap()[slug];
    if (!path) {
      setError(`No local repo is known for /script/${slug}. Open it once to link this URL.`);
      return;
    }
    void openRepoAt(path, { updateUrl: false });
  }, []);

  const activeDoc = state?.documents.find((doc) => doc.path === activePath) ?? state?.documents[0];
  const visibleThreads =
    state?.threads.filter((thread) => {
      const matchesDoc = activeDoc ? thread.documentPath === activeDoc.path : true;
      const isHidden = ["accepted", "rejected", "resolved", "superseded"].includes(thread.status);
      return matchesDoc && !isHidden;
    }) ?? [];

  React.useEffect(() => {
    clearSelectionToolbar();
    clearSelectionCommentDraft();
  }, [activeDoc?.path, settingsOpen]);

  React.useEffect(() => {
    if (focusedThreadId && !visibleThreads.some((thread) => thread.id === focusedThreadId)) {
      setFocusedThreadId(null);
    }
  }, [focusedThreadId, visibleThreads]);

  React.useEffect(() => {
    if (!selectionToolbar) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target instanceof Node ? event.target : null;
      if (!target) return;
      if (selectionToolbarRef.current?.contains(target)) return;
      if (documentRef.current?.contains(target)) return;
      clearSelectionToolbar();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") clearSelectionToolbar();
    }
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selectionToolbar]);

  React.useEffect(() => {
    if (!selectionCommentDraft) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target instanceof Node ? event.target : null;
      if (!target) return;
      if (selectionCommentComposerRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".selection-draft-anchor")) return;
      clearSelectionCommentDraft();
      window.getSelection()?.removeAllRanges();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        clearSelectionCommentDraft();
        window.getSelection()?.removeAllRanges();
      }
    }
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selectionCommentDraft]);

  React.useEffect(() => {
    if (!selectionCommentDraft || !rightOpen) return;
    const frame = window.requestAnimationFrame(() => selectionCommentInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [selectionCommentDraft, rightOpen]);

  const agentOptions = React.useMemo(
    () => buildAgentOptions(state?.integrations.aiProviders, state?.settings),
    [state?.integrations.aiProviders, state?.settings]
  );
  const actorNameById = React.useMemo(() => {
    const entries: Array<[string, string]> = (state?.settings.actors ?? []).map((actor) => [actor.id, actor.name]);
    for (const [id] of Object.entries(state?.settings.aiProviders ?? {})) {
      entries.push([id, formatProviderName(id)]);
    }
    return new Map(entries);
  }, [state?.settings.actors, state?.settings.aiProviders]);
  const hasActiveAgentJobs = state?.agentJobs.some((job) => isAgentJobActive(job.status)) ?? false;
  const chapterAgentJobsByPath = React.useMemo(
    () => sidebarChapterAgentJobsByPath(state?.agentJobs ?? []),
    [state?.agentJobs]
  );
  const pendingDocumentChanges =
    state?.pendingChanges.filter((change) => state.settings.documents.some((doc) => doc.path === change.path)) ?? [];
  const hasPendingDocumentChanges = pendingDocumentChanges.length > 0;

  React.useEffect(() => {
    if (!state || !hasActiveAgentJobs) return;
    const timer = window.setInterval(() => {
      void api
        .request<BookState>("/api/state")
        .then(load)
        .catch((err) => setError(errorMessage(err)));
    }, 2000);
    return () => window.clearInterval(timer);
  }, [state?.repoPath, hasActiveAgentJobs]);
  const documentHtml = React.useMemo(() => {
    const highlights: DocumentHighlight[] = visibleThreads
      .filter((thread) => thread.anchor.type === "selection" && thread.anchor.selectedText)
      .map((thread) => ({
        id: thread.id,
        text: thread.anchor.selectedText ?? "",
        active: thread.id === focusedThreadId,
        variant: "thread"
      }));
    if (selectionCommentDraft && selectionCommentDraft.documentPath === activeDoc?.path) {
      highlights.unshift({
        id: "selection-draft",
        text: selectionCommentDraft.selectedText,
        active: true,
        variant: "draft"
      });
    }
    return renderDocumentHtml(activeDoc?.content ?? "", highlights);
  }, [activeDoc?.content, activeDoc?.path, focusedThreadId, selectionCommentDraft, visibleThreads]);

  const searchResults = React.useMemo(() => {
    if (!state || !query.trim()) return [];
    const needle = query.toLowerCase();
    return state.documents.filter((doc) =>
      [doc.title, doc.path, doc.content].some((field) => field.toLowerCase().includes(needle))
    );
  }, [state, query]);

  const sidebarGroups = React.useMemo(() => {
    if (!state) return { summaries: [], parts: [], unpartedChapters: [], notes: [] };
    const summaries = state.documents.filter((doc) => doc.type === "summary").sort(sortDocuments);
    const notes = state.documents.filter((doc) => doc.type === "note").sort(sortDocuments);
    const chapters = state.documents.filter((doc) => doc.type === "chapter");
    const parts = (state.settings.parts ?? [])
      .slice()
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
      .map((part) => ({
        ...part,
        chapters: chapters.filter((doc) => doc.partId === part.id).sort(sortDocuments)
      }));
    const knownPartIds = new Set(parts.map((part) => part.id));
    const unpartedChapters = chapters.filter((doc) => !doc.partId || !knownPartIds.has(doc.partId)).sort(sortDocuments);
    return { summaries, parts, unpartedChapters, notes };
  }, [state]);

  async function load(nextState: BookState) {
    setState(nextState);
    setActivePath((current) => current || nextState.documents[0]?.path || "");
    setRepoPath(nextState.repoPath);
    setSwitchRepoPath(nextState.repoPath);
    rememberRepo(nextState.repoPath, setRecentRepos);
    setError("");
  }

  async function createRepo() {
    const resolvedRepoPath = repoPath.trim() || DEFAULT_REPO_PATH;
    const resolvedTitle = title.trim() || DEFAULT_BOOK_TITLE;
    setRepoPath(resolvedRepoPath);
    setTitle(resolvedTitle);
    try {
      const nextState = await api.request<BookState>("/api/repos/create", {
          method: "POST",
          body: JSON.stringify({ repoPath: resolvedRepoPath, title: resolvedTitle })
      });
      await load(nextState);
      syncRepoUrl(nextState);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function openRepo() {
    await pickAndOpenRepo();
  }

  async function openRepoAt(path: string, options: { updateUrl?: boolean } = {}) {
    const resolvedRepoPath = path.trim() || DEFAULT_REPO_PATH;
    setRepoPath(resolvedRepoPath);
    setSwitchRepoPath(resolvedRepoPath);
    try {
      const nextState = await api.request<BookState>("/api/repos/open", {
          method: "POST",
          body: JSON.stringify({ repoPath: resolvedRepoPath })
      });
      await load(nextState);
      if (options.updateUrl !== false) syncRepoUrl(nextState);
      setRepoSwitcherOpen(false);
      setFolderPickerOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function openFolderPicker(startPath?: string) {
    setFolderPickerOpen(true);
    await listDirectory(startPath?.trim() || repoPath.trim() || DEFAULT_REPO_PATH, true);
  }

  async function pickAndOpenRepo() {
    try {
      const picked = await api.request<PickedFolder>("/api/filesystem/pick-folder", { method: "POST" });
      await openRepoAt(picked.path);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function listDirectory(path: string, fallbackToHome = false) {
    try {
      const listing = await api.request<DirectoryListing>(`/api/filesystem/list?path=${encodeURIComponent(path)}`);
      setPickerListing(listing);
      setPickerPath(listing.path);
      setError("");
    } catch (err) {
      if (fallbackToHome) {
        try {
          const home = await api.request<{ path: string }>("/api/filesystem/home");
          const listing = await api.request<DirectoryListing>(`/api/filesystem/list?path=${encodeURIComponent(home.path)}`);
          setPickerListing(listing);
          setPickerPath(listing.path);
          setError("");
          return;
        } catch (homeErr) {
          setError(errorMessage(homeErr));
          return;
        }
      }
      setError(errorMessage(err));
    }
  }

  async function addChapter() {
    const newDoc = nextChapterDraft(state);
    try {
      const defaultPartId = state?.settings.parts?.[0]?.id;
      const next = await api.request<BookState>("/api/documents", {
        method: "POST",
        body: JSON.stringify({ ...newDoc, partId: defaultPartId })
      });
      await load(next);
      setActivePath(newDoc.path);
      setSettingsOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function addPart() {
    try {
      await load(
        await api.request<BookState>("/api/parts", {
          method: "POST",
          body: JSON.stringify({ title: nextPartTitle(state) })
        })
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function togglePart(part: BookPart) {
    try {
      await load(
        await api.request<BookState>(`/api/parts/${part.id}`, {
          method: "PATCH",
          body: JSON.stringify({ collapsed: !part.collapsed })
        })
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function movePart(partId: string, direction: -1 | 1) {
    if (!state) return;
    const parts = reorderById(state.settings.parts ?? [], partId, direction);
    if (!parts) return;
    await saveSettingsWithSidebarOrder({ ...state.settings, parts });
  }

  async function moveDocument(path: string, direction: -1 | 1) {
    if (!state) return;
    const documents = reorderDocumentByPath(state.settings.documents, path, direction);
    if (!documents) return;
    await saveSettingsWithSidebarOrder({ ...state.settings, documents });
  }

  async function saveSettingsWithSidebarOrder(nextSettings: SettingsState) {
    try {
      await load(
        await api.request<BookState>("/api/settings", {
          method: "PUT",
          body: JSON.stringify(normalizeSidebarOrder(nextSettings))
        })
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function submitHumanProposal(thread: Thread, input: { operation: Operation; replacement?: string; rationale?: string }) {
    const rationale = input.rationale?.trim();
    try {
      await load(
        await api.request<BookState>(`/api/threads/${thread.id}/items`, {
          method: "POST",
          body: JSON.stringify({
            type: "proposal",
            body: rationale || "Human edit proposal",
            proposal: {
              id: createProposalId(),
              operation: input.operation,
              replacement: input.replacement,
              rationale
            }
          })
        })
      );
      setFocusedThreadId(thread.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function askAgent(thread: Thread, agent: AgentOption, mode: AgentRequestMode) {
    const request = thread.items.find((item) => item.type === "comment" || item.type === "question") ?? thread.items[0];
    try {
      await load(
        await api.request<BookState>("/api/ai/request", {
          method: "POST",
          body: JSON.stringify({
            threadId: thread.id,
            documentPath: thread.documentPath,
            selectedText: thread.anchor.selectedText,
            instruction: request?.body ?? "",
            provider: agent.id,
            mode
          })
        })
      );
      setFocusedThreadId(thread.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function savePendingChanges() {
    try {
      await load(
        await api.request<BookState>("/api/changes/save", {
          method: "POST",
          body: JSON.stringify({ message: "Save manuscript edits" })
        })
      );
      setError("Pending manuscript edits saved.");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function revertPendingChanges() {
    try {
      await load(await api.request<BookState>("/api/changes/revert", { method: "POST" }));
      setError("Pending manuscript edits reverted.");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function setStatus(thread: Thread, status: Status) {
    try {
      await load(await api.request<BookState>(`/api/threads/${thread.id}/status`, { method: "POST", body: JSON.stringify({ status }) }));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function acceptProposal(thread: Thread, proposal: Proposal) {
    try {
      await load(
        await api.request<BookState>(`/api/threads/${thread.id}/accept`, {
          method: "POST",
          body: JSON.stringify({ proposalId: proposal.id })
        })
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function exportBook(format: "pdf" | "docx" | "epub") {
    try {
      const result = await api.request<{ path: string }>(`/api/export/${format}`, { method: "POST" });
      setError(`Export written to ${result.path}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function updateSettings(nextSettings: SettingsState) {
    try {
      await load(
        await api.request<BookState>("/api/settings", {
          method: "PUT",
          body: JSON.stringify(nextSettings)
        })
      );
      setError("Settings saved.");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function updateNotion(input: { enabled: boolean; parentPageId: string; token?: string }) {
    try {
      await load(
        await api.request<BookState>("/api/notion/settings", {
          method: "PUT",
          body: JSON.stringify(input)
        })
      );
      setError("Notion settings saved.");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function testNotion() {
    try {
      const result = await api.request<{ ok: boolean; url?: string }>("/api/notion/test", { method: "POST" });
      setError(result.url ? `Notion connection works: ${result.url}` : "Notion connection works.");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function publishActiveDocument() {
    if (!activeDoc) return;
    try {
      const result = await api.request<{ pageId: string; url?: string }>("/api/notion/publish-document", {
        method: "POST",
        body: JSON.stringify({ documentPath: activeDoc.path })
      });
      setError(result.url ? `Published to Notion: ${result.url}` : `Published to Notion page ${result.pageId}`);
      await load(await api.request<BookState>("/api/state"));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function publishBookToNotion() {
    try {
      const result = await api.request<{ pageId: string; url?: string }>("/api/notion/publish-book", { method: "POST" });
      setError(result.url ? `Published book to Notion: ${result.url}` : `Published book to Notion page ${result.pageId}`);
      await load(await api.request<BookState>("/api/state"));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function adjustReaderFontSize(delta: number) {
    setReaderFontSize((current) => {
      const next = clamp(current + delta, 16, 28);
      localStorage.setItem(READER_FONT_SIZE_KEY, String(next));
      return next;
    });
  }

  function setActiveDocument(path: string) {
    setActivePath(path);
    setSettingsOpen(false);
  }

  function handleReaderScroll(event: React.UIEvent<HTMLElement>) {
    const isAtTop = event.currentTarget.scrollTop <= 8;
    setReaderAtTop((current) => (current === isAtTop ? current : isAtTop));
    if (selectionToolbar) {
      refreshDocumentSelection();
    }
  }

  function clearSelectionToolbar() {
    setSelectionToolbar(null);
  }

  function clearSelectionCommentDraft() {
    setSelectionCommentDraft(null);
    setSelectionComment("");
    setSelectionAction(null);
  }

  function refreshDocumentSelection() {
    const nextSelection = getDocumentSelectionToolbarState(activeDoc, documentRef.current);
    if (!nextSelection) {
      clearSelectionToolbar();
      return;
    }
    setSelectionToolbar(nextSelection);
    setFocusedThreadId(null);
  }

  function openSelectionComment() {
    if (!activeDoc || !selectionToolbar) return;
    setSelectionCommentDraft({
      documentPath: activeDoc.path,
      selectedText: selectionToolbar.selectedText
    });
    setSelectionComment("");
    setRightOpen(true);
    clearSelectionToolbar();
  }

  async function submitSelectionComment() {
    await submitSelectionThread({
      body: selectionComment,
      itemType: "comment",
      action: "comment"
    });
  }

  async function submitFactCheck() {
    await submitSelectionThread({
      body: "Fact check this selection for accuracy and flag anything that needs a source or correction.",
      itemType: "question",
      action: "fact-check"
    });
  }

  async function submitSelectionThread(input: { body: string; itemType: ThreadItem["type"]; action: "comment" | "fact-check" }) {
    const requestBody = input.body.trim();
    const documentPath = input.action === "comment" ? selectionCommentDraft?.documentPath : activeDoc?.path;
    const anchorText =
      (input.action === "comment" ? selectionCommentDraft?.selectedText : selectionToolbar?.selectedText)?.trim() ?? "";
    if (!documentPath || !requestBody || !anchorText || selectionAction) return;
    const anchor: Anchor = {
      type: "selection",
      documentPath,
      selectedText: anchorText
    };
    setSelectionAction(input.action);
    try {
      const next = await api.request<BookState>("/api/threads", {
        method: "POST",
        body: JSON.stringify({
          documentPath,
          anchor,
          body: requestBody,
          itemType: input.itemType
        })
      });
      const createdThread =
        next.threads.find(
          (thread) =>
            thread.documentPath === documentPath &&
            thread.anchor.selectedText === anchorText &&
            thread.items[0]?.body === requestBody
        ) ?? next.threads[0];
      await load(next);
      setFocusedThreadId(createdThread?.id ?? null);
      setRightOpen(true);
      clearSelectionToolbar();
      clearSelectionCommentDraft();
      window.getSelection()?.removeAllRanges();
    } catch (err) {
      setError(errorMessage(err));
      setSelectionAction(null);
    }
  }

  function focusThreadFromDocument(event: React.MouseEvent<HTMLElement>) {
    const target = event.target instanceof HTMLElement ? event.target : null;
    const anchor = target?.closest<HTMLElement>("[data-thread-id]");
    const threadId = anchor?.dataset.threadId;
    if (threadId) setFocusedThreadId(threadId);
  }

  function showDocumentHover(doc: DocumentMeta, event: React.SyntheticEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const preferredLeft = rect.right + 8;
    setHoveredDocument({
      doc,
      top: rect.top + rect.height / 2,
      left: Math.min(preferredLeft, window.innerWidth - 320)
    });
  }

  function forgetRecentRepo(path: string) {
    setRecentRepos((current) => {
      const next = current.filter((item) => item !== path);
      localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify(next));
      return next;
    });
  }

  function clearRecentRepos() {
    localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify([]));
    setRecentRepos([]);
  }

  if (!state) {
    return (
      <main className="welcome-shell">
        <section className="welcome">
          <div className="brand-row">
            <BookOpen size={32} />
            <div>
              <h1>Script Studio</h1>
              <p>Local-first manuscript review for git-backed books.</p>
            </div>
          </div>
          <label>
            Book repo path
            <input value={repoPath} onChange={(event) => setRepoPath(event.target.value)} placeholder={DEFAULT_REPO_PATH} />
          </label>
          <label>
            Book title
            <input value={title} onChange={(event) => setTitle(event.target.value)} />
          </label>
          {error && <p className="error">{error}</p>}
          <div className="button-row">
            <button onClick={createRepo}>
              <FilePlus size={16} /> Create
            </button>
            <button className="secondary" onClick={openRepo}>
              <FolderOpen size={16} /> Open
            </button>
          </div>
          {folderPickerOpen && (
            <FolderPicker
              listing={pickerListing}
              pickerPath={pickerPath}
              setPickerPath={setPickerPath}
              listDirectory={listDirectory}
              openRepoAt={openRepoAt}
              close={() => setFolderPickerOpen(false)}
            />
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <div
        className={`workspace ${leftOpen ? "" : "left-collapsed"} ${!leftOpen && leftPreviewOpen ? "left-preview-open" : ""} ${
          rightOpen ? "" : "right-collapsed"
        }`}
        style={{
          "--left-sidebar-width": `${sidebarWidths.left}px`,
          "--right-sidebar-width": `${sidebarWidths.right}px`
        } as React.CSSProperties}
      >
        <div
          className="left-sidebar-shell"
          onMouseLeave={() => setLeftPreviewOpen(false)}
          onBlur={(event) => {
            const nextTarget = event.relatedTarget;
            if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
              setLeftPreviewOpen(false);
            }
          }}
        >
          <div className="sidebar-hover-bridge" aria-hidden="true" />
          <button
            className="sidebar-peek-button"
            onMouseEnter={() => setLeftPreviewOpen(true)}
            onFocus={() => setLeftPreviewOpen(true)}
            onClick={() => {
              setLeftOpen(true);
              setLeftPreviewOpen(false);
            }}
            title="Show documents"
            aria-label="Show documents"
          >
            <PanelLeftOpen size={18} />
          </button>
          <aside className="left-pane">
          <div className="sidebar-header">
            <div className="repo-switcher sidebar-repo-switcher">
              <button className="repo-button sidebar-repo-button" onClick={() => setRepoSwitcherOpen(!repoSwitcherOpen)} title="Switch book repo">
                <BookOpen size={16} />
                <span>{state.settings.title}</span>
                <ChevronDown size={14} />
              </button>
              {repoSwitcherOpen && (
                <div className="repo-menu">
                  <label>
                    Book repo path
                    <input value={switchRepoPath} onChange={(event) => setSwitchRepoPath(event.target.value)} placeholder={DEFAULT_REPO_PATH} />
                  </label>
                  <div className="button-row">
                    <button onClick={pickAndOpenRepo}>
                      <FolderOpen size={15} /> Browse
                    </button>
                    <button className="secondary" onClick={() => openRepoAt(switchRepoPath)}>
                      <Upload size={15} /> Open path
                    </button>
                  </div>
                  {recentRepos.length > 0 && (
                    <div className="recent-repos">
                      <div className="recent-repos-head">
                        <small>Recent repos</small>
                        <button className="icon-button" onClick={clearRecentRepos} title="Clear recent repos" aria-label="Clear recent repos">
                          <Trash2 size={13} />
                        </button>
                      </div>
                      {recentRepos.map((path) => (
                        <div className="recent-repo-row" key={path}>
                          <button onClick={() => openRepoAt(path)}>{path}</button>
                          <button
                            className="icon-button"
                            onClick={(event) => {
                              event.stopPropagation();
                              forgetRecentRepo(path);
                            }}
                            title="Remove from recent repos"
                            aria-label="Remove from recent repos"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <button
              className="sidebar-collapse-button"
              onClick={(event) => {
                setLeftOpen(!leftOpen);
                if (leftOpen) {
                  setRepoSwitcherOpen(false);
                  setLeftPreviewOpen(false);
                  event.currentTarget.blur();
                }
              }}
              title="Toggle documents"
              aria-label="Toggle documents"
            >
              {leftOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
            </button>
          </div>
          <div className="sidebar-top">
            <button className="sidebar-primary-action" onClick={addChapter}>
              <FilePlus size={17} />
              <span>New chapter</span>
            </button>
            <div className="sidebar-search">
              <Search size={17} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" />
              {searchResults.length > 0 && (
                <div className="search-results">
                  {searchResults.map((doc) => (
                    <button key={doc.path} onClick={() => setActiveDocument(doc.path)}>
                      <strong>{doc.title}</strong>
                      <span>{doc.path}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="sidebar-list-heading">
              <span>Manuscript</span>
              <button className="sidebar-icon-action" onClick={addPart} title="Add part" aria-label="Add part">
                <FolderPlus size={17} />
              </button>
            </div>
          </div>
          <div className="document-list">
            <DocumentGroup
              title="Book"
              documents={sidebarGroups.summaries}
              activePath={activeDoc?.path}
              setActivePath={setActiveDocument}
              moveDocument={moveDocument}
              chapterAgentJobsByPath={chapterAgentJobsByPath}
              showDocumentHover={showDocumentHover}
              hideDocumentHover={() => setHoveredDocument(null)}
            />
            {sidebarGroups.parts.map((part) => {
              const partIsActive = part.chapters.some((doc) => doc.path === activeDoc?.path);
              return (
                <section className="part-group" key={part.id}>
                  <div className="part-row">
                    <button className={partIsActive ? "active part-heading" : "part-heading"} onClick={() => togglePart(part)}>
                      <Folder size={17} />
                      <span>{part.title}</span>
                      <small>{part.chapters.length}</small>
                      {part.collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                    </button>
                    <ReorderControls moveUp={() => movePart(part.id, -1)} moveDown={() => movePart(part.id, 1)} />
                  </div>
                  {!part.collapsed && (
                    <div className="part-documents">
                      {part.chapters.map((doc) => (
                        <DocumentButton
                          key={doc.path}
                          doc={doc}
                          activePath={activeDoc?.path}
                          setActivePath={setActiveDocument}
                          moveDocument={moveDocument}
                          agentJob={chapterAgentJobsByPath.get(doc.path)}
                          showDocumentHover={showDocumentHover}
                          hideDocumentHover={() => setHoveredDocument(null)}
                        />
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
            <DocumentGroup
              title="Unparted"
              documents={sidebarGroups.unpartedChapters}
              activePath={activeDoc?.path}
              setActivePath={setActiveDocument}
              moveDocument={moveDocument}
              chapterAgentJobsByPath={chapterAgentJobsByPath}
              showDocumentHover={showDocumentHover}
              hideDocumentHover={() => setHoveredDocument(null)}
            />
            <DocumentGroup
              title="Notes"
              documents={sidebarGroups.notes}
              activePath={activeDoc?.path}
              setActivePath={setActiveDocument}
              moveDocument={moveDocument}
              chapterAgentJobsByPath={chapterAgentJobsByPath}
              showDocumentHover={showDocumentHover}
              hideDocumentHover={() => setHoveredDocument(null)}
            />
          </div>
          <div className="sidebar-footer">
            <button
              className={settingsOpen ? "active sidebar-settings-button" : "sidebar-settings-button"}
              onClick={() => setSettingsOpen(true)}
              title="Settings"
              aria-label="Settings"
            >
              <Settings size={17} />
              <span>Settings</span>
            </button>
          </div>
          </aside>
        </div>
        {hoveredDocument && <DocumentHoverCard hover={hoveredDocument} />}
        <button
          className="resize-handle resize-handle-left"
          onPointerDown={(event) => {
            event.preventDefault();
            setResizingSidebar("left");
          }}
          title="Resize document sidebar"
          aria-label="Resize document sidebar"
        />

        <header className="topbar">
          <div className="doc-heading">
            <strong>{settingsOpen ? "Settings" : activeDoc?.title ?? "No document"}</strong>
            <span>{settingsOpen ? state.settings.title : activeDoc?.path}</span>
          </div>
          <div className="topbar-actions">
            {!settingsOpen && <VersionHistoryDropdown versions={state.versions} documentPath={activeDoc?.path} />}
            <AgentNotifications
              jobs={state.agentJobs}
              focusJob={(job) => {
                setActiveDocument(job.documentPath);
                setFocusedThreadId(job.threadId);
              }}
            />
            <button className="icon-button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} title="Toggle theme">
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button className="icon-button" onClick={() => setRightOpen(!rightOpen)} title="Toggle threads">
              {rightOpen ? <PanelRightClose size={18} /> : <ChevronLeft size={18} />}
            </button>
          </div>
        </header>

        <section className="reader" onScroll={handleReaderScroll} style={{ "--reader-font-size": `${readerFontSize}px` } as React.CSSProperties}>
          {readerAtTop && !settingsOpen && (
            <div className="reader-text-controls" aria-label="Reader text size controls">
              <button onClick={() => adjustReaderFontSize(-1)} title="Decrease text size" aria-label="Decrease text size">
                -
              </button>
              <button onClick={() => adjustReaderFontSize(1)} title="Increase text size" aria-label="Increase text size">
                +
              </button>
            </div>
          )}
          {pendingDocumentChanges.length > 0 && (
            <PendingChangesBanner changes={pendingDocumentChanges} saveChanges={savePendingChanges} revertChanges={revertPendingChanges} />
          )}
          {error && <div className="notice">{error}</div>}
          {settingsOpen ? (
            <SettingsPanel
              activeDoc={activeDoc}
              settings={state.settings}
              aiProviderRuntime={state.integrations.aiProviders}
              hasNotionToken={state.integrations.notion.hasToken}
              exportBook={exportBook}
              updateSettings={updateSettings}
              updateNotion={updateNotion}
              testNotion={testNotion}
              publishActiveDocument={publishActiveDocument}
              publishBookToNotion={publishBookToNotion}
            />
          ) : (
            <article
              ref={documentRef}
              className="document"
              onMouseUp={refreshDocumentSelection}
              onKeyUp={refreshDocumentSelection}
              onClick={focusThreadFromDocument}
              dangerouslySetInnerHTML={{ __html: documentHtml }}
            />
          )}
          {selectionToolbar && !settingsOpen && (
            <SelectionToolbar
              ref={selectionToolbarRef}
              toolbar={selectionToolbar}
              pendingAction={selectionAction}
              addComment={openSelectionComment}
              factCheck={submitFactCheck}
            />
          )}
          {folderPickerOpen && (
            <FolderPicker
              listing={pickerListing}
              pickerPath={pickerPath}
              setPickerPath={setPickerPath}
              listDirectory={listDirectory}
              openRepoAt={openRepoAt}
              close={() => setFolderPickerOpen(false)}
            />
          )}
        </section>

        <aside className="right-pane">
          {selectionCommentDraft && (
            <SelectionCommentComposer
              sectionRef={selectionCommentComposerRef}
              textareaRef={selectionCommentInputRef}
              selectedText={selectionCommentDraft.selectedText}
              comment={selectionComment}
              pending={selectionAction === "comment"}
              setComment={setSelectionComment}
              submit={submitSelectionComment}
              cancel={clearSelectionCommentDraft}
            />
          )}
          <div className="threads">
            {visibleThreads.length === 0 && <div className="empty-thread-list">No open requests for this document.</div>}
            {visibleThreads.map((thread) => (
              <ThreadCard
                key={thread.id}
                thread={thread}
                focused={thread.id === focusedThreadId}
                agentOptions={agentOptions}
                agentJobs={state.agentJobs.filter((job) => job.threadId === thread.id)}
                blockedByPendingChanges={hasPendingDocumentChanges}
                actorNameById={actorNameById}
                askAgent={askAgent}
                submitHumanProposal={submitHumanProposal}
                focus={() => setFocusedThreadId(thread.id)}
                setStatus={setStatus}
                acceptProposal={acceptProposal}
              />
            ))}
          </div>
        </aside>
        <button
          className="resize-handle resize-handle-right"
          onPointerDown={(event) => {
            event.preventDefault();
            setResizingSidebar("right");
          }}
          title="Resize thread sidebar"
          aria-label="Resize thread sidebar"
        />
      </div>
    </main>
  );
}

function VersionHistoryDropdown({ versions, documentPath }: { versions: Version[]; documentPath?: string }) {
  const [open, setOpen] = React.useState(false);
  const documentVersions = versions
    .filter((version) => version.documentPath === documentPath)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const latest = documentVersions[0];
  return (
    <div className="version-history">
      <button className="version-history-button" onClick={() => setOpen(!open)} title="Document version history">
        <History size={15} />
        <span>{latest ? latest.commitHash.slice(0, 7) : "draft"}</span>
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
      {open && (
        <>
          <button className="version-history-scrim" onClick={() => setOpen(false)} aria-label="Close version history" />
          <div className="version-history-menu">
            <div className="version-history-head">
              <strong>Versions</strong>
              <small>{documentVersions.length || "draft"}</small>
            </div>
            {documentVersions.length === 0 ? (
              <div className="version-history-empty">No committed versions</div>
            ) : (
              documentVersions.map((version) => (
                <div className="version-history-row" key={version.id}>
                  <strong>{version.commitHash.slice(0, 7)}</strong>
                  <span>{formatTime(version.createdAt)}</span>
                  {version.proposalId && <small>proposal {version.proposalId.slice(0, 7)}</small>}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}

function PendingChangesBanner({
  changes,
  saveChanges,
  revertChanges
}: {
  changes: PendingChange[];
  saveChanges: () => void;
  revertChanges: () => void;
}) {
  const label =
    changes.length === 1 ? `${changes[0].path} has pending edits` : `${changes.length} documents have pending edits`;
  return (
    <div className="pending-changes-banner">
      <div>
        <strong>{label}</strong>
        <span>{changes.map((change) => `${change.status} ${change.path}`).join(", ")}</span>
      </div>
      <div className="pending-changes-actions">
        <button onClick={saveChanges}>
          <Save size={15} /> Save
        </button>
        <button className="secondary" onClick={revertChanges}>
          <RotateCcw size={15} /> Revert
        </button>
      </div>
    </div>
  );
}

function AgentNotifications({ jobs, focusJob }: { jobs: AgentJob[]; focusJob: (job: AgentJob) => void }) {
  const [open, setOpen] = React.useState(false);
  const sortedJobs = React.useMemo(() => sortAgentJobs(jobs), [jobs]);
  const activeJobs = React.useMemo(() => sortAgentQueueJobs(jobs.filter((job) => isAgentJobActive(job.status))), [jobs]);
  const historyJobs = sortedJobs.filter((job) => !isAgentJobActive(job.status));
  const queuePositionByJobId = React.useMemo(
    () => new Map(activeJobs.filter((job) => job.status === "queued").map((job, index) => [job.id, index + 1])),
    [activeJobs]
  );
  const totalCount = activeJobs.length + historyJobs.length;

  function openJob(job: AgentJob) {
    focusJob(job);
    setOpen(false);
  }

  return (
    <div className="notification-wrapper">
      <button
        className={open ? "active icon-button notification-button" : "icon-button notification-button"}
        onClick={() => setOpen(!open)}
        title="CLI queue"
        aria-label="CLI queue"
      >
        <ListOrdered size={18} />
        {activeJobs.length > 0 && <span className="notification-badge">{activeJobs.length > 9 ? "9+" : activeJobs.length}</span>}
      </button>
      {open && (
        <>
          <button className="notification-scrim" onClick={() => setOpen(false)} aria-label="Close CLI queue" />
          <div className="notification-panel cli-queue-panel">
            <div className="notification-head">
              <div className="notification-head-copy">
                <strong>CLI Queue</strong>
                <small>{formatQueueSummary(activeJobs.length, historyJobs.length)}</small>
              </div>
              <button className="icon-button" onClick={() => setOpen(false)} title="Close CLI queue" aria-label="Close CLI queue">
                <X size={15} />
              </button>
            </div>
            {totalCount === 0 ? (
              <div className="notification-empty">
                <ListOrdered size={28} />
                <span>No CLI requests queued yet</span>
              </div>
            ) : (
              <div className="notification-list">
                {activeJobs.length > 0 && (
                  <NotificationSection title={`Queue (${activeJobs.length})`} icon={<ListOrdered size={13} />}>
                    {activeJobs.map((job) => (
                      <AgentNotificationItem
                        key={job.id}
                        job={job}
                        active
                        queuePosition={queuePositionByJobId.get(job.id)}
                        openJob={openJob}
                      />
                    ))}
                  </NotificationSection>
                )}
                {historyJobs.length > 0 && (
                  <NotificationSection title={`History (${historyJobs.length})`} icon={<History size={13} />}>
                    {historyJobs.map((job) => (
                      <AgentNotificationItem key={job.id} job={job} openJob={openJob} />
                    ))}
                  </NotificationSection>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function NotificationSection({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="notification-section">
      <div className="notification-section-title">
        {icon}
        <span>{title}</span>
      </div>
      <div className="notification-section-body">{children}</div>
    </section>
  );
}

function AgentNotificationItem({
  job,
  active = false,
  openJob,
  queuePosition
}: {
  job: AgentJob;
  active?: boolean;
  openJob: (job: AgentJob) => void;
  queuePosition?: number;
}) {
  const Icon = job.status === "failed" ? XCircle : job.status === "completed" ? CheckCircle2 : job.status === "queued" ? Clock : Bot;
  return (
    <div
      className="notification-item"
      role="button"
      tabIndex={0}
      onClick={() => openJob(job)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openJob(job);
        }
      }}
    >
      <span className={`notification-status notification-status-${job.status}`}>
        {job.status === "running" ? <Loader2 size={16} className="spin-icon" /> : <Icon size={16} />}
      </span>
      <span className="notification-copy">
        <span className="notification-title-row">
          <strong>{formatAgentJobTitle(job)}</strong>
          <small>{active ? formatQueuePosition(job, queuePosition) : job.providerName}</small>
        </span>
        <span className="notification-meta">
          <span>{job.providerName}</span>
          <span aria-hidden="true">·</span>
          <span>{job.mode === "edit" ? "Edit" : "Ask"}</span>
          <span aria-hidden="true">·</span>
          <span>{agentJobQueueStatusText(job)}</span>
          <span aria-hidden="true">·</span>
          {formatRelativeTime(job.completedAt ?? job.startedAt ?? job.createdAt)}
        </span>
        <span className="notification-path">{job.documentPath}</span>
        {job.command && <code className="notification-command">{job.command}</code>}
        {job.error && (
          <span className="notification-error">
            <span>{job.error}</span>
            <button
              className="copy-error-button"
              onClick={(event) => {
                event.stopPropagation();
                void navigator.clipboard?.writeText(job.error ?? "");
              }}
              title="Copy error"
              aria-label="Copy error"
            >
              <Copy size={12} />
            </button>
          </span>
        )}
        {active && (
          <span className="notification-progress">
            <span style={{ width: `${job.progress}%` }} />
          </span>
        )}
      </span>
    </div>
  );
}

function DocumentGroup({
  title,
  documents,
  activePath,
  setActivePath,
  moveDocument,
  chapterAgentJobsByPath,
  showDocumentHover,
  hideDocumentHover
}: {
  title: string;
  documents: DocumentMeta[];
  activePath?: string;
  setActivePath: (path: string) => void;
  moveDocument: (path: string, direction: -1 | 1) => void;
  chapterAgentJobsByPath: Map<string, AgentJob>;
  showDocumentHover: (doc: DocumentMeta, event: React.SyntheticEvent<HTMLElement>) => void;
  hideDocumentHover: () => void;
}) {
  if (!documents.length) return null;
  return (
    <section className="document-group">
      <div className="document-group-title">{title}</div>
      {documents.map((doc) => (
        <DocumentButton
          key={doc.path}
          doc={doc}
          activePath={activePath}
          setActivePath={setActivePath}
          moveDocument={moveDocument}
          agentJob={chapterAgentJobsByPath.get(doc.path)}
          showDocumentHover={showDocumentHover}
          hideDocumentHover={hideDocumentHover}
        />
      ))}
    </section>
  );
}

function DocumentButton({
  doc,
  activePath,
  setActivePath,
  moveDocument,
  agentJob,
  showDocumentHover,
  hideDocumentHover
}: {
  doc: DocumentMeta;
  activePath?: string;
  setActivePath: (path: string) => void;
  moveDocument: (path: string, direction: -1 | 1) => void;
  agentJob?: AgentJob;
  showDocumentHover: (doc: DocumentMeta, event: React.SyntheticEvent<HTMLElement>) => void;
  hideDocumentHover: () => void;
}) {
  const Icon = doc.type === "summary" ? Library : doc.type === "chapter" ? BookOpen : FileText;
  return (
    <div className="document-row" onMouseLeave={hideDocumentHover}>
      <button
        className={`${doc.path === activePath ? "active " : ""}document-button document-${doc.type}`}
        onClick={() => setActivePath(doc.path)}
        onMouseEnter={(event) => showDocumentHover(doc, event)}
        onFocus={(event) => showDocumentHover(doc, event)}
        onBlur={hideDocumentHover}
      >
        {doc.type !== "chapter" && <Icon className="document-icon" size={17} />}
        {doc.type === "chapter" && <ChapterAgentIndicator job={agentJob} />}
        <span className="document-title">{doc.title}</span>
      </button>
      <ReorderControls moveUp={() => moveDocument(doc.path, -1)} moveDown={() => moveDocument(doc.path, 1)} />
    </div>
  );
}

function ChapterAgentIndicator({ job }: { job?: AgentJob }) {
  const active = job ? isAgentJobActive(job.status) : false;
  const completed = job?.status === "completed";
  const progress = job && active ? Math.max(8, clamp(job.progress, 0, 100)) : 0;
  const className = ["chapter-agent-indicator", active ? "is-active" : "", completed ? "is-complete" : ""]
    .filter(Boolean)
    .join(" ");
  let title: string | undefined;
  if (job && active) {
    title = `${job.providerName} ${job.status === "queued" ? "queued" : `running ${Math.round(job.progress)}%`}`;
  } else if (job && completed) {
    title = `${job.providerName} finished`;
  }

  return (
    <span
      className={className}
      style={active ? ({ "--chapter-agent-progress": `${progress}%` } as React.CSSProperties) : undefined}
      title={title}
      aria-hidden="true"
    />
  );
}

function ReorderControls({ moveUp, moveDown }: { moveUp: () => void; moveDown: () => void }) {
  return (
    <div className="reorder-controls">
      <button
        className="icon-button"
        onClick={(event) => {
          event.stopPropagation();
          moveUp();
        }}
        title="Move up"
        aria-label="Move up"
      >
        <ArrowUp size={12} />
      </button>
      <button
        className="icon-button"
        onClick={(event) => {
          event.stopPropagation();
          moveDown();
        }}
        title="Move down"
        aria-label="Move down"
      >
        <ArrowDown size={12} />
      </button>
    </div>
  );
}

function DocumentHoverCard({ hover }: { hover: { doc: DocumentMeta; top: number; left: number } }) {
  return (
    <div className="document-hover-card" style={{ top: hover.top, left: hover.left }} aria-hidden="true">
      <strong>{hover.doc.title}</strong>
      <span>{hover.doc.type}</span>
      <span>{hover.doc.path}</span>
      <span>Order {hover.doc.order + 1}</span>
    </div>
  );
}

function SelectionCommentComposer({
  sectionRef,
  textareaRef,
  selectedText,
  comment,
  pending,
  setComment,
  submit,
  cancel
}: {
  sectionRef: React.RefObject<HTMLElement | null>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  selectedText: string;
  comment: string;
  pending: boolean;
  setComment: (value: string) => void;
  submit: () => void;
  cancel: () => void;
}) {
  return (
    <section ref={sectionRef} className="selection-side-composer" aria-label="Add comment to selection">
      <div className="selection-comment-head">
        <div>
          <MessageSquarePlus size={15} />
          <strong>Add comment</strong>
        </div>
        <button className="icon-button" onClick={cancel} title="Close" aria-label="Close comment" disabled={pending}>
          <X size={14} />
        </button>
      </div>
      <blockquote className="selection-comment-preview">{selectedText}</blockquote>
      <textarea
        ref={textareaRef}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            submit();
          }
        }}
        placeholder="Type a comment..."
      />
      <div className="selection-comment-actions">
        <button className="secondary" onClick={cancel} disabled={pending}>
          Cancel
        </button>
        <button onClick={submit} disabled={!comment.trim() || pending}>
          {pending ? <Loader2 size={14} className="spin-icon" /> : <MessageSquarePlus size={14} />}
          Comment
        </button>
      </div>
    </section>
  );
}

const SelectionToolbar = React.forwardRef<
  HTMLDivElement,
  {
    toolbar: SelectionToolbarState;
    pendingAction: "comment" | "fact-check" | null;
    addComment: () => void;
    factCheck: () => void;
  }
>(function SelectionToolbar({ toolbar, pendingAction, addComment, factCheck }, ref) {
  return (
    <div
      ref={ref}
      className={`selection-toolbar selection-toolbar-${toolbar.placement}`}
      style={{ top: toolbar.top, left: toolbar.left }}
      role="toolbar"
      aria-label="Selection actions"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="selection-toolbar-actions">
        <button onMouseDown={(event) => event.preventDefault()} onClick={addComment} disabled={Boolean(pendingAction)}>
          <MessageSquarePlus size={15} />
          <span>Add comment</span>
        </button>
        <button onMouseDown={(event) => event.preventDefault()} onClick={factCheck} disabled={Boolean(pendingAction)}>
          {pendingAction === "fact-check" ? <Loader2 size={15} className="spin-icon" /> : <CheckCircle2 size={15} />}
          <span>Fact check</span>
        </button>
      </div>
    </div>
  );
});

function ThreadCard({
  thread,
  focused,
  agentOptions,
  agentJobs,
  blockedByPendingChanges,
  actorNameById,
  askAgent,
  submitHumanProposal,
  focus,
  setStatus,
  acceptProposal
}: {
  thread: Thread;
  focused: boolean;
  agentOptions: AgentOption[];
  agentJobs: AgentJob[];
  blockedByPendingChanges: boolean;
  actorNameById: Map<string, string>;
  askAgent: (thread: Thread, agent: AgentOption, mode: AgentRequestMode) => void;
  submitHumanProposal: (thread: Thread, input: { operation: Operation; replacement?: string; rationale?: string }) => void;
  focus: () => void;
  setStatus: (thread: Thread, status: Status) => void;
  acceptProposal: (thread: Thread, proposal: Proposal) => void;
}) {
  const [composerOpen, setComposerOpen] = React.useState(false);
  const [operation, setOperation] = React.useState<Operation>(thread.anchor.selectedText ? "replace_selection" : "replace_document");
  const [replacement, setReplacement] = React.useState("");
  const [rationale, setRationale] = React.useState("");
  const requestItem = thread.items.find((item) => item.type === "comment" || item.type === "question") ?? thread.items[0];
  const proposalItems = thread.items.filter((item): item is ThreadItem & { proposal: Proposal } => Boolean(item.proposal));
  const agentRequestItems = thread.items.filter((item) => item.type === "ai_request");
  const agentIds = new Set(agentOptions.map((agent) => agent.id));
  const agentResponseItems = thread.items.filter(
    (item) => item.type === "comment" && item.id !== requestItem?.id && agentIds.has(item.actorId)
  );
  const requestActorName = actorNameById.get(requestItem?.actorId ?? "") ?? "End-user";
  const requestedAgentNames = new Set(
    agentRequestItems
      .map((item) => agentOptions.find((agent) => item.body.includes(agent.name))?.name)
      .filter((name): name is string => Boolean(name))
  );
  const latestJobByProvider = latestAgentJobByProvider(agentJobs);
  return (
    <section className={focused ? "focused thread-card" : "thread-card"} onClick={focus}>
      <div className="comment-head">
        <span className="comment-avatar">{initials(requestActorName)}</span>
        <div>
          <strong>{requestActorName}</strong>
          <small>{formatTime(requestItem?.createdAt ?? thread.createdAt)}</small>
        </div>
        {thread.status === "stale" && <span className="thread-state">stale</span>}
      </div>
      {thread.anchor.selectedText && <blockquote>{thread.anchor.selectedText}</blockquote>}
      <p className="request-body">{requestItem?.body}</p>
      {agentResponseItems.length > 0 && (
        <div className="agent-responses">
          {agentResponseItems.map((item) => {
            const actorName = actorNameById.get(item.actorId) ?? formatProviderName(item.actorId);
            return (
              <div key={item.id} className="agent-response">
                <div className="comment-head agent-response-head">
                  <span className="comment-avatar">{initials(actorName)}</span>
                  <div>
                    <strong>{actorName}</strong>
                    <small>{formatTime(item.createdAt)}</small>
                  </div>
                </div>
                <MarkdownBlock className="agent-response-body" content={item.body} />
              </div>
            );
          })}
        </div>
      )}
      <div className="agent-actions">
        {agentOptions.map((agent) => {
          const latestJob = latestJobByProvider.get(agent.id);
          const jobActive = latestJob ? isAgentJobActive(latestJob.status) : false;
          const disabled = jobActive || !agent.available || blockedByPendingChanges;
          return (
            <div className="agent-action-pair" key={agent.id}>
              <button
                className="agent-button"
                disabled={disabled}
                title={agentButtonTitle(agent, "ask", blockedByPendingChanges)}
                onClick={(event) => {
                  event.stopPropagation();
                  askAgent(thread, agent, "ask");
                }}
              >
                {jobActive ? <Loader2 size={14} className="spin-icon" /> : <Sparkles size={14} />}
                <span>{agentButtonLabel(agent, latestJob, requestedAgentNames.has(agent.name), "ask")}</span>
              </button>
              <button
                className="agent-button edit-agent-button"
                disabled={disabled}
                title={agentButtonTitle(agent, "edit", blockedByPendingChanges)}
                onClick={(event) => {
                  event.stopPropagation();
                  askAgent(thread, agent, "edit");
                }}
              >
                {jobActive ? <Loader2 size={14} className="spin-icon" /> : <Pencil size={14} />}
                <span>{agentButtonLabel(agent, latestJob, requestedAgentNames.has(agent.name), "edit")}</span>
              </button>
            </div>
          );
        })}
      </div>
      <div className="human-proposal">
        <button
          className="secondary"
          onClick={(event) => {
            event.stopPropagation();
            setComposerOpen(!composerOpen);
          }}
        >
          Propose edit
        </button>
        {composerOpen && (
          <div className="human-proposal-composer" onClick={(event) => event.stopPropagation()}>
            <select value={operation} onChange={(event) => setOperation(event.target.value as Operation)}>
              {thread.anchor.selectedText && <option value="replace_selection">Replace selection</option>}
              {thread.anchor.selectedText && <option value="insert_after_selection">Insert after selection</option>}
              {thread.anchor.selectedText && <option value="delete_selection">Delete selection</option>}
              <option value="replace_document">Replace document</option>
            </select>
            {operation !== "delete_selection" && (
              <textarea value={replacement} onChange={(event) => setReplacement(event.target.value)} placeholder="Replacement text" />
            )}
            <input value={rationale} onChange={(event) => setRationale(event.target.value)} placeholder="Rationale" />
            <div className="thread-actions">
              <button
                disabled={operation !== "delete_selection" && !replacement.trim()}
                onClick={() => {
                  submitHumanProposal(thread, {
                    operation,
                    replacement: operation === "delete_selection" ? undefined : replacement,
                    rationale
                  });
                  setReplacement("");
                  setRationale("");
                  setComposerOpen(false);
                }}
              >
                Add proposal
              </button>
              <button className="secondary" onClick={() => setComposerOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
      {agentJobs.length > 0 && (
        <div className="agent-job-list">
          {agentJobs.slice(0, 3).map((job) => (
            <div key={job.id} className={`agent-job-row agent-job-${job.status}`}>
              {isAgentJobActive(job.status) ? <Loader2 size={13} className="spin-icon" /> : agentJobIcon(job.status)}
              <div>
                <strong>{job.providerName}</strong>
                <span>{agentJobStatusText(job)}</span>
              </div>
              <small>{formatTime(job.completedAt ?? job.startedAt ?? job.createdAt)}</small>
            </div>
          ))}
        </div>
      )}
      {proposalItems.length > 0 && (
        <div className="proposal-list">
          {proposalItems.map((item) => (
            <div key={item.id} className="proposal-card">
              <div className="proposal-head">
                <Sparkles size={14} />
                <strong>{actorNameById.get(item.actorId) ?? "Agent proposal"}</strong>
                <small>{formatOperation(item.proposal.operation)}</small>
              </div>
              {item.body && <p>{item.body}</p>}
              <pre>{item.proposal.replacement || formatOperation(item.proposal.operation)}</pre>
              <div className="thread-actions">
                <button
                  onClick={(event) => {
                    event.stopPropagation();
                    acceptProposal(thread, item.proposal);
                  }}
                >
                  Accept
                </button>
                <button
                  className="secondary"
                  onClick={(event) => {
                    event.stopPropagation();
                    setStatus(thread, "rejected");
                  }}
                >
                  Decline
                </button>
                <button
                  className="secondary"
                  onClick={(event) => {
                    event.stopPropagation();
                    setStatus(thread, "superseded");
                  }}
                >
                  Stash
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function MarkdownBlock({ className, content }: { className?: string; content: string }) {
  const html = React.useMemo(() => {
    const parsed = marked.parse(content);
    return typeof parsed === "string" ? parsed : "";
  }, [content]);
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

function SettingsPanel({
  activeDoc,
  settings,
  aiProviderRuntime,
  hasNotionToken,
  exportBook,
  updateSettings,
  updateNotion,
  testNotion,
  publishActiveDocument,
  publishBookToNotion
}: {
  activeDoc?: DocumentMeta;
  settings: SettingsState;
  aiProviderRuntime: AiProviderRuntime[];
  hasNotionToken: boolean;
  exportBook: (format: "pdf" | "docx" | "epub") => void;
  updateSettings: (settings: SettingsState) => void;
  updateNotion: (input: { enabled: boolean; parentPageId: string; token?: string }) => void;
  testNotion: () => void;
  publishActiveDocument: () => void;
  publishBookToNotion: () => void;
}) {
  const notion = settings.notion ?? { enabled: false, parentPageId: "", documentPageIds: {} };
  const [enabled, setEnabled] = React.useState(notion.enabled);
  const [parentPageId, setParentPageId] = React.useState(notion.parentPageId);
  const [token, setToken] = React.useState("");
  const [aiProviders, setAiProviders] = React.useState(settings.aiProviders);

  React.useEffect(() => {
    setEnabled(notion.enabled);
    setParentPageId(notion.parentPageId);
  }, [notion.enabled, notion.parentPageId]);

  React.useEffect(() => {
    setAiProviders(settings.aiProviders);
  }, [settings.aiProviders]);

  function updateAiProvider(id: string, patch: Partial<SettingsState["aiProviders"][string]>) {
    setAiProviders((current) => ({
      ...current,
      [id]: {
        ...current[id],
        ...patch,
        permissions: current[id]?.permissions ?? ["comment", "propose"]
      }
    }));
  }

  function useDetectedProviderDefaults(runtime: AiProviderRuntime) {
    updateAiProvider(runtime.id, {
      enabled: runtime.available,
      command: runtime.commandPath ?? runtime.command,
      args: runtime.recommendedArgs ?? runtime.args,
      askArgs: runtime.recommendedAskArgs ?? runtime.askArgs ?? runtime.recommendedArgs ?? runtime.args,
      editArgs: runtime.recommendedEditArgs ?? runtime.editArgs ?? runtime.recommendedArgs ?? runtime.args
    });
  }

  const runtimeByProvider = React.useMemo(
    () => new Map(aiProviderRuntime.map((runtime) => [runtime.id, runtime])),
    [aiProviderRuntime]
  );

  return (
    <section className="settings-panel">
      <div>
        <h2>Actors</h2>
        {settings.actors.map((actor) => (
          <p key={actor.id}>
            <strong>{actor.name}</strong> · {actor.type} · {actor.permissions.join(", ")}
          </p>
        ))}
      </div>
      <div>
        <h2>AI Providers</h2>
        <div className="ai-provider-list">
          {Object.entries(aiProviders).map(([name, config]) => (
            <div key={name} className="ai-provider-card">
              <label className="check">
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(event) => updateAiProvider(name, { enabled: event.target.checked })}
                />
                <strong>{formatProviderName(name)}</strong>
              </label>
              {runtimeByProvider.get(name) && (
                <div className={runtimeByProvider.get(name)?.available ? "provider-status provider-status-ready" : "provider-status"}>
                  <Terminal size={13} />
                  <span>
                    {runtimeByProvider.get(name)?.available
                      ? `Detected at ${runtimeByProvider.get(name)?.commandPath}`
                      : runtimeByProvider.get(name)?.reason}
                  </span>
                  {runtimeByProvider.get(name)?.available && (
                    <button className="secondary" onClick={() => useDetectedProviderDefaults(runtimeByProvider.get(name)!)}>
                      Use defaults
                    </button>
                  )}
                </div>
              )}
              <label>
                Command
                <input value={config.command} onChange={(event) => updateAiProvider(name, { command: event.target.value })} />
              </label>
              <label>
                Ask args
                <input
                  value={config.askArgs ?? config.args}
                  onChange={(event) =>
                    updateAiProvider(name, { askArgs: event.target.value, args: event.target.value })
                  }
                  placeholder="{prompt}"
                />
              </label>
              <label>
                Edit args
                <input
                  value={config.editArgs ?? config.args}
                  onChange={(event) => updateAiProvider(name, { editArgs: event.target.value })}
                  placeholder="{prompt}"
                />
              </label>
            </div>
          ))}
        </div>
        <button className="secondary" onClick={() => updateSettings({ ...settings, aiProviders })}>
          <Terminal size={15} /> Save AI providers
        </button>
      </div>
      <div className="integration-panel">
        <h2>Notion</h2>
        <label className="check">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          Enabled
        </label>
        <label>
          Parent page ID or URL
          <input
            value={parentPageId}
            onChange={(event) => setParentPageId(event.target.value)}
            placeholder="Share this parent page with your Notion integration"
          />
        </label>
        <label>
          Internal integration token
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder={hasNotionToken ? "Stored locally; leave blank to keep it" : "secret_..."}
          />
        </label>
        <div className="button-row">
          <button onClick={() => updateNotion({ enabled, parentPageId, token: token || undefined })}>
            <Settings size={15} /> Save
          </button>
          <button className="secondary" onClick={testNotion}>
            <Cloud size={15} /> Test
          </button>
          <button className="secondary" onClick={publishActiveDocument} disabled={!activeDoc}>
            <Upload size={15} /> Publish doc
          </button>
          <button className="secondary" onClick={publishBookToNotion}>
            <Upload size={15} /> Publish book
          </button>
        </div>
        <p>
          Token storage is local-only in <code>.booktool/local-settings.json</code>; page IDs are committed with the book metadata.
        </p>
      </div>
      <div className="button-row">
        <button onClick={() => exportBook("pdf")}>PDF</button>
        <button onClick={() => exportBook("docx")}>DOCX</button>
        <button onClick={() => exportBook("epub")}>EPUB</button>
      </div>
    </section>
  );
}

function FolderPicker({
  listing,
  pickerPath,
  setPickerPath,
  listDirectory,
  openRepoAt,
  close
}: {
  listing: DirectoryListing | null;
  pickerPath: string;
  setPickerPath: (path: string) => void;
  listDirectory: (path: string) => Promise<void>;
  openRepoAt: (path: string) => Promise<void>;
  close: () => void;
}) {
  return (
    <section className="folder-picker" role="dialog" aria-label="Choose book repo">
      <div className="folder-picker-head">
        <div>
          <h2>Choose Book Repo</h2>
          <p>Select a folder that contains <code>.booktool/settings.json</code>.</p>
        </div>
        <button className="secondary" onClick={close}>Close</button>
      </div>
      <div className="folder-path-row">
        <input value={pickerPath} onChange={(event) => setPickerPath(event.target.value)} />
        <button onClick={() => listDirectory(pickerPath)}>Go</button>
      </div>
      {listing && (
        <>
          <div className="folder-actions">
            {listing.parentPath && (
              <button className="secondary" onClick={() => listDirectory(listing.parentPath!)}>
                Up
              </button>
            )}
            <button disabled={!listing.isScriptStudioRepo} onClick={() => openRepoAt(listing.path)}>
              <FolderOpen size={15} /> Open selected repo
            </button>
            <span className={listing.isScriptStudioRepo ? "repo-valid" : "repo-invalid"}>
              {listing.isScriptStudioRepo ? "Script Studio repo" : "Not a Script Studio repo"}
            </span>
          </div>
          <div className="folder-list">
            {listing.directories.map((directory) => (
              <button key={directory.path} onClick={() => listDirectory(directory.path)}>
                <FolderOpen size={15} />
                <span>{directory.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Unknown error";
}

function getDocumentSelectionToolbarState(
  activeDoc: DocumentMeta | undefined,
  documentElement: HTMLElement | null
): SelectionToolbarState | null {
  if (!activeDoc || !documentElement || typeof window === "undefined") return null;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const selectionNode =
    range.commonAncestorContainer.nodeType === Node.TEXT_NODE
      ? range.commonAncestorContainer.parentNode
      : range.commonAncestorContainer;
  if (!selectionNode || !documentElement.contains(selectionNode)) return null;

  const selectedText = selection.toString().trim();
  if (!selectedText) return null;

  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
  const bounds = range.getBoundingClientRect();
  const visualBounds = rects.length
    ? rects.reduce(
        (current, rect) => ({
          top: Math.min(current.top, rect.top),
          right: Math.max(current.right, rect.right),
          bottom: Math.max(current.bottom, rect.bottom),
          left: Math.min(current.left, rect.left)
        }),
        { top: rects[0].top, right: rects[0].right, bottom: rects[0].bottom, left: rects[0].left }
      )
    : { top: bounds.top, right: bounds.right, bottom: bounds.bottom, left: bounds.left };
  const width = Math.max(0, visualBounds.right - visualBounds.left);
  const height = Math.max(0, visualBounds.bottom - visualBounds.top);
  if (!width && !height) return null;

  const gutter = 12;
  const estimatedToolbarWidth = 176;
  const sideFits = visualBounds.right + gutter + estimatedToolbarWidth <= window.innerWidth - gutter;
  if (sideFits) {
    return {
      selectedText,
      placement: "side",
      left: clamp(visualBounds.right + gutter, gutter, window.innerWidth - estimatedToolbarWidth - gutter),
      top: clamp(visualBounds.top + height / 2, 72, window.innerHeight - 72)
    };
  }

  return {
    selectedText,
    placement: "above",
    left: clamp(visualBounds.left + width / 2, 180, window.innerWidth - 180),
    top: clamp(visualBounds.top - gutter, 76, window.innerHeight - 24)
  };
}

function renderDocumentHtml(content: string, highlights: DocumentHighlight[]) {
  const parsed = marked.parse(content);
  const html = typeof parsed === "string" ? parsed : "";
  return applyThreadHighlights(html, highlights);
}

function applyThreadHighlights(html: string, highlights: DocumentHighlight[]) {
  if (!highlights.length || typeof document === "undefined") return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  const orderedHighlights = highlights
    .filter((highlight) => highlight.text.trim())
    .sort(
      (a, b) =>
        Number(b.variant === "draft") - Number(a.variant === "draft") ||
        Number(b.active) - Number(a.active) ||
        b.text.length - a.text.length
    );
  for (const highlight of orderedHighlights) {
    highlightFirstTextMatch(template.content, highlight);
  }
  return template.innerHTML;
}

function highlightFirstTextMatch(root: DocumentFragment, highlight: DocumentHighlight) {
  const text = highlight.text.trim();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue?.includes(text)) return NodeFilter.FILTER_SKIP;
      const parent = node.parentElement;
      if (parent?.closest("mark.thread-anchor, mark.selection-draft-anchor")) return NodeFilter.FILTER_SKIP;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const node = walker.nextNode();
  if (!node?.parentNode) return;

  const value = node.nodeValue ?? "";
  const index = value.indexOf(text);
  if (index < 0) return;

  const before = value.slice(0, index);
  const after = value.slice(index + text.length);
  const parent = node.parentNode;
  if (before) parent.insertBefore(document.createTextNode(before), node);

  const mark = document.createElement("mark");
  if (highlight.variant === "draft") {
    mark.className = "selection-draft-anchor";
    mark.dataset.selectionDraft = "true";
  } else {
    mark.className = highlight.active ? "active thread-anchor" : "thread-anchor";
    mark.dataset.threadId = highlight.id;
  }
  mark.textContent = text;
  parent.insertBefore(mark, node);

  if (after) parent.insertBefore(document.createTextNode(after), node);
  parent.removeChild(node);
}

function buildAgentOptions(runtimes?: AiProviderRuntime[], settings?: SettingsState) {
  if (runtimes?.length) {
    return runtimes.map((runtime) => ({
      id: runtime.id,
      name: runtime.name,
      enabled: runtime.available,
      configured: runtime.enabled,
      available: runtime.available,
      ready: runtime.ready,
      reason: runtime.reason
    }));
  }
  return Object.entries(settings?.aiProviders ?? {}).map(([id, config]) => ({
    id,
    name: formatProviderName(id),
    enabled: config.enabled,
    configured: config.enabled,
    available: true,
    ready: config.enabled
  }));
}

function formatProviderName(id: string) {
  if (id === "codexCli") return "Codex";
  if (id === "claudeCode") return "Claude";
  return id
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function initials(name: string) {
  const letters = name
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2);
  return letters || "?";
}

function latestAgentJobByProvider(jobs: AgentJob[]) {
  const map = new Map<string, AgentJob>();
  for (const job of sortAgentJobs(jobs)) {
    if (!map.has(job.provider)) map.set(job.provider, job);
  }
  return map;
}

function sortAgentJobs(jobs: AgentJob[]) {
  return jobs.slice().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function sortAgentQueueJobs(jobs: AgentJob[]) {
  return jobs.slice().sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

function isAgentJobActive(status: AgentJobStatus) {
  return status === "queued" || status === "running";
}

function sidebarChapterAgentJobsByPath(jobs: AgentJob[]) {
  const jobsByPath = new Map<string, AgentJob>();
  const seenPaths = new Set<string>();
  for (const job of sortAgentJobs(jobs)) {
    if (seenPaths.has(job.documentPath)) continue;
    seenPaths.add(job.documentPath);
    if (isAgentJobActive(job.status) || job.status === "completed") {
      jobsByPath.set(job.documentPath, job);
    }
  }
  return jobsByPath;
}

function agentButtonLabel(agent: AgentOption, job: AgentJob | undefined, alreadyAsked: boolean, mode: AgentRequestMode) {
  const action = mode === "edit" ? "edit" : "ask";
  if (!agent.available) return `${agent.name} missing`;
  if (!agent.configured && !job) return `Enable & ${action}`;
  if (!job) return alreadyAsked && mode === "ask" ? `Asked ${agent.name}` : `${action === "ask" ? "Ask" : "Edit"} ${agent.name}`;
  if (job.status === "queued") return `${agent.name} queued`;
  if (job.status === "running") return `${agent.name} running`;
  if (job.status === "failed") return `Retry ${agent.name}`;
  return job.mode === "edit" ? `Edited by ${agent.name}` : `Asked ${agent.name}`;
}

function agentButtonTitle(agent: AgentOption, mode: AgentRequestMode, blockedByPendingChanges: boolean) {
  if (blockedByPendingChanges) return "Save or revert pending manuscript edits before starting another agent request.";
  if (!agent.available) return agent.reason ?? `${agent.name} CLI was not found.`;
  if (!agent.configured) return `Enable ${agent.name} for this repo and ${mode === "edit" ? "let it edit this document" : "ask it a question"}.`;
  return mode === "edit" ? `Authorize ${agent.name} to edit this document` : `Ask ${agent.name}`;
}

function agentJobIcon(status: AgentJobStatus) {
  if (status === "completed") return <CheckCircle2 size={13} />;
  if (status === "failed") return <XCircle size={13} />;
  return <Clock size={13} />;
}

function agentJobStatusText(job: AgentJob) {
  if (job.status === "queued") return "Waiting in queue";
  if (job.status === "running") return `Running CLI request (${Math.round(job.progress)}%)`;
  if (job.status === "completed") return job.mode === "edit" && job.changedPaths?.length ? "Edits pending review" : "Completed";
  if (job.status === "failed") return job.error ? `Failed: ${job.error}` : "Failed";
  return "Cancelled";
}

function agentJobQueueStatusText(job: AgentJob) {
  if (job.status === "queued") return "Waiting in queue";
  if (job.status === "running") return `Running ${Math.round(job.progress)}%`;
  if (job.status === "completed") return job.mode === "edit" && job.changedPaths?.length ? "Edits pending review" : "Completed";
  if (job.status === "failed") return "Failed";
  return "Cancelled";
}

function formatAgentJobTitle(job: AgentJob) {
  const instruction = job.instruction.trim();
  if (instruction) return instruction;
  return `${job.providerName} ${job.mode === "edit" ? "edit request" : "question"}`;
}

function formatQueuePosition(job: AgentJob, position?: number) {
  if (job.status === "running") return "Running";
  if (position === 1) return "Next";
  return position ? `#${position}` : "Queued";
}

function formatQueueSummary(activeCount: number, historyCount: number) {
  const total = activeCount + historyCount;
  if (activeCount > 0) return `${activeCount} active, ${total} total`;
  return `${total} ${total === 1 ? "request" : "requests"}`;
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatRelativeTime(value: string) {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "";
  const diff = Math.max(0, Date.now() - time);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatOperation(operation: Operation) {
  return operation.replace(/_/g, " ");
}

function createProposalId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `proposal-${Date.now()}`;
}

function reorderById<T extends { id: string; order: number }>(items: T[], id: string, direction: -1 | 1) {
  const sorted = items.slice().sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const index = sorted.findIndex((item) => item.id === id);
  const targetIndex = index + direction;
  if (index < 0 || targetIndex < 0 || targetIndex >= sorted.length) return null;
  const [item] = sorted.splice(index, 1);
  sorted.splice(targetIndex, 0, item);
  return sorted.map((entry, order) => ({ ...entry, order }));
}

function reorderDocumentByPath(documents: SettingsState["documents"], path: string, direction: -1 | 1) {
  const document = documents.find((doc) => doc.path === path);
  if (!document) return null;
  const groupKey = documentGroupKey(document);
  const group = documents
    .filter((doc) => documentGroupKey(doc) === groupKey)
    .sort((a, b) => a.order - b.order || a.path.localeCompare(b.path));
  const index = group.findIndex((doc) => doc.path === path);
  const targetIndex = index + direction;
  if (index < 0 || targetIndex < 0 || targetIndex >= group.length) return null;
  const currentOrder = group[index].order;
  const targetOrder = group[targetIndex].order;
  return normalizeDocumentOrders(
    documents.map((doc) => {
      if (doc.path === group[index].path) return { ...doc, order: targetOrder };
      if (doc.path === group[targetIndex].path) return { ...doc, order: currentOrder };
      return doc;
    })
  );
}

function normalizeSidebarOrder(settings: SettingsState): SettingsState {
  return {
    ...settings,
    parts: (settings.parts ?? []).slice().sort((a, b) => a.order - b.order || a.title.localeCompare(b.title)).map((part, order) => ({ ...part, order })),
    documents: normalizeDocumentOrders(settings.documents)
  };
}

function normalizeDocumentOrders(documents: SettingsState["documents"]) {
  return documents
    .slice()
    .sort((a, b) => documentTypeOrder(a) - documentTypeOrder(b) || a.order - b.order || a.path.localeCompare(b.path))
    .map((doc, order) => ({ ...doc, order }));
}

function documentGroupKey(document: Pick<DocumentMeta, "type" | "partId">) {
  return `${document.type}:${document.type === "chapter" ? document.partId ?? "unparted" : ""}`;
}

function documentTypeOrder(document: Pick<DocumentMeta, "type">) {
  if (document.type === "summary") return 0;
  if (document.type === "chapter") return 1;
  return 2;
}

function sortDocuments(a: Pick<DocumentMeta, "order" | "title" | "path">, b: Pick<DocumentMeta, "order" | "title" | "path">) {
  return a.order - b.order || a.title.localeCompare(b.title) || a.path.localeCompare(b.path);
}

function nextChapterDraft(state: BookState | null) {
  const documents = state?.documents ?? [];
  const paths = new Set(documents.map((doc) => doc.path));
  let chapterNumber = documents.filter((doc) => doc.type === "chapter").length + 1;
  let path = `chapters/chapter-${chapterNumber}.md`;
  while (paths.has(path)) {
    chapterNumber += 1;
    path = `chapters/chapter-${chapterNumber}.md`;
  }
  return {
    path,
    title: `Chapter ${chapterNumber}`,
    type: "chapter" as DocumentType
  };
}

function nextPartTitle(state: BookState | null) {
  return `Part ${(state?.settings.parts?.length ?? 0) + 1}`;
}

function readRecentRepos() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_REPOS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, 10) : [];
  } catch {
    return [];
  }
}

function rememberRepo(repoPath: string, setRecentRepos: React.Dispatch<React.SetStateAction<string[]>>) {
  setRecentRepos((current) => {
    const next = [repoPath, ...current.filter((path) => path !== repoPath)].slice(0, 10);
    localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify(next));
    return next;
  });
}

function readSidebarWidths() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SIDEBAR_WIDTHS_KEY) ?? "{}");
    return {
      left: clamp(Number(parsed.left) || 280, 220, 440),
      right: clamp(Number(parsed.right) || 360, 280, 560)
    };
  } catch {
    return { left: 280, right: 360 };
  }
}

function readReaderFontSize() {
  return clamp(Number(localStorage.getItem(READER_FONT_SIZE_KEY)) || 20, 16, 28);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function syncRepoUrl(state: BookState) {
  const slug = uniqueRepoSlug(state);
  const slugMap = readRepoSlugMap();
  slugMap[slug] = state.repoPath;
  localStorage.setItem(REPO_SLUGS_KEY, JSON.stringify(slugMap));
  const nextPath = `/script/${slug}`;
  if (window.location.pathname !== nextPath) {
    window.history.pushState({ repoPath: state.repoPath }, "", nextPath);
  }
}

function readRepoSlugMap() {
  try {
    const parsed = JSON.parse(localStorage.getItem(REPO_SLUGS_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function readCurrentRepoSlug() {
  const match = window.location.pathname.match(/^\/script\/([^/]+)$/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

function uniqueRepoSlug(state: BookState) {
  const base = slugify(state.settings.title || lastPathSegment(state.repoPath) || "book");
  const existing = readRepoSlugMap();
  if (!existing[base] || existing[base] === state.repoPath) return base;
  const repoSuffix = slugify(lastPathSegment(state.repoPath));
  const candidate = `${base}-${repoSuffix}`;
  if (!existing[candidate] || existing[candidate] === state.repoPath) return candidate;
  return `${candidate}-${hashPath(state.repoPath)}`;
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || "book";
}

function lastPathSegment(value: string) {
  return value.split("/").filter(Boolean).at(-1) ?? "";
}

function hashPath(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36).slice(0, 5);
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
