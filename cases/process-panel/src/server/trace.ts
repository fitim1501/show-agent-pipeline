import { createHash } from "node:crypto";
import { open, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Agent, InstructionMap } from "../shared/map.ts";
import type { ExecutionTrace, SavedSession, ObservedEvent } from "../shared/trace.ts";
import { ApiError } from "./api-types.ts";
import type { RegisterRoute } from "./api-types.ts";

type RecordData = Record<string, unknown>;
type Row = { line: number; data: RecordData };
type SessionFile = { path: string; session: SavedSession };
type History = { files: SessionFile[]; issues: string[] };
type SavedTrace = { trace: ExecutionTrace; path: string; raw: string[] };

const indexBytes = 256 * 1024;
const traceBytes = 16 * 1024 * 1024;
const evidenceChars = 64 * 1024;
const fileLimit = 1000;

function object(value: unknown): RecordData {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordData : {};
}

function string(value: unknown) {
  return typeof value === "string" && value.length ? value : undefined;
}

function pathKey(value: string) {
  const path = resolve(value);
  return process.platform === "win32" ? path.toLowerCase() : path;
}

function inRepository(repository: string, cwd: string) {
  if (!isAbsolute(cwd) || /^[\\/]{2}/.test(cwd)) return false;
  const path = relative(pathKey(repository), pathKey(cwd));
  return !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}

async function readLines(path: string, limit: number) {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    const buffer = Buffer.alloc(Math.min(stat.size, limit + 1));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const clipped = bytesRead > limit;
    const raw = buffer.subarray(0, Math.min(bytesRead, limit)).toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
    if (clipped) raw.pop();
    return { raw, clipped };
  } finally {
    await file.close();
  }
}

function records(raw: string[]) {
  const rows: Row[] = [];
  const invalid: number[] = [];
  for (const [index, text] of raw.entries()) {
    if (!text.trim()) continue;
    try {
      const data: unknown = JSON.parse(text);
      if (typeof object(data).type !== "string") throw new Error();
      rows.push({ line: index + 1, data: object(data) });
    } catch {
      invalid.push(index + 1);
    }
  }
  return { rows, invalid };
}

function historyRoots(agent: Agent) {
  if (agent === "codex") {
    const home = process.env.CODEX_HOME || join(homedir(), ".codex");
    return [{ path: join(home, "sessions"), depth: 3 }, { path: join(home, "archived_sessions"), depth: 0 }];
  }
  const home = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  return [{ path: join(home, "projects"), depth: 1 }];
}

function sessionHeader(agent: Agent, rows: Row[]) {
  if (agent === "codex") {
    const meta = rows.find(({ data }) => data.type === "session_meta")?.data;
    const payload = object(meta?.payload);
    return { thread: string(payload.id), cwd: string(payload.cwd), date: string(payload.timestamp) ?? string(meta?.timestamp) };
  }
  const firstUser = rows.find(({ data }) => data.type === "user" && data.isMeta !== true && string(data.cwd) &&
    string(data.sessionId) && !claudeBlocks(data).some((block) => block.type === "tool_result"))?.data;
  return { thread: string(firstUser?.sessionId), cwd: string(firstUser?.cwd), date: string(firstUser?.timestamp) };
}

