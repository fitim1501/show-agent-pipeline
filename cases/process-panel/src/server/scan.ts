import { randomUUID } from "node:crypto";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml } from "yaml";
import type { DeclaredLink, InstructionMap, InstructionNode, ScanIssue, ScanSelection } from "../shared/map.ts";
import { ApiError } from "./api-types.ts";
import { references } from "./references.ts";
import type { Reference } from "./references.ts";

const maxFileBytes = 128 * 1024;
const maxSources = 400;
const chapter = /^(?:#{1,6})\s+(.+)/m;
const localPath = (value: string) => !/^(?:[/\\]{2}|[a-z][a-z\d+.-]+:)/i.test(value);

interface ScanResult {
  map: InstructionMap;
  sources: Map<string, string>;
}

interface Entry {
  node: InstructionNode;
  offset: number;
  rank?: number;
  commandName?: string;
  commandPrefix?: string;
}

function inside(parent: string, file: string) {
  const path = relative(parent, file);
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
}

async function folder(path: string, message: string) {
  try {
    const canonical = await realpath(path);
    if (localPath(canonical) && (await stat(canonical)).isDirectory()) return canonical;
  } catch {
    // Report the path selection error consistently.
  }
  throw new ApiError(400, message);
}

function errCode(error: unknown) {
  return (error as NodeJS.ErrnoException).code;
}

function parseSelection(body: unknown): ScanSelection {
  const input = body as Partial<ScanSelection> | null;
  if (!input || typeof input.repository !== "string" || typeof input.workingDirectory !== "string" ||
    (input.agent !== "codex" && input.agent !== "claude-code")) {
    throw new ApiError(400, "Enter a repository and select an agent.");
  }
  return { repository: input.repository.trim(), agent: input.agent, workingDirectory: input.workingDirectory.trim() };
}

function pathKey(path: string) {
  return process.platform === "win32" ? path.toLowerCase() : path;
}

export async function scan(body: unknown): Promise<ScanResult> {
  const input = parseSelection(body);
  if (!isAbsolute(input.repository) || !localPath(input.repository) || !localPath(input.workingDirectory)) {
    throw new ApiError(400, "Enter an absolute path to a local repository.");
  }
  const repository = await folder(input.repository, "The repository directory is unavailable.");
  const workingPath = resolve(repository, input.workingDirectory);
  const workingDirectory = await folder(workingPath, "The working directory is unavailable.");
  if (!inside(repository, workingDirectory)) throw new ApiError(400, "Choose a working directory inside the repository.");

  const map: InstructionMap = {
    scanId: randomUUID(),
    selection: { repository, agent: input.agent, workingDirectory },
    nodes: [],
    links: [],
    issues: [],
  };
  const home = resolve(homedir());
  const codexHome = resolve(process.env.CODEX_HOME || join(home, ".codex"));
  const claudeHome = resolve(process.env.CLAUDE_CONFIG_DIR || join(home, ".claude"));
  const claudeManaged = process.platform === "win32"
    ? join(process.env.ProgramFiles || "C:\\Program Files", "ClaudeCode") : "/etc/claude-code";
  const permittedRoots = input.agent === "codex" ? [repository, codexHome, join(home, ".agents"), "/etc/codex/skills"]
    : [repository, claudeHome, claudeManaged];
  const sources = new Map<string, string>();
  const entries = new Map<string, Entry>();
  const referencePaths = new Map<string, string>();
  const issueKeys = new Set<string>();
  const rootDirectories = [repository];
  let child = repository;
  for (const segment of relative(repository, workingDirectory).split(sep).filter(Boolean)) {
    child = join(child, segment);
    rootDirectories.push(child);
  }

  function issue(message: string, path?: string) {
    const key = `${path ?? ""}|${message}`;
    if (issueKeys.has(key)) return;
    issueKeys.add(key);
    const entry: ScanIssue = { message, path };
    if (map.issues.length < 100) map.issues.push(entry);
    else if (map.issues.length === 100) map.issues.push({ message: "Additional scan issues are omitted." });
  }

  async function loadText(path: string, optional: boolean, direct: boolean) {
    try {
      if (!localPath(path)) {
        issue("Network locations are outside this scan.", path);
        return;
      }
      if (!direct && !permittedRoots.some((root) => inside(root, path))) {
        issue("The referenced source is outside the scanned local directories.", path);
        return;
      }
      const canonical = await realpath(path);
      if (!localPath(canonical) || canonical.split(sep).some((segment) => /^(?:\.git|node_modules)$/i.test(segment)) ||
        (!direct && !permittedRoots.some((root) => inside(root, canonical)))) {
        issue("The referenced source is outside the scanned local directories.", path);
        return;
      }
      if (sources.has(canonical)) return { path: canonical, text: sources.get(canonical)! };
      if (sources.size >= maxSources) {
        issue(`The scan reached its limit of ${maxSources} sources.`);
        return;
      }
      const entry = await stat(canonical);
      if (!entry.isFile() || entry.size > maxFileBytes) {
        issue("The source is not a regular file or exceeds 128 KiB.", path);
        return;
      }
      const handle = await open(canonical, "r");
      try {
        const data = Buffer.alloc(entry.size + 1);
        const { bytesRead } = await handle.read(data);
        if (bytesRead > entry.size) {
          issue("The source changed during the scan. Rescan to see its contents.", path);
          return;
        }
        const encoding = data[0] === 0xff && data[1] === 0xfe ? "utf-16le" :
          data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : "utf-8";
        try {
          const text = new TextDecoder(encoding, { fatal: true }).decode(data.subarray(0, bytesRead));
          if (!/[\u0000-\u0008\u000e-\u001f]/.test(text)) return { path: canonical, text };
        } catch {
          // A source preview requires valid text.
        }
        issue("The source is not supported text.", path);
      } finally {
        await handle.close();
      }
    } catch (error) {
      if (!optional || errCode(error) !== "ENOENT") issue("Source unavailable.", path);
    }
  }

  async function add(path: string, origin: string | undefined, kind: InstructionNode["kind"], options: {
    optional?: boolean; direct?: boolean; rank?: number; nonEmpty?: boolean; rule?: boolean; commandPrefix?: string;
  } = {}) {
    const loaded = await loadText(path, !!options.optional, !!options.direct);
    if (!loaded || (options.nonEmpty && !loaded.text.trim())) return;
    const id = pathKey(loaded.path);
    referencePaths.set(pathKey(path), id);
    if (entries.has(id)) return entries.get(id);
    const lines = loaded.text.split(/\r?\n/);
    let metadata: Record<string, unknown> = {};
    let offset = 0;
    if (lines[0]?.trim() === "---") {
      const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
      if (end !== -1) {
        try {
          const parsed: unknown = parseYaml(lines.slice(1, end).join("\n"));
          if (parsed && typeof parsed === "object") metadata = parsed as Record<string, unknown>;
        } catch {
          issue("The frontmatter could not be parsed.", loaded.path);
        }
        offset = end + 1;
      } else issue("The frontmatter is missing its closing delimiter.", loaded.path);
    }
    const heading = loaded.text.match(chapter);
    const directoryName = basename(dirname(path));
    const skillNameLine = lines.slice(0, offset).findIndex((line) => /^name:\s*\S/.test(line)) + 1;
    const node: InstructionNode = {
      id,
      name: kind === "skill" ? typeof metadata.name === "string" && metadata.name.trim() ? metadata.name : directoryName
        : basename(path),
      kind,
      description: typeof metadata.description === "string" ? metadata.description.trim() : heading?.[1] ?? "",
      origin: origin ?? (inside(repository, loaded.path) ? "Project reference" :
        inside(input.agent === "claude-code" ? claudeManaged : "/etc/codex/skills", loaded.path) ? "Managed reference" : "User reference"),
      source: { path: loaded.path, line: kind === "skill" ? skillNameLine || 1 : 1 },
      hasDeclaredLinks: false,
    };
    if (options.rule && metadata.paths !== undefined) {
      const patterns = Array.isArray(metadata.paths) ? metadata.paths.filter((value) => typeof value === "string").join(", ") : metadata.paths;
      node.scope = typeof patterns === "string" && patterns.trim()
        ? `Conditional rule · loads for files matching ${patterns}` : "Conditional rule · path scope could not be determined";
    }
    const entry = { node, offset, rank: options.rank, commandName: kind === "skill" ? directoryName : undefined, commandPrefix: options.commandPrefix };
    entries.set(id, entry);
    map.nodes.push(node);
    sources.set(loaded.path, loaded.text);
    return entry;
  }

  async function readDirectory(path: string, optional: boolean) {
    try {
      if (!localPath(path)) {
        issue("Network locations are outside this scan.", path);
        return [];
      }
      return (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
      if (!optional || errCode(error) !== "ENOENT") issue("Source directory unavailable.", path);
      return [];
    }
  }

  async function skills(path: string, origin: string, rank?: number) {
    const commandPrefix = input.agent === "claude-code" && origin === "Project"
      ? relative(repository, dirname(dirname(path))).split(sep).join("/") : undefined;
    for (const item of await readDirectory(path, origin === "Project")) {
      if ((!item.isDirectory() && !item.isSymbolicLink()) || item.name.startsWith(".")) continue;
      if (input.agent === "claude-code" && /^(synced|anthropic-skills(?::.*)?)$/i.test(item.name)) continue;
      await add(join(path, item.name, "SKILL.md"), origin, "skill", { direct: true, rank, commandPrefix });
    }
  }

  async function rules(path: string, origin: string, visited = new Set<string>()) {
    const items = await readDirectory(path, true);
    if (!items.length) return;
    const canonical = await realpath(path).catch(() => undefined);
    if (!canonical || visited.has(pathKey(canonical))) return;
    if (!permittedRoots.some((root) => inside(root, canonical))) {
      issue("External rule directory requires client approval and is outside this scan.", path);
      return;
    }
    visited.add(pathKey(canonical));
    for (const item of items) {
      const child = join(path, item.name);
      if (item.isDirectory()) await rules(child, origin, visited);
      else if (item.isSymbolicLink()) {
        const target = await stat(child).catch(() => undefined);
        if (!target) issue("Rule source unavailable.", child);
        else if (target.isDirectory()) await rules(child, origin, visited);
        else if (/\.md$/i.test(item.name)) await add(child, origin, "instruction", { rule: true });
      } else if (item.isFile() && /\.md$/i.test(item.name)) await add(child, origin, "instruction", { rule: true });
    }
  }

  if (input.agent === "codex") {
    const configPath = join(codexHome, "config.toml");
    const raw = await loadText(configPath, true, true);
    const standard = ["AGENTS.override.md", "AGENTS.md"];
    let fallbacks: string[] = [];
    let remainingBytes = 32 * 1024;
    if (raw) {
      try {
        const config = parseToml(raw.text);
        if (Array.isArray(config.project_doc_fallback_filenames)) {
          fallbacks = config.project_doc_fallback_filenames
            .filter((name): name is string => typeof name === "string" && name !== "." && name !== ".." && !/[\\/:]/.test(name));
        }
        if (typeof config.project_doc_max_bytes === "number" && Number.isSafeInteger(config.project_doc_max_bytes) &&
          config.project_doc_max_bytes >= 0) remainingBytes = config.project_doc_max_bytes;
        if (config.skills || config.profiles) issue("Codex skill settings and profile overrides are not applied.", configPath);
      } catch {
        issue("Codex configuration could not be parsed. Using default instruction discovery.", configPath);
      }
    }
    async function codexInstructions(path: string, origin: string, names: string[]) {
      for (const name of names) {
        const found = await add(join(path, name), origin, "instruction", { optional: true, direct: true, nonEmpty: true });
        if (!found) continue;
        if (origin === "Project") {
          const text = sources.get(found.node.source.path)!;
          const bytes = Buffer.byteLength(text);
          if (remainingBytes < bytes) {
            issue("The Codex project instruction budget only covers part or none of this file.", found.node.source.path);
          }
          remainingBytes = Math.max(0, remainingBytes - bytes);
        }
        return;
      }
    }
    await codexInstructions(codexHome, "User", standard);
    for (const directory of rootDirectories) {
      await codexInstructions(directory, "Project", [...standard, ...fallbacks]);
      await skills(join(directory, ".agents", "skills"), "Project");
    }
    await skills(join(home, ".agents", "skills"), "User");
    if (process.platform !== "win32") await skills("/etc/codex/skills", "Managed");
    issue("Codex bundled, managed Windows and plugin skill inventories are not available to this local scan.");
  } else {
    await add(join(claudeManaged, "CLAUDE.md"), "Managed", "instruction", { direct: true });
    await skills(join(claudeManaged, ".claude", "skills"), "Managed", 4);
    await add(join(claudeHome, "CLAUDE.md"), "User", "instruction", { direct: true });
    await skills(join(claudeHome, "skills"), "User", 3);
    await rules(join(claudeHome, "rules"), "User rule");

    let hasProjectClaudeInstructions = false;
    for (const directory of rootDirectories) {
      for (const name of ["CLAUDE.md", join(".claude", "CLAUDE.md"), "CLAUDE.local.md"]) {
        const entry = await add(join(directory, name), "Project", "instruction", { optional: true, direct: true });
        hasProjectClaudeInstructions ||= entry !== undefined;
      }
      await skills(join(directory, ".claude", "skills"), "Project", directory === repository ? 2 : 1);
      await rules(join(directory, ".claude", "rules"), "Project rule");
    }
    if (!hasProjectClaudeInstructions) {
      for (const directory of rootDirectories) {
        for (const name of ["AGENTS.md", join(".claude", "AGENTS.md")]) {
          await add(join(directory, name), "Project fallback", "instruction", { optional: true, direct: true });
        }
      }
    }
    issue("The scan uses Claude Code's default project instruction settings. Plugin, synced and bundled skills and client runtime sources are unavailable.");
  }

  async function resolvePath(source: Entry, ref: Reference) {
    const target = ref.path!;
    let decoded: string;
    try {
      const path = ref.kind === "import" ? target : decodeURIComponent(target.split("#")[0]);
      decoded = path.replace(/[\\/]/g, sep);
    } catch {
      issue("Invalid path in a source reference.", source.node.source.path);
      return;
    }
    if (!decoded) return;
    if (!localPath(decoded)) {
      if (ref.kind === "import") issue("Network locations are outside this scan.", target);
      return;
    }
    const candidate = decoded.startsWith("~" + sep)
      ? resolve(home, decoded.slice(2)) : resolve(dirname(source.node.source.path), decoded);
    const known = entries.get(referencePaths.get(pathKey(candidate)) ?? pathKey(candidate));
    if (known) return known;
    return await add(candidate, undefined, basename(candidate).toLowerCase() === "skill.md" ? "skill" : "instruction");
  }

  function connect(source: Entry, target: Entry, ref: Reference) {
    const id = JSON.stringify([source.node.id, target.node.id, ref.line, ref.order]);
    const existing = linksById.get(id);
    if (existing) {
      if (ref.kind === "action") existing.kind = "action";
      return;
    }
    const link: DeclaredLink = {
      id, kind: ref.kind === "action" ? "action" : "reference", sourceId: source.node.id, targetId: target.node.id,
      source: { path: source.node.source.path, line: ref.line }, order: ref.order,
    };
    source.node.hasDeclaredLinks = true;
    target.node.hasDeclaredLinks = true;
    linksById.set(id, link);
    map.links.push(link);
  }

  const names = new Map<string, Entry[]>();
  const bySource = new Map<Entry, Reference[]>();
  const linksById = new Map<string, DeclaredLink>();
  // Iteration includes newly discovered local sources and handles cycles.
  for (const entry of entries.values()) {
    const refs = references(sources.get(entry.node.source.path)!, entry.offset, input.agent === "claude-code");
    bySource.set(entry, refs);
    for (const ref of refs) {
      if (!ref.path) continue;
      const target = await resolvePath(entry, ref);
      if (target) connect(entry, target, ref);
    }
    if (entry.node.kind === "skill") {
      const sameName = names.get(entry.node.name) ?? [];
      sameName.push(entry);
      names.set(entry.node.name, sameName);
    }
  }

  function preferred(candidates: Entry[]) {
    if (candidates.length === 1) return candidates[0];
    if (input.agent !== "claude-code" ||
      candidates.some((entry) => entry.rank === undefined || entry.commandName !== candidates[0]?.commandName)) return;
    const top = Math.max(...candidates.map((entry) => entry.rank!));
    const winners = candidates.filter((entry) => entry.rank === top);
    if (winners.length === 1) return winners[0];
  }

  const commands = new Map<string, Entry[]>();
  function addCommand(name: string, entry: Entry) {
    const candidates = commands.get(name) ?? [];
    candidates.push(entry);
    commands.set(name, candidates);
  }

  if (input.agent === "claude-code") {
    for (const entry of entries.values()) {
      if (!entry.commandName || entry.rank === undefined) continue;
      addCommand(entry.commandName, entry);
      if (entry.node.name !== entry.commandName) addCommand(entry.node.name, entry);
    }
    for (const entry of entries.values()) {
      if (!entry.commandName || !entry.commandPrefix) continue;
      if (commands.get(entry.commandName)?.some((other) => other !== entry && other.commandName === entry.commandName)) {
        addCommand(`${entry.commandPrefix}:${entry.commandName}`, entry);
      }
    }
    for (const [command, candidates] of commands) {
      const target = preferred(candidates);
      if (target) (target.node.commands ??= []).push(command);
    }
  }

  for (const candidates of names.values()) {
    if (candidates.length < 2) continue;
    const winner = preferred(candidates);
    for (const candidate of candidates) {
      candidate.node.precedence = winner
        ? candidate === winner ? "Higher precedence among discovered sources" : `Lower precedence than ${winner.node.source.path}`
        : "Precedence unknown for this name";
    }
  }
  for (const [entry, refs] of bySource) {
    for (const ref of refs) {
      if (!ref.name) continue;
      const candidates = (input.agent === "claude-code" ? commands : names).get(ref.name) ?? [];
      const target = preferred(candidates);
      if (target) connect(entry, target, ref);
      else issue(candidates.length ? `Skill reference “${ref.name}” is ambiguous at line ${ref.line}.`
        : `Skill reference “${ref.name}” has no available source at line ${ref.line}.`, entry.node.source.path);
    }
  }

  map.links.sort((a, b) => a.source.path.localeCompare(b.source.path) || a.source.line - b.source.line || (a.order ?? 0) - (b.order ?? 0));
  if (map.nodes.length === 0) issue("No instruction or skill sources were found in the selected scope.", repository);
  return { map, sources };
}
