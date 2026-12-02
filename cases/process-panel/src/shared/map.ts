export type Agent = "codex" | "claude-code";

export interface ScanSelection {
  repository: string;
  agent: Agent;
  workingDirectory: string;
}

export interface SourceLocation {
  path: string;
  line: number;
}

export interface InstructionNode {
  id: string;
  name: string;
  kind: "instruction" | "skill";
  description: string;
  origin: string;
  source: SourceLocation;
  hasDeclaredLinks: boolean;
  precedence?: string;
  commands?: string[];
  scope?: string;
}

export interface DeclaredLink {
  id: string;
  kind: "action" | "reference";
  sourceId: string;
  targetId: string;
  source: SourceLocation;
  order?: number;
}

export interface ScanIssue {
  path?: string;
  message: string;
}

export interface InstructionMap {
  scanId: string;
  selection: ScanSelection;
  nodes: InstructionNode[];
  links: DeclaredLink[];
  issues: ScanIssue[];
}
