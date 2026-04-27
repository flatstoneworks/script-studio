import cors from "cors";
import express from "express";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { BookService } from "./bookService.js";

const app = express();
const service = new BookService();
const execFileAsync = promisify(execFile);
const port = Number(process.env.SCRIPT_STUDIO_API_PORT ?? process.env.PORT ?? 4317);
const clientPort = Number(process.env.SCRIPT_STUDIO_CLIENT_PORT ?? 5173);
const sessionToken = crypto.randomBytes(32).toString("base64url");
const allowedOrigins = new Set([
  `http://127.0.0.1:${clientPort}`,
  `http://localhost:${clientPort}`,
  `http://127.0.0.1:${port}`,
  `http://localhost:${port}`,
  ...parseAllowedOrigins(process.env.SCRIPT_STUDIO_ALLOWED_ORIGINS)
]);

app.disable("x-powered-by");
app.use(securityHeaders);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error("Origin is not allowed to access the Script Studio API."));
  },
  allowedHeaders: ["Content-Type", "X-Script-Studio-Token"],
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
}));
app.use(express.json({ limit: "25mb" }));

const documentType = z.enum(["summary", "chapter", "note"]);
const status = z.enum(["open", "in_discussion", "accepted", "rejected", "resolved", "superseded", "stale", "removed"]);
const agentRequestMode = z.enum(["ask", "edit"]);
const proposalOperation = z.enum([
  "replace_selection",
  "insert_after_selection",
  "delete_selection",
  "replace_document"
]);

app.get("/api/session", (_req, res) => res.json({ token: sessionToken }));
app.use("/api", requireSessionToken);

app.get("/api/state", asyncHandler(async (_req, res) => res.json(await service.getState())));

app.post("/api/repos/create", asyncHandler(async (req, res) => {
  const body = z.object({ repoPath: z.string().min(1), title: z.string().min(1).optional() }).parse(req.body);
  res.json(await service.createRepo(body.repoPath, body.title));
}));

app.post("/api/repos/open", asyncHandler(async (req, res) => {
  const body = z.object({ repoPath: z.string().min(1) }).parse(req.body);
  res.json(await service.openRepo(body.repoPath));
}));

app.get("/api/filesystem/home", asyncHandler(async (_req, res) => {
  res.json({ path: os.homedir() });
}));

app.get("/api/filesystem/list", asyncHandler(async (req, res) => {
  const directoryPath = z.string().min(1).parse(req.query.path);
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => ({
      name: entry.name,
      path: path.join(directoryPath, entry.name)
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const isScriptStudioRepo = await exists(path.join(directoryPath, ".booktool", "settings.json"));
  res.json({
    path: directoryPath,
    parentPath: path.dirname(directoryPath) === directoryPath ? null : path.dirname(directoryPath),
    directories,
    isScriptStudioRepo
  });
}));

app.post("/api/filesystem/pick-folder", asyncHandler(async (_req, res) => {
  if (process.platform !== "darwin") {
    throw new Error("Native folder selection is currently implemented for macOS only.");
  }
  const { stdout } = await execFileAsync("osascript", [
    "-e",
    'POSIX path of (choose folder with prompt "Choose a Script Studio book repo")'
  ]);
  res.json({ path: stdout.trim().replace(/\/$/, "") });
}));

app.post("/api/documents", asyncHandler(async (req, res) => {
  const body = z.object({
    path: z.string().min(1),
    title: z.string().min(1),
    type: documentType,
    partId: z.string().optional(),
    content: z.string().optional()
  }).parse(req.body);
  res.json(await service.addDocument(body));
}));

app.post("/api/parts", asyncHandler(async (req, res) => {
  const body = z.object({ title: z.string().min(1) }).parse(req.body);
  res.json(await service.addPart(body));
}));

app.patch("/api/parts/:id", asyncHandler(async (req, res) => {
  const body = z.object({
    title: z.string().min(1).optional(),
    order: z.number().optional(),
    collapsed: z.boolean().optional()
  }).parse(req.body);
  res.json(await service.updatePart({ id: String(req.params.id), ...body }));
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
      sourceStart: z.number().optional(),
      sourceEnd: z.number().optional(),
      documentVersionId: z.string().optional(),
      documentContentHash: z.string().optional(),
      contextBefore: z.string().optional(),
      contextAfter: z.string().optional(),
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

app.get("/api/agent-jobs", asyncHandler(async (_req, res) => {
  res.json({ jobs: (await service.getState()).agentJobs });
}));

app.post("/api/ai/providers/:provider/enable", asyncHandler(async (req, res) => {
  res.json(await service.enableAiProvider(String(req.params.provider)));
}));

app.post("/api/ai/request", asyncHandler(async (req, res) => {
  const body = z.object({
    threadId: z.string().min(1),
    documentPath: z.string(),
    selectedText: z.string().optional(),
    instruction: z.string().min(1),
    provider: z.string().min(1),
    mode: agentRequestMode.optional()
  }).parse(req.body);

  res.json(await service.enqueueAgentRequest(body));
}));

app.post("/api/changes/save", asyncHandler(async (req, res) => {
  const body = z.object({ message: z.string().optional() }).parse(req.body ?? {});
  res.json(await service.savePendingChanges(body));
}));

app.post("/api/changes/revert", asyncHandler(async (_req, res) => {
  res.json(await service.revertPendingChanges());
}));

app.post("/api/export/:format", asyncHandler(async (req, res) => {
  const format = z.enum(["pdf", "docx", "epub"]).parse(req.params.format);
  res.json(await service.exportBook(format));
}));

app.use(express.static(path.resolve(process.cwd(), "dist")));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.resolve(process.cwd(), "dist", "index.html"), (err) => {
    if (err) next(err);
  });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof z.ZodError ? formatZodError(err) : err instanceof Error ? err.message : "Unknown error";
  res.status(400).json({ error: message });
});

app.listen(port, "127.0.0.1", () => {
  console.log(`Script Studio API listening on http://127.0.0.1:${port}`);
});

function securityHeaders(_req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  next();
}

function requireSessionToken(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (req.get("X-Script-Studio-Token") === sessionToken) {
    next();
    return;
  }
  res.status(403).json({ error: "Missing or invalid Script Studio API session token." });
}

function asyncHandler(handler: express.RequestHandler): express.RequestHandler {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function parseAllowedOrigins(value: string | undefined) {
  return (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function formatZodError(err: z.ZodError) {
  return err.issues
    .map((issue) => {
      const path = issue.path.length ? issue.path.join(".") : "request";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

async function exists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