async function catalog(map: InstructionMap): Promise<History> {
  const { agent, repository } = map.selection;
  const files: SessionFile[] = [];
  let unavailable = 0;
  let unrecognized = 0;
  let checked = 0;
  let rootsAvailable = 0;
  let limited = false;
  const seen = new Set<string>();
  const roots = historyRoots(agent);

  async function find(path: string, depth: number, root: boolean) {
    let entries;
    try {
      if (root) {
        if (/^[\\/]{2}/.test(path) || /^[\\/]{2}/.test(await realpath(path))) {
          unavailable++;
          return;
        }
      }
      entries = await readdir(path, { withFileTypes: true });
    } catch (error) {
      if (!root || (error as NodeJS.ErrnoException).code !== "ENOENT") unavailable++;
      return;
    }
    if (root) rootsAvailable++;
    for (const entry of entries.sort((a, b) => b.name.localeCompare(a.name))) {
      if (checked >= fileLimit) {
        limited = true;
        return;
      }
      const candidate = join(path, entry.name);
      if (entry.isDirectory() && depth > 0) {
        await find(candidate, depth - 1, false);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        checked++;
        try {
          const { raw } = await readLines(candidate, indexBytes);
          const { thread, cwd, date } = sessionHeader(agent, records(raw).rows);
          if (!thread || !cwd) unrecognized++;
          else if (inRepository(repository, cwd) && !seen.has(thread)) {
            seen.add(thread);
            const id = createHash("sha256").update(candidate).update("\0").update(thread).digest("hex");
            files.push({ path: candidate, session: { id, thread, workingDirectory: cwd, date } });
          }
        } catch {
          unavailable++;
        }
      }
    }
  }
  for (const root of roots) await find(root.path, root.depth, true);

  const issues: string[] = [];
  if (!rootsAvailable) issues.push("No local saved history directory is available for this agent.");
  if (unavailable) issues.push(`${unavailable} history locations or files could not be read.`);
  if (unrecognized) issues.push(`${unrecognized} history files had missing or unsupported session metadata.`);
  if (limited) issues.push(`Session discovery checked the first ${fileLimit} history files.`);
  files.sort((a, b) => (b.session.date ?? "").localeCompare(a.session.date ?? ""));
  return { files, issues };
}

interface TraceAction {
  event: ObservedEvent;
  kind?: "file" | "skill";
  path?: string;
  skill?: string;
  sourceUuid?: string;
}

interface ToolItem {
  id?: string;
  action?: TraceAction;
  result?: ObservedEvent;
  sourceUuid?: string;
}

function readPath(command: string) {
  const match = /^(?:Get-Content|gc|cat|type)\s+(?:(?:-LiteralPath|-Path|--)\s+)?(?:'([^']+)'|"([^"$`]+)"|([^\s'"$`;|&()<>]+))\s*$/i.exec(command.trim());
  const path = match && (match[1] || match[2] || match[3]);
  return path && !/[?*\[\]{}~%]/.test(path) ? path : undefined;
}

function joinReadPath(path: string | undefined, cwd: string | undefined) {
  if (!path || /^[\\/]{2}/.test(path)) return undefined;
  return isAbsolute(path) ? path : cwd && isAbsolute(cwd) ? resolve(cwd, path) : undefined;
}

function decodeArguments(value: unknown) {
  try { return object(JSON.parse(string(value) ?? "")); } catch { return {}; }
}

function codexTool(payload: RecordData, base: Pick<ObservedEvent, "timestamp" | "line">, cwd: string): ToolItem {
  const id = string(payload.call_id);
  if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
    const output = string(payload.output)?.split(/^(?:Original token count:|Final output:|Output:)/m, 1)[0];
    const status = /^(?:Wall time:[^\r\n]*\r?\n)Process exited with code (\d+)(?:\r?\n|$)/m.exec(output ?? "")?.[1];
    const outcome = payload.success === false || (status && status !== "0") ? "failed" :
      payload.success === true || status === "0" ? "succeeded" : "unknown";
    return { id, result: { ...base, label: "Tool result", outcome } };
  }
  const name = string(payload.name);
  const args = decodeArguments(payload.arguments);
  const command = string(args.cmd);
  const path = /^(?:functions\.)?exec_command$/.test(name ?? "") && command
    ? joinReadPath(readPath(command), string(args.workdir) ?? cwd) : undefined;
  return { id, action: { event: { ...base, label: path ? "File read request" : "Tool request", detail: path ?? name, outcome: "unknown" },
    kind: path ? "file" : undefined, path } };
}

