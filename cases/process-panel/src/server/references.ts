export interface Reference {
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
  for (let index = offset; index < lines.length; index++) {
    let content = lines[index];
    const delimiter = content.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (delimiter && (!fence || (delimiter[0] === fence[0] && delimiter.length >= fence.length))) {
      fence = fence ? "" : delimiter;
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
    const order = step !== undefined && (Number(previousItem?.[1]) === step - 1 || Number(nextItem?.[1]) === step + 1)
      ? step : undefined;
    const pathAction = /^(?:\s*\d+[.)]\s+)?(?:read|open|follow|consult|load)\b/i.test(content);

    for (const match of content.matchAll(/(?<!!)\[[^\]]+\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\s*\)/g)) {
      const path = match[1] ?? match[2];
      if (/\.md(?:#.*)?$/i.test(path)) result.push({ line, order: pathAction ? order : undefined, path });
    }
    for (const match of content.matchAll(/`((?:[^\x60\n]*[\\/])?SKILL\.md|[^\x60\n]+[\\/]AGENTS(?:\.override)?\.md)`/gi)) {
      result.push({ line, order: pathAction ? order : undefined, path: match[1] });
    }
    if (claude) {
      for (const match of content.matchAll(/(?:^|\s)@((?:~\/|\.{1,2}[\\/])?[^\s@`]+\.md)(?=[\s.,;:]|$)/g)) {
        result.push({ line, path: match[1] });
      }
    }

    const call = content.match(/\b(?:call|invoke|run|use|load)\s+(?:the\s+)?Skill tool\b[^"'`\n]*((?:["'`][\w:-]+["'`](?:(?:\s*,\s*|\s+|\s*,?\s*and\s+|\s+then\s+)(?=["'`]))?)+)/i);
    if (!call) continue;
    const calls = [...call[1].matchAll(/["'`]([\w:-]+)["'`]/g)];
    const sequential = /["'`]\s*,?\s+then\s+["'`]/i.test(call[1]) && !order;
    calls.forEach((match, position) => {
      result.push({ line, order: sequential ? position + 1 : order, name: match[1] });
    });
  }
  return result;
}
