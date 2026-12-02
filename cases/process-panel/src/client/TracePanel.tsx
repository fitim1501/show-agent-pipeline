import { useEffect, useRef, useState } from "react";
import type { InstructionMap } from "../shared/map.ts";
import type { ExecutionTrace, SessionCatalog, TraceEvidence } from "../shared/trace.ts";
import { post } from "./api.ts";
import EvidenceOverlay from "./EvidenceOverlay.tsx";

interface TracePanelProps {
  map: InstructionMap;
  selectNode: (id: string) => void;
  highlightNodes: (ids: string[]) => void;
  selectedNodeId: string | null;
}

const batchSize = 100;

interface OpenTraceEvidence {
  title: string;
  records?: TraceEvidence[];
  error?: string;
}

export default function TracePanel({ map, selectNode, highlightNodes, selectedNodeId }: TracePanelProps) {
  const [catalog, setCatalog] = useState<SessionCatalog>();
  const [trace, setTrace] = useState<ExecutionTrace>();
  const [evidence, setEvidence] = useState<OpenTraceEvidence>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(batchSize);
  const active = useRef(true);
  const evidenceRequest = useRef(0);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function request<T>(route: string, body: object, accept: (result: T) => void) {
    setError("");
    setBusy(true);
    try {
      const result = await post<T>(route, { scanId: map.scanId, ...body });
      if (active.current) accept(result);
    } catch (cause) {
      if (active.current) setError(cause instanceof Error ? cause.message : "Saved history could not be read.");
    } finally {
      if (active.current) setBusy(false);
    }
  }

  function openSession(sessionId: string) {
    return request<ExecutionTrace>("trace-open", { sessionId }, (result) => {
      setTrace(result);
      closeEvidence();
      setLimit(batchSize);
      highlightNodes([...new Set(result.events.flatMap((event) => event.nodeIds ?? []))]);
    });
  }

  function closeEvidence() {
    evidenceRequest.current++;
    setEvidence(undefined);
  }

  async function openEvidence(line: number, resultLine?: number) {
    if (!trace) return;
    const sessionId = trace.session.id;
    const requestId = ++evidenceRequest.current;
    const lines = resultLine === undefined ? [line] : [line, resultLine];
    const title = resultLine === undefined ? "Session evidence" : "Observed transition evidence";
    setEvidence({ title });
    try {
      const records = await Promise.all(lines.map((line) =>
        post<TraceEvidence>("trace-evidence", { scanId: map.scanId, sessionId, line })));
      if (active.current && requestId === evidenceRequest.current) setEvidence({ title, records });
    } catch (cause) {
      if (active.current && requestId === evidenceRequest.current) {
        setEvidence({ title, error: cause instanceof Error ? cause.message : "Session evidence could not be read." });
      }
    }
  }

  const observedIds = new Set(trace?.events.flatMap((event) => event.nodeIds ?? []));
  const selectedEvents = selectedNodeId ? trace?.events.filter((event) => event.nodeIds?.includes(selectedNodeId)) ?? [] : [];
  const nameOf = (id: string) => map.nodes.find((node) => node.id === id)?.name ?? id;
  const declaredActions = map.links.filter((link) => link.kind === "action");
  const relatedSources = new Set(declaredActions.filter((link) => observedIds.has(link.targetId)).map((link) => link.sourceId));
  const comparedLinks = trace ? declaredActions.filter((link) =>
    link.sourceId === selectedNodeId || observedIds.has(link.sourceId) || relatedSources.has(link.sourceId)) : [];

  return (
    <section className="trace-panel" aria-label="Execution Trace">
      <div className="trace-heading">
        <div><h2>Execution Trace</h2><p>Inspect the records in a session saved on this computer.</p></div>
        <button className="secondary" disabled={busy} onClick={() => void request<SessionCatalog>("trace-list", {}, setCatalog)}>
          {catalog ? "Refresh saved sessions" : "Load saved sessions"}
        </button>
      </div>
      {error && <p role="alert" className="scan-error">{error}</p>}
      {busy && <p role="status" className="muted">Reading saved history…</p>}
      {catalog && <>
        <ul className="trace-issues" aria-label="Session discovery coverage">{catalog.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
        {catalog.sessions.length ? <div className="trace-sessions" aria-label="Saved sessions">
          {catalog.sessions.map((session) => <button key={session.id} className="secondary" disabled={busy}
            aria-pressed={session.id === trace?.session.id} onClick={() => void openSession(session.id)}>
            {session.date && <time dateTime={session.date}>{session.date}</time>}
            <code>{session.thread}</code>
          </button>)}
        </div> : <p>No saved sessions found for this repository and agent.</p>}
      </>}
      {trace && <>
        <p className="trace-comparison">Compared with the current Instruction Map.</p>
        <p className="muted">Session working directory <code>{trace.session.workingDirectory}</code></p>
        {trace.issues.length > 0 && <ul className="trace-issues" aria-label="Trace coverage">
          {trace.issues.map((issue) => <li key={issue}>{issue}</li>)}
        </ul>}
        {selectedEvents.length > 0 && <section id="selected-node-trace" aria-label="Selected node trace evidence" className="trace-selection">
          <h3>{nameOf(selectedNodeId!)}</h3>
          {selectedEvents.map((event, index) => <button className="secondary" key={`${event.line}-${index}`} disabled={busy}
            onClick={() => void openEvidence(event.line)}>{event.label} · Line {event.line}</button>)}
        </section>}
        {comparedLinks.length > 0 && <section aria-label="Declared step evidence" className="trace-steps">
          <h3>Declared step evidence</h3>
          <ul>
            {comparedLinks.map((link) => <li key={link.id}>
              <span>{nameOf(link.sourceId)} → </span><span>{nameOf(link.targetId)} · {observedIds.has(link.targetId) ? "Target has Observed Events" : "Insufficient data"}</span>
            </li>)}
          </ul>
        </section>}
        <h3 className="trace-events-title">Observed Events</h3>
        {trace.events.length ? <ol className="trace-events" aria-label="Observed Events">
          {trace.events.slice(0, limit).map((event, index) => <li key={`${event.line}-${index}`}>
            <div className="trace-event-title"><strong>{event.label}</strong>
              {event.timestamp && <time dateTime={event.timestamp}>{event.timestamp}</time>}
              {event.outcome && <span className="trace-outcome">{event.outcome === "unknown" ? "Outcome unknown" : event.outcome === "succeeded" ? "Succeeded" : "Failed"}</span>}
            </div>
            {event.detail && <div className="trace-event-detail">{event.detail}</div>}
            <div className="trace-event-actions">
              <button className="secondary" disabled={busy} onClick={() => void openEvidence(event.line)}>Open evidence at line {event.line}</button>
              {[...new Set(event.resultLines)].map((line) => <div className="trace-event-actions-pair" key={line}>
                <button className="secondary" disabled={busy} onClick={() => void openEvidence(line)}>Result at line {line}</button>
                <button className="secondary" disabled={busy} onClick={() => void openEvidence(event.line, line)}
                  aria-label={`Inspect observed transition from line ${event.line} to line ${line}`}>Observed transition to line {line}</button>
              </div>)}
              {event.requestLine && <button className="secondary" disabled={busy} onClick={() => void openEvidence(event.requestLine!)}>
                Request at line {event.requestLine}
              </button>}
              {event.nodeIds?.map((id) => <button key={id} className="secondary" onClick={() => selectNode(id)}>Show {nameOf(id)} on map</button>)}
            </div>
          </li>)}
        </ol> : <p>No supported Observed Events in this session.</p>}
        {limit < trace.events.length && <button className="secondary" onClick={() => setLimit(limit + batchSize)}>Show more events</button>}
      </>}
      {evidence && <EvidenceOverlay title={evidence.title} path={evidence.records?.[0]?.path}
        closeLabel="Close evidence" onClose={closeEvidence}>
        {evidence.error && <p role="alert">{evidence.error}</p>}
        {!evidence.records && !evidence.error && <p role="status">Opening evidence…</p>}
        {evidence.records?.map((record, index, records) => (
          <section key={record.line} aria-label={records.length === 1 ? undefined : index === 0 ? "Tool request" : "Tool result"}>
            {records.length > 1 && <h3>{index === 0 ? "Tool request" : "Tool result"}</h3>}
            <div className="code-line is-current"><span aria-hidden="true">{record.line}</span>
              <code>{record.record}</code><strong>Line {record.line}</strong>
            </div>
            {record.truncated && <p>This record is too long to preview in full.</p>}
          </section>
        ))}
      </EvidenceOverlay>}
    </section>
  );
}