function claudeBlocks(data: RecordData) {
  const content = object(data.message).content;
  return Array.isArray(content) ? content.map(object) : [];
}

function claudeTools(data: RecordData, base: Pick<ObservedEvent, "timestamp" | "line">): ToolItem[] {
  const tools: ToolItem[] = [];
  for (const block of claudeBlocks(data)) {
    if (data.type === "assistant" && block.type === "tool_use") {
      const name = string(block.name);
      const input = object(block.input);
      const path = name === "Read" ? joinReadPath(string(input.file_path), undefined) : undefined;
      const skill = name === "Skill" ? string(input.skill) : undefined;
      const label = path ? "File read request" : skill ? "Skill request" : "Tool request";
      tools.push({ id: string(block.id), action: {
        event: { ...base, label, detail: path ?? skill ?? name, outcome: "unknown" },
        kind: path ? "file" : skill ? "skill" : undefined, path, skill, sourceUuid: string(data.uuid),
      } });
    } else if (data.type === "user" && block.type === "tool_result") {
      const outcome = block.is_error === true ? "failed" : "succeeded";
      tools.push({ id: string(block.tool_use_id), result: { ...base, label: "Tool result", outcome },
        sourceUuid: string(data.sourceToolAssistantUUID) });
    }
  }
  return tools;
}

