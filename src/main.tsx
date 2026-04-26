import React from "react";
import { createRoot } from "react-dom/client";
import { marked } from "marked";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Cloud,
  FilePlus,
  History,
  MessageSquarePlus,
  Moon,
  PanelLeftClose,
  PanelRightClose,
  Search,
  Settings,
  Sparkles,
  Sun,
  Upload
} from "lucide-react";
import "./styles.css";

type DocumentType = "summary" | "chapter" | "note";
type Status = "open" | "in_discussion" | "accepted" | "rejected" | "resolved" | "superseded" | "stale";
type Operation = "replace_selection" | "insert_after_selection" | "delete_selection" | "replace_document";

interface DocumentMeta {
  path: string;
  title: string;
  type: DocumentType;
  order: number;
  content: string;
  hash: string;
}

interface Anchor {
  type: "selection" | "block" | "document" | "proposal";
  documentPath: string;
  selectedText?: string;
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

interface SettingsState {
  title: string;
  currentActorId: string;
  actors: Array<{ id: string; name: string; type: string; permissions: string[] }>;
  aiProviders: Record<string, { enabled: boolean; command: string; args: string; permissions: string[] }>;
  notion?: {
    enabled: boolean;
    parentPageId: string;
    documentPageIds: Record<string, string>;
    bookPageId?: string;
  };
  documents: Array<Omit<DocumentMeta, "content" | "hash">>;
  schemaVersion: 1;
}

interface BookState {
  repoPath: string;
  settings: SettingsState;
  documents: DocumentMeta[];
  threads: Thread[];
  versions: Version[];
  integrations: {
    notion: {
      hasToken: boolean;
    };
  };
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

function App() {
  const [state, setState] = React.useState<BookState | null>(null);
  const [activePath, setActivePath] = React.useState<string>("");
  const [repoPath, setRepoPath] = React.useState(DEFAULT_REPO_PATH);
  const [title, setTitle] = React.useState(DEFAULT_BOOK_TITLE);
  const [error, setError] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [selectedText, setSelectedText] = React.useState("");
  const [leftOpen, setLeftOpen] = React.useState(true);
  const [rightOpen, setRightOpen] = React.useState(true);
  const [showHidden, setShowHidden] = React.useState(false);
  const [theme, setTheme] = React.useState<"dark" | "light">("dark");
  const [composer, setComposer] = React.useState<"comment" | "proposal" | "ai">("comment");
  const [body, setBody] = React.useState("");
  const [replacement, setReplacement] = React.useState("");
  const [operation, setOperation] = React.useState<Operation>("replace_selection");
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [newDoc, setNewDoc] = React.useState({ path: "chapter-1.md", title: "Chapter 1", type: "chapter" as DocumentType });

  React.useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const activeDoc = state?.documents.find((doc) => doc.path === activePath) ?? state?.documents[0];
  const visibleThreads =
    state?.threads.filter((thread) => {
      const matchesDoc = activeDoc ? thread.documentPath === activeDoc.path : true;
      const isHidden = ["accepted", "rejected", "resolved", "superseded"].includes(thread.status);
      return matchesDoc && (showHidden || !isHidden);
    }) ?? [];

  const searchResults = React.useMemo(() => {
    if (!state || !query.trim()) return [];
    const needle = query.toLowerCase();
    return state.documents.filter((doc) =>
      [doc.title, doc.path, doc.content].some((field) => field.toLowerCase().includes(needle))
    );
  }, [state, query]);

  async function load(nextState: BookState) {
    setState(nextState);
    setActivePath((current) => current || nextState.documents[0]?.path || "");
    setError("");
  }

  async function createRepo() {
    const resolvedRepoPath = repoPath.trim() || DEFAULT_REPO_PATH;
    const resolvedTitle = title.trim() || DEFAULT_BOOK_TITLE;
    setRepoPath(resolvedRepoPath);
    setTitle(resolvedTitle);
    try {
      await load(
        await api.request<BookState>("/api/repos/create", {
          method: "POST",
          body: JSON.stringify({ repoPath: resolvedRepoPath, title: resolvedTitle })
        })
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function openRepo() {
    const resolvedRepoPath = repoPath.trim() || DEFAULT_REPO_PATH;
    setRepoPath(resolvedRepoPath);
    try {
      await load(
        await api.request<BookState>("/api/repos/open", {
          method: "POST",
          body: JSON.stringify({ repoPath: resolvedRepoPath })
        })
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function addDocument() {
    try {
      const next = await api.request<BookState>("/api/documents", { method: "POST", body: JSON.stringify(newDoc) });
      await load(next);
      setActivePath(newDoc.path);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function submitThread() {
    if (!activeDoc || !body.trim()) return;
    const proposal =
      composer === "proposal"
        ? { id: crypto.randomUUID(), operation, replacement, rationale: body }
        : undefined;
    const anchor: Anchor = {
      type: selectedText ? "selection" : "document",
      documentPath: activeDoc.path,
      selectedText: selectedText || undefined
    };
    try {
      const next = await api.request<BookState>("/api/threads", {
        method: "POST",
        body: JSON.stringify({
          documentPath: activeDoc.path,
          anchor,
          body,
          itemType: composer === "ai" ? "ai_request" : proposal ? "proposal" : "comment",
          proposal
        })
      });
      await load(next);
      setBody("");
      setReplacement("");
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
              <Upload size={16} /> Open
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="icon-button" onClick={() => setLeftOpen(!leftOpen)} title="Toggle documents">
          {leftOpen ? <PanelLeftClose size={18} /> : <ChevronRight size={18} />}
        </button>
        <div className="search-box">
          <Search size={17} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search manuscript" />
          {searchResults.length > 0 && (
            <div className="search-results">
              {searchResults.map((doc) => (
                <button key={doc.path} onClick={() => setActivePath(doc.path)}>
                  <strong>{doc.title}</strong>
                  <span>{doc.path}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="doc-heading">
          <strong>{activeDoc?.title ?? "No document"}</strong>
          <span>{activeDoc?.path}</span>
        </div>
        <VersionChip versions={state.versions} documentPath={activeDoc?.path} />
        <button className="icon-button" onClick={() => setSettingsOpen(!settingsOpen)} title="Actor settings">
          <Settings size={18} />
        </button>
        <button className="icon-button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} title="Toggle theme">
          {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button className="icon-button" onClick={() => setRightOpen(!rightOpen)} title="Toggle threads">
          {rightOpen ? <PanelRightClose size={18} /> : <ChevronLeft size={18} />}
        </button>
      </header>

      <div className={`workspace ${leftOpen ? "" : "left-collapsed"} ${rightOpen ? "" : "right-collapsed"}`}>
        <aside className="left-pane">
          <div className="pane-title">Documents</div>
          <div className="document-list">
            {state.documents.map((doc) => (
              <button key={doc.path} className={doc.path === activeDoc?.path ? "active" : ""} onClick={() => setActivePath(doc.path)}>
                <span>{doc.title}</span>
                <small>{doc.type} · {doc.path}</small>
              </button>
            ))}
          </div>
          <div className="add-document">
            <input value={newDoc.title} onChange={(event) => setNewDoc({ ...newDoc, title: event.target.value })} />
            <input value={newDoc.path} onChange={(event) => setNewDoc({ ...newDoc, path: event.target.value })} />
            <select value={newDoc.type} onChange={(event) => setNewDoc({ ...newDoc, type: event.target.value as DocumentType })}>
              <option value="chapter">chapter</option>
              <option value="summary">summary</option>
              <option value="note">note</option>
            </select>
            <button onClick={addDocument}>
              <FilePlus size={15} /> Add
            </button>
          </div>
        </aside>

        <section className="reader">
          {error && <div className="notice">{error}</div>}
          {settingsOpen && (
            <SettingsPanel
              activeDoc={activeDoc}
              settings={state.settings}
              hasNotionToken={state.integrations.notion.hasToken}
              exportBook={exportBook}
              updateNotion={updateNotion}
              testNotion={testNotion}
              publishActiveDocument={publishActiveDocument}
              publishBookToNotion={publishBookToNotion}
            />
          )}
          <article
            className="document"
            onMouseUp={() => setSelectedText(window.getSelection()?.toString().trim() ?? "")}
            dangerouslySetInnerHTML={{ __html: marked.parse(activeDoc?.content ?? "") }}
          />
        </section>

        <aside className="right-pane">
          <div className="thread-toolbar">
            <div className="pane-title">Threads</div>
            <label className="check">
              <input type="checkbox" checked={showHidden} onChange={(event) => setShowHidden(event.target.checked)} />
              History
            </label>
          </div>
          <div className="composer">
            <div className="segmented">
              <button className={composer === "comment" ? "active" : ""} onClick={() => setComposer("comment")}>
                <MessageSquarePlus size={15} /> Comment
              </button>
              <button className={composer === "proposal" ? "active" : ""} onClick={() => setComposer("proposal")}>
                <History size={15} /> Proposal
              </button>
              <button className={composer === "ai" ? "active" : ""} onClick={() => setComposer("ai")}>
                <Sparkles size={15} /> AI
              </button>
            </div>
            {selectedText && <p className="selection">Selected: {selectedText.slice(0, 140)}</p>}
            <textarea value={body} onChange={(event) => setBody(event.target.value)} placeholder={composer === "ai" ? "Ask an AI actor..." : "Write a note..."} />
            {composer === "proposal" && (
              <>
                <select value={operation} onChange={(event) => setOperation(event.target.value as Operation)}>
                  <option value="replace_selection">replace selection</option>
                  <option value="insert_after_selection">insert after selection</option>
                  <option value="delete_selection">delete selection</option>
                  <option value="replace_document">replace document</option>
                </select>
                <textarea value={replacement} onChange={(event) => setReplacement(event.target.value)} placeholder="Replacement markdown" />
              </>
            )}
            <button onClick={submitThread}>{composer === "ai" ? "Record request" : "Create"}</button>
          </div>
          <div className="threads">
            {visibleThreads.map((thread) => (
              <ThreadCard key={thread.id} thread={thread} setStatus={setStatus} acceptProposal={acceptProposal} />
            ))}
          </div>
        </aside>
      </div>
    </main>
  );
}

function VersionChip({ versions, documentPath }: { versions: Version[]; documentPath?: string }) {
  const latest = versions.find((version) => version.documentPath === documentPath);
  return (
    <div className="version-chip">
      <History size={15} />
      <span>{latest ? latest.commitHash.slice(0, 7) : "draft"}</span>
    </div>
  );
}

function ThreadCard({
  thread,
  setStatus,
  acceptProposal
}: {
  thread: Thread;
  setStatus: (thread: Thread, status: Status) => void;
  acceptProposal: (thread: Thread, proposal: Proposal) => void;
}) {
  const proposals = thread.items.flatMap((item) => (item.proposal ? [item.proposal] : []));
  return (
    <section className="thread-card">
      <div className="thread-head">
        <span className={`status ${thread.status}`}>{thread.status}</span>
        <small>{thread.anchor.type}</small>
      </div>
      {thread.anchor.selectedText && <blockquote>{thread.anchor.selectedText}</blockquote>}
      {thread.items.map((item) => (
        <div key={item.id} className="thread-item">
          <small>{item.type}</small>
          <p>{item.body}</p>
          {item.proposal && (
            <pre>{item.proposal.replacement || item.proposal.operation}</pre>
          )}
        </div>
      ))}
      <div className="thread-actions">
        {proposals.map((proposal) => (
          <button key={proposal.id} onClick={() => acceptProposal(thread, proposal)}>Accept</button>
        ))}
        <button onClick={() => setStatus(thread, "rejected")}>Reject</button>
        <button onClick={() => setStatus(thread, "resolved")}>Resolve</button>
      </div>
    </section>
  );
}

function SettingsPanel({
  activeDoc,
  settings,
  hasNotionToken,
  exportBook,
  updateNotion,
  testNotion,
  publishActiveDocument,
  publishBookToNotion
}: {
  activeDoc?: DocumentMeta;
  settings: SettingsState;
  hasNotionToken: boolean;
  exportBook: (format: "pdf" | "docx" | "epub") => void;
  updateNotion: (input: { enabled: boolean; parentPageId: string; token?: string }) => void;
  testNotion: () => void;
  publishActiveDocument: () => void;
  publishBookToNotion: () => void;
}) {
  const notion = settings.notion ?? { enabled: false, parentPageId: "", documentPageIds: {} };
  const [enabled, setEnabled] = React.useState(notion.enabled);
  const [parentPageId, setParentPageId] = React.useState(notion.parentPageId);
  const [token, setToken] = React.useState("");

  React.useEffect(() => {
    setEnabled(notion.enabled);
    setParentPageId(notion.parentPageId);
  }, [notion.enabled, notion.parentPageId]);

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
        {Object.entries(settings.aiProviders).map(([name, config]) => (
          <p key={name}>
            <strong>{name}</strong> · {config.enabled ? "enabled" : "disabled"} · {config.command} {config.args}
          </p>
        ))}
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

function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Unknown error";
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
