import type { ReactNode } from "react";

interface EvidenceOverlayProps {
  title: string;
  path?: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}

export default function EvidenceOverlay({ title, path, closeLabel, onClose, children }: EvidenceOverlayProps) {
  return (
    <div className="source-overlay">
      <section className="source-dialog" aria-label={title} onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}>
        <header>
          <div><h2>{title}</h2>{path && <code>{path}</code>}</div>
          <button type="button" className="secondary" autoFocus onClick={onClose}>{closeLabel}</button>
        </header>
        <div className="code-viewport">{children}</div>
      </section>
    </div>
  );
}