function traceEvents(map: InstructionMap, session: SavedSession, rows: Row[]) {
  const events: ObservedEvent[] = [];
  const issues = new Set<string>();
  const requests = new Map<string, TraceAction | null>();
  let cwd = session.workingDirectory;

  function addTool({ id, action, result, sourceUuid }: ToolItem) {
    if (action) {
      events.push(action.event);
      if (id) requests.set(id, requests.has(id) ? null : action);
    }
    if (!result) return;
    events.push(result);
    const request = id ? requests.get(id) : undefined;
    if (!request || (sourceUuid && request.sourceUuid !== sourceUuid)) {
      issues.add("Some tool results have no unambiguous recorded request.");
      return;
    }
    result.requestLine = request.event.line;
    (request.event.resultLines ??= []).push(result.line);
    if (result.outcome === "succeeded") {
      const matches = map.nodes.filter((node) => request.path ? pathKey(node.source.path) === pathKey(request.path) :
        request.skill && node.commands?.includes(request.skill.replace(/^\//, "")));
      request.event.outcome = "succeeded";
      if (request.kind === "file") request.event.label = "File read";
      if (request.kind === "skill") request.event.label = "Skill activation";
      if (matches.length === 1) request.event.nodeIds = [matches[0].id];
    } else if (result.outcome === "failed" && request.event.outcome !== "succeeded") {
      request.event.outcome = "failed";
    }
  }

  for (const { line, data } of rows) {
    const base = { line, timestamp: string(data.timestamp) };
    if (map.selection.agent === "claude-code") {
      if (data.type === "user" || data.type === "assistant") {
        const tools = claudeTools(data, base);
        if (tools.length) tools.forEach(addTool);
        else if (data.isMeta !== true) events.push({ ...base, label: data.type === "user" ? "User message" : "Assistant message" });
      } else if (data.type === "system" && data.subtype === "compact_boundary") {
        events.push({ ...base, label: "History compacted" });
        issues.add("This session contains compacted history.");
      } else if (["system", "attachment", "file-history-snapshot", "last-prompt", "summary", "queue-operation", "progress"].includes(String(data.type))) {
        events.push({ ...base, label: "Client record", detail: string(data.type) });
      } else {
        events.push({ ...base, label: "Unsupported record", detail: string(data.type) });
        issues.add("Some history records have unsupported types.");
      }
      continue;
    }
    const payload = object(data.payload);
    if (data.type === "session_meta") {
      if (string(payload.parent_thread_id) || string(payload.id) !== session.thread) {
        issues.add("This session includes evidence of inherited history.");
      }
      continue;
    }
    if (data.type === "turn_context") {
      cwd = string(payload.cwd) ?? cwd;
      continue;
    }
    if (data.type === "response_item") {
      if (["function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output"].includes(String(payload.type))) {
        addTool(codexTool(payload, base, cwd));
      } else if (payload.type === "message") {
        const role = string(payload.role);
        if (role === "user" || role === "assistant") events.push({ ...base, label: role === "user" ? "User message" : "Assistant message" });
      } else if (payload.type !== "reasoning") {
        events.push({ ...base, label: "Unsupported response record", detail: string(payload.type) });
        issues.add("Some response records have unsupported types.");
      }
    } else if (data.type === "event_msg") {
      const kind = String(payload.type);
      const label = ({ task_started: "Turn started", task_complete: "Turn completed", turn_aborted: "Turn aborted" } as Record<string, string>)[kind];
      if (label) events.push({ ...base, label, detail: string(payload.turn_id) });
      else if (kind !== "token_count" && kind !== "user_message" && kind !== "agent_message") {
        events.push({ ...base, label: "Client event", detail: kind });
      }
    } else if (data.type === "compacted") {
      events.push({ ...base, label: "History compacted" });
      issues.add("This session contains compacted history.");
    } else {
      events.push({ ...base, label: "Unsupported record", detail: string(data.type) });
      issues.add("Some history records have unsupported types.");
    }
  }
  if ([...requests.values()].some((request) => !request || !request.event.resultLines?.length)) {
    issues.add("Some tool requests have missing or ambiguous results.");
  }
  return { events, issues: [...issues] };
}

export function registerTrace(register: RegisterRoute) {
  const histories = new Map<string, History>();
  const opened = new Map<string, SavedTrace>();
  function remember<T>(cache: Map<string, T>, id: string, value: T) {
    cache.delete(id);
    cache.set(id, value);
    if (cache.size > 4) cache.delete(cache.keys().next().value!);
  }

  register("trace-list", async ({ map }) => {
    if (!map) throw new ApiError(404, "Scan the repository again to load saved sessions.");
    const history = await catalog(map);
    remember(histories, map.scanId, history);
    return { sessions: history.files.map(({ session }) => session), issues: history.issues };
  });

  register("trace-open", async ({ body, map }) => {
    const { sessionId } = object(body);
    const selected = map && histories.get(map.scanId)?.files.find(({ session }) => session.id === sessionId);
    if (!map || !selected) throw new ApiError(404, "Load saved sessions again to select this session.");
    let input;
    try {
      input = await readLines(selected.path, traceBytes);
    } catch {
      throw new ApiError(404, "The saved session is unavailable. Load saved sessions again.");
    }
    const { rows, invalid } = records(input.raw);
    const { thread, cwd } = sessionHeader(map.selection.agent, rows);
    if (thread !== selected.session.thread || !cwd || !inRepository(map.selection.repository, cwd)) {
      throw new ApiError(409, "The saved session changed. Load saved sessions again.");
    }
    const trace = { session: selected.session, ...traceEvents(map, selected.session, rows) };
    if (invalid.length) trace.issues.push(`${invalid.length} malformed records, starting at line ${invalid[0]}.`);
    if (input.clipped) trace.issues.push("Only the first 16 MiB of this session could be read.");
    remember(opened, map.scanId, { trace, path: selected.path, raw: input.raw });
    return trace;
  });

  register("trace-evidence", ({ body, map }) => {
    const { sessionId, line } = object(body);
    const selected = map && opened.get(map.scanId);
    if (selected?.trace.session.id !== sessionId || !selected || typeof line !== "number" ||
        !selected.trace.events.some((event) => event.line === line)) {
      throw new ApiError(404, "Open the saved session again to access this evidence.");
    }
    const record = selected.raw[line - 1];
    return { path: selected.path, line, record: record.slice(0, evidenceChars), truncated: record.length > evidenceChars };
  });
}
