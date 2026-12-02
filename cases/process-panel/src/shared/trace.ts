import type { SourceLocation } from "./map.ts";

export interface SavedSession {
  id: string;
  thread: string;
  date?: string;
  workingDirectory: string;
}

export interface SessionCatalog {
  sessions: SavedSession[];
  issues: string[];
}

export interface ObservedEvent {
  line: number;
  label: string;
  detail?: string;
  timestamp?: string;
  nodeIds?: string[];
  resultLines?: number[];
  requestLine?: number;
  outcome?: "succeeded" | "failed" | "unknown";
}

export interface ExecutionTrace {
  session: SavedSession;
  events: ObservedEvent[];
  issues: string[];
}

export interface TraceEvidence extends SourceLocation {
  record: string;
  truncated: boolean;
}
