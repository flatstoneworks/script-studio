import cors from "cors";
import express from "express";
import { z } from "zod";
import { BookService } from "./bookService.js";

const app = express();
const service = new BookService();

app.use(cors());
app.use(express.json({ limit: "25mb" }));

const documentType = z.enum(["summary", "chapter", "note"]);
const status = z.enum(["open", "in_discussion", "accepted", "rejected", "resolved", "superseded", "stale"]);
const proposalOperation = z.enum([
  "replace_selection",
  "insert_after_selection",
  "delete_selection",
  "replace_document"
]);

app.get("/api/state", asyncHandler(async (_req, res) => res.json(await service.getState())));

app.post("/api/repos/create", asyncHandler(async (req, res) => {
  const body = z.object({ repoPath: z.string().min(1), title: z.string().min(1).optional() }).parse(req.body);
  res.json(await service.createRepo(body.repoPath, body.title));
}));

app.post("/api/repos/open", asyncHandler(async (req, res) => {
  const body = z.object({ repoPath: z.string().min(1) }).parse(req.body);
  res.json(await service.openRepo(body.repoPath));
}));

app.post("/api/documents", asyncHandler(async (req, res) => {
  const body = z.object({
    path: z.string().min(1),
    title: z.string().min(1),
    type: documentType,
    content: z.string().optional()
  }).parse(req.body);
  res.json(await service.addDocument(body));
}));

app.patch("/api/documents/meta", asyncHandler(async (req, res) => {
  const body = z.object({
    path: z.string().min(1),
    title: z.string().min(1),
    type: documentType,
    order: z.number()
  }).parse(req.body);
  res.json(await service.updateDocumentMeta(body));
}));

app.post("/api/threads", asyncHandler(async (req, res) => {
  const body = z.object({
    documentPath: z.string().min(1),
    anchor: z.object({
      type: z.enum(["selection", "block", "document", "proposal"]),
      documentPath: z.string(),
      selectedText: z.string().optional(),
      start: z.number().optional(),
      end: z.number().optional(),
      blockIndex: z.number().optional(),
      proposalId: z.string().optional()
    }),
    body: z.string().min(1),
    itemType: z.enum(["comment", "question", "ai_request", "proposal", "decision"]).optional(),
    proposal: z.object({
      id: z.string(),
      operation: proposalOperation,
      replacement: z.string().optional(),
      rationale: z.string().optional()
    }).optional()
  }).parse(req.body);
  res.json(await service.addThread(body));
}));

app.post("/api/threads/:id/items", asyncHandler(async (req, res) => {
  const body = z.object({
    body: z.string().min(1),
    type: z.enum(["comment", "question", "ai_request", "proposal", "decision"]),
    proposal: z.object({
      id: z.string(),
      operation: proposalOperation,
      replacement: z.string().optional(),
      rationale: z.string().optional()
    }).optional()
  }).parse(req.body);
  res.json(await service.addThreadItem(String(req.params.id), body));
}));

app.post("/api/threads/:id/status", asyncHandler(async (req, res) => {
  const body = z.object({ status }).parse(req.body);
  res.json(await service.setThreadStatus(String(req.params.id), body.status));
}));

app.post("/api/threads/:id/accept", asyncHandler(async (req, res) => {
  const body = z.object({ proposalId: z.string().min(1) }).parse(req.body);
  res.json(await service.acceptProposal(String(req.params.id), body.proposalId));
}));

app.put("/api/settings", asyncHandler(async (req, res) => {
  res.json(await service.updateSettings(req.body));
}));

app.put("/api/notion/settings", asyncHandler(async (req, res) => {
  const body = z.object({
    enabled: z.boolean(),
    parentPageId: z.string(),
    token: z.string().optional()
  }).parse(req.body);
  res.json(await service.updateNotionSettings(body));
}));

app.post("/api/notion/test", asyncHandler(async (_req, res) => {
  res.json(await service.testNotionConnection());
}));

app.post("/api/notion/publish-document", asyncHandler(async (req, res) => {
  const body = z.object({ documentPath: z.string().min(1) }).parse(req.body);
  res.json(await service.publishDocumentToNotion(body.documentPath));
}));

app.post("/api/notion/publish-book", asyncHandler(async (_req, res) => {
  res.json(await service.publishBookToNotion());
}));

app.post("/api/ai/request", asyncHandler(async (req, res) => {
  const body = z.object({
    documentPath: z.string(),
    selectedText: z.string().optional(),
    instruction: z.string().min(1),
    provider: z.enum(["codexCli", "claudeCode"])
  }).parse(req.body);

  res.status(501).json({
    state: "error",
    message:
      "AI CLI execution is intentionally stubbed in this scaffold. The request shape is validated and ready for provider wiring.",
    request: body
  });
}));

app.post("/api/export/:format", asyncHandler(async (req, res) => {
  const format = z.enum(["pdf", "docx", "epub"]).parse(req.params.format);
  res.json(await service.exportBook(format));
}));

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof z.ZodError ? formatZodError(err) : err instanceof Error ? err.message : "Unknown error";
  res.status(400).json({ error: message });
});

app.listen(4317, "127.0.0.1", () => {
  console.log("Script Studio API listening on http://127.0.0.1:4317");
});

function asyncHandler(handler: express.RequestHandler): express.RequestHandler {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function formatZodError(err: z.ZodError) {
  return err.issues
    .map((issue) => {
      const path = issue.path.length ? issue.path.join(".") : "request";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}
