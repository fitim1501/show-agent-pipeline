export interface Reference {
  kind: "action" | "reference" | "import";
  line: number;
  order?: number;
  name?: string;
  path?: string;
}

// Recognize direct skill-tool calls and Markdown links without treating examples
// in fenced code or HTML comments as declared instructions.
export function references(text: string, offset: number, claude: boolean): Reference[] {
  const lines = text.split(/\r?\n/);
  const result: Reference[] = [];
  let fence = "";
  let inComment = false;
  let narrativeStep: number | undefined;
  for (let index = offset; index < lines.length; index++) {
    let content = lines[index];
    const delimiter = content.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (delimiter && (!fence || (delimiter[0] === fence[0] && delimiter.length >= fence.length))) {
      fence = fence ? "" : delimiter;
      narrativeStep = undefined;
      continue;
    }
    if (fence) continue;
    content = content.replace(/<!--.*?-->/g, "");
    if (inComment) {
      const end = content.indexOf("-->");
      if (end < 0) continue;
      content = content.slice(end + 3);
      inComment = false;
    }
    const comment = content.indexOf("<!--");
    if (comment >= 0) {
      content = content.slice(0, comment);
      inComment = true;
    }

    const line = index + 1;
    const item = content.match(/^\s*(\d+)[.)]\s+/);
    const previousItem = lines[index - 1]?.match(/^\s*(\d+)[.)]\s+/);
    const nextItem = lines[index + 1]?.match(/^\s*(\d+)[.)]\s+/);
    const step = item ? Number(item[1]) : undefined;
    const numberedStep = step !== undefined && (Number(previousItem?.[1]) === step - 1 || Number(nextItem?.[1]) === step + 1)
      ? step : undefined;
    const prose = content.trimStart().replace(/^(?:\d+[.)]|[-*+])\s+/, "");
    const marker = prose.match(/^(first|then)(?:\s*,\s*|\s+)/i);
    if (marker?.[1].toLowerCase() === "first") narrativeStep = 1;
    else if (marker && narrativeStep !== undefined) narrativeStep++;
    else if (prose.trim()) narrativeStep = undefined;
    const order = numberedStep ?? (marker ? narrativeStep : undefined);
    const directive = prose.slice(marker?.[0].length ?? 0);
    const pathAction = /^(?:read|open|follow|consult|load)\b/i.test(directive);

    for (const match of content.matchAll(/(?<!!)\[[^\]]+\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\s*\)/g)) {
      const path = match[1] ?? match[2];
      result.push({ kind: pathAction ? "action" : "reference", line, order: pathAction ? order : undefined, path });
    }
    for (const match of content.matchAll(/`((?:[^\x60\n]*[\\/])?SKILL\.md|[^\x60\n]+[\\/]AGENTS(?:\.override)?\.md)`/gi)) {
      result.push({ kind: pathAction ? "action" : "reference", line, order: pathAction ? order : undefined, path: match[1] });
    }
    if (claude) {
      const importProse = content.replace(/(?<!\x60)(\x60+)(?!\x60).*?\1(?!\x60)/g, " ");
      for (const match of importProse.matchAll(/(?:^|[\s([{])@((?:\\ |[^\s@'"\x60<>()[\]{}])+)/g)) {
        result.push({ kind: "import", line, path: match[1].replace(/\\ /g, " ").replace(/[.,;:!?]+$/, "") });
      }
      const command = directive.match(/^(?:call|invoke|run|use|load)\s+['"\x60]?\/((?:[\w-]+\/)*[\w-]+:[\w-]+|[\w-]+)(?=['"\x60]|[.,;:]?(?:\s|$))/i);
      if (command) result.push({ kind: "action", line, order, name: command[1] });
    }

    const call = directive.match(/^(?:call|invoke|run|use|load)\s+(?:the\s+)?Skill tool\b[^"'\x60]*((?:["'\x60][\w:/-]+["'\x60](?:(?:\s*,\s*|\s+)(?:(?:and|then)\s+)?(?=["'\x60]))?)+)/i);
    if (!call) continue;
    const calls = [...call[1].matchAll(/(["'\x60])([\w:/-]+)\1/g)];
    const sequential = numberedStep === undefined && /\bthen\b/i.test(call[1].replace(/(["'\x60])[\w:/-]+\1/g, ""));
    let callStep = order ?? 1;
    let previousEnd = 0;
    for (const match of calls) {
      if (sequential && /\bthen\b/i.test(call[1].slice(previousEnd, match.index))) callStep++;
      previousEnd = match.index + match[0].length;
      const name = claude ? match[2].replace(/^\//, "") : match[2];
      result.push({ kind: "action", line, order: sequential ? callStep : order, name });
    }
    if (marker && sequential) narrativeStep = callStep;
  }
  return result;
}
