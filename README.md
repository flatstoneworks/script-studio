# Script Studio

Script Studio is a local-first web app for writing and reviewing books stored as git repositories. The product idea is that manuscript files are markdown, app metadata lives beside the manuscript, and meaningful changes flow through comments and proposals instead of direct edits.

The current repo contains an early Vite/React + Node implementation of that product direction. It includes a working local app shell, a git-backed book service, a sample book repo, and the first pieces of the comment/proposal workflow.

## Current Status

Implemented or scaffolded:

- Local web app using React, Vite, TypeScript, Express, and the Flatstoneworks UI package.
- Create/open local Script Studio book repos.
- Fixed repo convention using markdown documents plus `.booktool` metadata.
- Git initialization and automatic commits for meaningful service actions.
- `.booktool/events.jsonl` append-only event log.
- One JSON file per comment/request thread, plus derived indexes for versions and agent jobs.
- Collapsible, resizable document sidebar.
- Rendered markdown document reader.
- Basic full-text search across loaded markdown documents.
- Comment/request sidebar with active thread filtering.
- Selection-based comment anchors highlighted in the rendered document.
- Sanitized markdown rendering for manuscript content and agent responses.
- Proposal accept flow for four operations:
  - `replace_selection`
  - `insert_after_selection`
  - `delete_selection`
  - `replace_document`
- Per-document version records after accepted proposals.
- AI provider configuration model for Codex CLI and Claude Code.
- Background agent job queue wired through the API and UI.
- Isolated temporary workspaces for AI edit requests, with only the authorized document copied back for review.
- Settings surface for actors, AI providers, exports, and Notion publishing.
- Pandoc-backed export endpoints for PDF, DOCX, and EPUB.
- Sample `humanoid-robots-book` repo with imported chapters and `.booktool` metadata.

Known gaps:

- AI requests are queued and executed, but agent outputs are still plain-text comments or pending direct document edits rather than structured proposal objects.
- PDF, DOCX, and EPUB export requires Pandoc on PATH. PDF export uses Typst when available.
- Version history is visible in a header dropdown, but it is not yet a full restore/compare workflow.
- Anchors store source offsets, selected text, context, and document version metadata, but proposal application still needs stronger conflict handling against immutable base versions.
- Proposal application finds the first matching selected text in the current document instead of validating against a specific immutable document version.
- Document reorder is metadata-supported at the API level but not yet implemented as a complete sidebar drag/reorder workflow.
- External repo change detection exists before writes, but conflict resolution is still a hard stop rather than an assisted merge flow.
- Agent sandboxing still depends on provider CLI behavior and local permissions; structured JSON results and stricter patch validation remain future work.

## Product Model

A Script Studio book repo is self-contained:

```text
book-repo/
  summary.md
  chapters/
    chapter-1.md
  .booktool/
    events.jsonl
    settings.json
    threads/
      thread-id.json
    indexes/
      versions.json
      agent-jobs.json
```

Markdown files hold manuscript content. `.booktool` holds product metadata, per-thread comment records, and derived indexes. Git is intentionally invisible in the UI, but every meaningful action is committed so the repo remains auditable and portable.

Document types are lightweight:

- `summary`: included in AI context.
- `chapter`: primary manuscript documents and default export scope.
- `note`: generic markdown support material.

## Core Workflow

1. Open or create a local book repo.
2. Choose a document from the left sidebar.
3. Read the rendered markdown in the center pane.
4. Select text and attach a request/comment from the right sidebar.
5. Ask a human or AI actor to produce a proposal.
6. Review proposal cards in the right sidebar.
7. Accept, decline, stash, or resolve the thread.
8. Accepting a proposal updates the markdown document, records a new version, and commits the change.

The target product model is that humans and AI agents are symmetric actors: both can comment and propose, while applying proposals depends on permissions.

## Tech Stack

- React 19
- Vite 6
- TypeScript
- Express
- `marked` for markdown rendering
- `gray-matter` for markdown metadata parsing
- `nanoid` for IDs
- `lucide-react` for icons
- `@flatstoneworks/ui` for shared theme/base styles

## Getting Started

Install dependencies:

```bash
npm install
```

Run the local app:

```bash
npm run dev
```

The dev setup starts:

- API server: `http://127.0.0.1:4317`
- Vite client: `http://127.0.0.1:5173`

Build the app:

```bash
npm run build
```

## Useful Scripts

```bash
npm run dev      # Run API and client together
npm run server   # Run only the Express API in watch mode
npm run client   # Run only the Vite client
npm run build    # Type-check and build the frontend and server
npm run start    # Run the built server and serve the built frontend
```

## API Overview

Current server routes include:

- `GET /api/state`
- `POST /api/repos/create`
- `POST /api/repos/open`
- `GET /api/filesystem/home`
- `GET /api/filesystem/list`
- `POST /api/filesystem/pick-folder`
- `POST /api/documents`
- `PATCH /api/documents/meta`
- `POST /api/parts`
- `PATCH /api/parts/:id`
- `POST /api/threads`
- `POST /api/threads/:id/items`
- `POST /api/threads/:id/status`
- `POST /api/threads/:id/accept`
- `PUT /api/settings`
- `POST /api/ai/request`
- `GET /api/agent-jobs`
- `POST /api/ai/providers/:provider/enable`
- `POST /api/changes/save`
- `POST /api/changes/revert`
- `POST /api/export/:format`
- Notion integration routes under `/api/notion/*`

## Next Implementation Priorities

1. Convert AI ask/edit results into structured proposal objects with schema validation.
2. Add assisted conflict resolution for stale anchors and external git changes.
3. Add document version restore/compare views.
4. Implement document and part reordering in the sidebar.
5. Add automated tests for path validation, proposal application, agent isolation, and git write flows.
6. Expose recent repo management beyond local browser storage.

## Sample Book Repo

The workspace includes `humanoid-robots-book/`, a Script Studio book repo with imported chapter markdown files and `.booktool` metadata. It is useful for testing document navigation, rendered reading, search, comments, metadata, and export stubs.
