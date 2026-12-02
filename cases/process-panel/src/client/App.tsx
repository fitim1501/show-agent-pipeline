import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Agent, DeclaredLink, InstructionMap, ScanSelection, SourceLocation } from "../shared/map.ts";
import { post } from "./api.ts";
import Graph from "./Graph.tsx";
import SuggestionPanel from "./SuggestionPanel.tsx";
import TracePanel from "./TracePanel.tsx";

type Filter = "all" | "instruction" | "skill" | "unlinked";
type OpenSource = SourceLocation & { text?: string; error?: string };

export default function App() {
  const [selection, setSelection] = useState<ScanSelection>({ agent: "codex", repository: "", workingDirectory: "" });
  const [map, setMap] = useState<InstructionMap>();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, selectNode] = useState<string | null>(null);
  const [highlighted, highlightNodes] = useState<string[]>([]);
  const [source, setSource] = useState<OpenSource | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showIssues, setShowIssues] = useState(false);
  const focusedLine = useRef<HTMLDivElement>(null);
  const sourceRequest = useRef(0);
  const mapLayout = useRef<HTMLDivElement>(null);

  const nodeById = useMemo(() => new Map(map?.nodes.map((node) => [node.id, node])), [map]);
  const node = selected ? nodeById.get(selected) : undefined;
  const visibleNodes = useMemo(() => {
    const query = search.trim().toLowerCase();
    return map?.nodes.filter((candidate) => {
      const matches = filter === "all" || filter === candidate.kind ||
        (filter === "unlinked" && candidate.kind === "skill" && !candidate.hasDeclaredLinks);
      return matches && (!query || [candidate.name, candidate.description, candidate.origin, candidate.source.path]
        .some((value) => value.toLowerCase().includes(query)));
    }) ?? [];
  }, [map, search, filter]);
  const visibleLinks = useMemo(() => {
    const visibleIds = new Set(visibleNodes.map(({ id }) => id));
    return map?.links.filter((link) => visibleIds.has(link.sourceId) && visibleIds.has(link.targetId)) ?? [];
  }, [map, visibleNodes]);

  useEffect(() => {
    if (source?.text !== undefined) {
      focusedLine.current?.scrollIntoView({ block: "center" });
      focusedLine.current?.focus({ preventScroll: true });
    }
  }, [source]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const next = await post<InstructionMap>("scan", selection);
      setMap(next);
      closeSource();
      highlightNodes([]);
      selectNode((id) => next.nodes.some((candidate) => candidate.id === id) ? id : null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Scan failed.");
    } finally {
      setBusy(false);
    }
  }

  function closeSource() {
    sourceRequest.current++;
    setSource(null);
  }

  async function openSource(location: SourceLocation) {
    if (!map) return;
    const request = ++sourceRequest.current;
    setSource(location);
    try {
      const { text } = await post<{ text: string }>("source", { scanId: map.scanId, path: location.path });
      if (request === sourceRequest.current) setSource({ ...location, text });
    } catch (cause) {
      if (request === sourceRequest.current) setSource({
        ...location, error: cause instanceof Error ? cause.message : "This source could not be opened.",
      });
    }
  }

  function openLink(link: DeclaredLink) {
    selectNode(link.sourceId);
    void openSource(link.source);
  }

  function showNodeOnMap(id: string) {
    setSearch("");
    setFilter("all");
    selectNode(id);
    mapLayout.current?.scrollIntoView({ block: "nearest" });
  }

  return (
    <>
      <header className="topbar"><h1>Process Panel</h1></header>
      <main className="workspace">
        <section className="setup" aria-label="Scan settings">
          <form onSubmit={submit}>
            <label className="repository-field">
              Repository path
              <input value={selection.repository} onChange={(event) => setSelection({ ...selection, repository: event.target.value })}
                placeholder="C:\\Projects\\your-repository" required spellCheck={false} />
            </label>
            <label className="agent-field">
              Agent
              <select value={selection.agent} onChange={(event) => setSelection({ ...selection, agent: event.target.value as Agent })}>
                <option value="codex">Codex</option><option value="claude-code">Claude Code</option>
              </select>
            </label>
            <label className="directory-field">
              Working directory
              <input value={selection.workingDirectory}
                onChange={(event) => setSelection({ ...selection, workingDirectory: event.target.value })}
                placeholder="Repository root" spellCheck={false} />
            </label>
            <button className="primary scan-button" disabled={busy}>{busy ? "Scanning…" : map ? "Rescan repository" : "Scan repository"}</button>
          </form>
          {error && <p role="alert" className="scan-error">{error}</p>}
        </section>
        {map ? (<>
          <section className="map-workspace" aria-label="Instruction Map">
            <header className="map-heading">
              <div>
                <h2>Instruction Map</h2>
                <p title={map.selection.workingDirectory}>{map.selection.agent === "codex" ? "Codex" : "Claude Code"} · {map.selection.workingDirectory}</p>
              </div>
              <span className="map-counts">{map.nodes.length} sources · {map.links.length} Declared Links</span>
              {map.issues.length > 0 && (
                <button className="coverage" onClick={() => setShowIssues(!showIssues)} aria-expanded={showIssues}>
                  Scan coverage · {map.issues.length}
                </button>
              )}
            </header>
            {showIssues && map.issues.length > 0 && (
              <ul className="scan-issues" aria-label="Scan issues">
                {map.issues.map(({ message, path }, index) => <li key={index}>{message}{path && <code>{path}</code>}</li>)}
              </ul>
            )}
            <SuggestionPanel key={map.scanId} map={map} nodeById={nodeById} showSkill={showNodeOnMap} />
            <div className="map-layout" ref={mapLayout}>
              <aside className="map-sidebar" aria-label="Map search and filters">
                <div className="search-tools">
                  <label>Search map<input type="search" value={search} placeholder="Name, origin, or path" onChange={(event) => setSearch(event.target.value)} /></label>
                  <label>Show<select value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
                    <option value="all">All sources</option><option value="instruction">Instructions</option>
                    <option value="skill">Skills</option><option value="unlinked">Skills with no discovered links</option>
                  </select></label>
                </div>
                <div className="source-list">
                  {visibleNodes.length === 0 && <p className="muted">No matching sources.</p>}
                  {visibleNodes.map((item) => (
                    <button className="source-result" key={item.id} onClick={() => selectNode(item.id)} aria-pressed={selected === item.id}
                      aria-label={item.name} title={item.source.path}>
                      <span className={`source-dot source-dot--${item.kind}`} aria-hidden="true" />
                      <span><strong>{item.name}</strong><small>{item.origin} · {item.kind}</small></span>
                    </button>
                  ))}
                </div>
              </aside>
              <div className="graph" aria-label="Map canvas">
                {visibleNodes.length ? <Graph key={`${map.scanId}/${search}/${filter}`} nodes={visibleNodes} links={visibleLinks} selected={selected}
                  highlighted={highlighted} selectNode={selectNode} openLink={openLink} /> : <p>No sources to display.</p>}
              </div>
              {node && (
                <aside className="inspector" aria-label="Selected source">
                  <div className="inspector-head"><span className="node-origin">{node.kind} · {node.origin}</span>
                    <button className="icon-button" type="button" aria-label="Close inspector" onClick={() => selectNode(null)}>×</button>
                  </div>
                  <h3>{node.name}</h3>
                  {node.description && <p>{node.description}</p>}
                  {node.precedence && <p>{node.precedence}</p>}
                    {node.scope && <p>{node.scope}</p>}
                  <code className="source-path">{node.source.path}</code>
                  <button className="secondary" onClick={() => void openSource(node.source)}>Open source</button>
                  {highlighted.includes(node.id) && <p><a href="#selected-node-trace">View matching trace evidence</a></p>}
                  <h4>Declared Links</h4>
                  {node.kind === "skill" && !node.hasDeclaredLinks && <p>No discovered explicit links.</p>}
                  {node.kind === "instruction" && !node.hasDeclaredLinks && <p>No Declared Links found.</p>}
                  <ul className="link-list">
                    {map.links.filter((link) => link.sourceId === node.id || link.targetId === node.id).map((link) => {
                      const outgoing = link.sourceId === node.id;
                      const other = nodeById.get(outgoing ? link.targetId : link.sourceId);
                      return <li key={link.id}>
                        <button onClick={() => void openSource(link.source)}
                          aria-label={`Open Declared Link ${outgoing ? "to" : "from"} ${other?.name}`}>
                          <strong>{outgoing ? "To" : "From"} {other?.name}</strong>
                          <small>{link.order !== undefined ? `Step ${link.order} · ` : ""}Line {link.source.line}</small>
                        </button>
                      </li>;
                    })}
                  </ul>
                </aside>
              )}
            </div>
          </section>
          <TracePanel key={map.scanId} map={map} selectNode={showNodeOnMap} highlightNodes={highlightNodes} selectedNodeId={selected} />
        </>
        ) : (
          <section className="empty-map">
            <h2>Instruction Map</h2>
            <p>Enter a repository path and scan to explore its instructions and skills.</p>
          </section>
        )}
      </main>
      {source && (
        <div className="source-overlay">
          <section className="source-dialog" aria-label="Source evidence" onKeyDown={(event) => {
            if (event.key === "Escape") closeSource();
          }}>
            <header>
              <div><h2>Source evidence</h2><code>{source.path}</code></div>
              <button onClick={closeSource} className="secondary">Close source</button>
            </header>
            <div className="code-viewport">
              {source.error && <p role="alert">{source.error}</p>}
              {source.text === undefined && !source.error && <p role="status">Opening source…</p>}
              {source.text?.split(/\r?\n/).map((line, index) => {
                const current = index + 1 === source.line;
                return (
                  <div key={index} ref={current ? focusedLine : undefined} tabIndex={current ? -1 : undefined}
                    className={`code-line${current ? " is-current" : ""}`}>
                    <span aria-hidden="true">{index + 1}</span><code>{line || " "}</code>
                    {current && <strong>Line {source.line}</strong>}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
