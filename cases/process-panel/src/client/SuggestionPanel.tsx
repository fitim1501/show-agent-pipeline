import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { InstructionMap, InstructionNode } from "../shared/map.ts";
import type { SuggestionPreview, Suggestions } from "../shared/suggestions.ts";
import { post } from "./api.ts";
import "./suggestions.css";

interface SuggestionPanelProps {
  map: InstructionMap;
  nodeById: Map<string, InstructionNode>;
  showSkill: (id: string) => void;
}

export default function SuggestionPanel({ map, nodeById, showSkill }: SuggestionPanelProps) {
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState("");
  const [preview, setPreview] = useState<SuggestionPreview>();
  const [results, setResults] = useState<Suggestions>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (open && preview) previewHeading.current?.focus();
  }, [open, preview]);
  useEffect(() => {
    if (results) resultsHeading.current?.focus();
  }, [results]);

  async function showPreview(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    setResults(undefined);
    try {
      setPreview(await post<SuggestionPreview>("suggestions/preview", { scanId: map.scanId, task }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This request could not be previewed.");
    } finally {
      setPending(false);
    }
  }

  async function confirm() {
    if (!preview || pending) return;
    setPending(true);
    try {
      setResults(await post<Suggestions>("suggestions/confirm", { scanId: map.scanId, previewId: preview.id }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The suggestion request failed.");
    } finally {
      setPreview(undefined);
      setPending(false);
    }
  }

  function skillContext(id: string) {
    const node = nodeById.get(id);
    if (!node) return null;
    return (
      <div className="suggestion-source">
        <button className="secondary" type="button" aria-label={`Show ${node.name} on map`} onClick={() => showSkill(id)}>
          {node.name}
        </button>
        <div><small>{node.origin} · line {node.source.line}</small><code>{node.source.path}</code></div>
      </div>
    );
  }

  return (
    <div className="suggestion-panel">
      <button className="secondary" type="button" aria-controls="skill-suggestion-panel" aria-expanded={open}
        onClick={() => setOpen(!open)}>
        Suggest skills
      </button>
      <div className="suggestion-body" id="skill-suggestion-panel" hidden={!open}>
        {error && <p role="alert" className="scan-error">{error}</p>}
        {preview ? (
          <section className="suggestion-preview" aria-labelledby="suggestion-preview-heading">
            <h3 id="suggestion-preview-heading" ref={previewHeading} tabIndex={-1}>OpenAI request preview</h3>
            <p>Review the task and descriptions below before sending. Skill names are shown for local reference.</p>
            <h4>Task</h4>
            <p className="preview-text">{preview.task}</p>
            <h4>Skill descriptions</h4>
            <ul className="suggestion-descriptions" tabIndex={0} aria-label="Skill descriptions to send">
              {preview.skills.map(({ nodeId, description }) => (
                <li key={nodeId}><strong>{nodeById.get(nodeId)?.name}</strong><p className="preview-text">{description}</p></li>
              ))}
            </ul>
            <div className="suggestion-actions">
              <button className="primary" type="button" disabled={pending} onClick={() => void confirm()}>
                Confirm and send to OpenAI
              </button>
              <button className="secondary" type="button" disabled={pending} onClick={() => setPreview(undefined)}>Edit task</button>
            </div>
            {pending && <p role="status">Requesting suggestions…</p>}
          </section>
        ) : (
          <form className="suggestion-form" onSubmit={showPreview}>
            <label>Task<textarea value={task} required disabled={pending} rows={3}
              onChange={(event) => setTask(event.target.value)} /></label>
            <button className="primary" disabled={pending || !task.trim()}>Preview request</button>
          </form>
        )}
        {results && (
          <section className="suggestion-results" aria-labelledby="suggestion-results-heading">
            <h3 id="suggestion-results-heading" ref={resultsHeading} tabIndex={-1}>Inferred skill suggestions</h3>
            {results.recommendations.length ? (
              <ul>
                {results.recommendations.map(({ nodeId, rationale, uncertainty }) => (
                  <li key={nodeId}>
                    {skillContext(nodeId)}
                    <p>{rationale}</p>
                    <p><strong>Uncertainty</strong> {uncertainty}</p>
                  </li>
                ))}
              </ul>
            ) : <p>No skill recommendations for this task.</p>}
            {results.links.length > 0 && (
              <>
                <h4>Inferred Links</h4>
                <ul>
                  {results.links.map(({ sourceId, targetId, rationale, uncertainty }) => (
                    <li key={`${sourceId}/${targetId}`}>
                      <div className="inferred-endpoints">
                        <span>From</span>{skillContext(sourceId)}
                        <span>To</span>{skillContext(targetId)}
                      </div>
                      <p>{rationale}</p>
                      <p><strong>Uncertainty</strong> {uncertainty}</p>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
