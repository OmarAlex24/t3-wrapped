import { useRef, useState, type DragEvent } from "react";
import type { WrappedData } from "../../../src/contract";
import { WrappedDataError, validateWrappedData } from "../../../src/core/share";
import { FileIcon } from "./icons";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

export interface Problem {
  where: "link" | "file";
  message: string;
  /** Validator detail, shown quietly for files. Codec internals of a broken link are not useful. */
  detail?: string;
}

export function Alert({ problem, onDismiss }: { problem: Problem; onDismiss: () => void }) {
  return (
    <div className="lp-alert" role="alert">
      <p>
        <strong>Couldn't open that.</strong> {problem.message}
      </p>
      {problem.detail ? <p className="lp-alert-detail">{problem.detail}</p> : null}
      <button type="button" className="lp-alert-dismiss" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

/** Reads a `t3-wrapped-<year>.json` in the browser. The file never leaves the page. */
export function Dropzone({ onData, onError }: { onData: (data: WrappedData) => void; onError: (problem: Problem) => void }) {
  const input = useRef<HTMLInputElement>(null);
  // Entering a child fires dragleave on the parent, so depth is counted instead of toggled.
  const depth = useRef(0);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const read = async (file: File | undefined) => {
    if (!file || busy) return;
    if (file.size > MAX_FILE_BYTES) {
      onError({ where: "file", message: `${file.name} is larger than 5 MB. Drop the small t3-wrapped-<year>.json summary, not the database.` });
      if (input.current) input.current.value = "";
      return;
    }
    setBusy(true);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        onError({ where: "file", message: `${file.name} isn't valid JSON. Drop the t3-wrapped-<year>.json file the CLI wrote.` });
        return;
      }
      try {
        onData(validateWrappedData(parsed));
      } catch (error) {
        onError({
          where: "file",
          message: `${file.name} isn't a t3-wrapped summary.`,
          detail: error instanceof WrappedDataError ? error.message : undefined,
        });
      }
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    depth.current = 0;
    setOver(false);
    void read(event.dataTransfer.files[0]);
  };

  return (
    <>
      <input ref={input} type="file" accept=".json,application/json" hidden tabIndex={-1} onChange={(event) => void read(event.target.files?.[0])} />
      <button
        type="button"
        className={`lp-drop${over ? " is-over" : ""}`}
        aria-busy={busy}
        onClick={() => input.current?.click()}
        onDragEnter={(event) => {
          event.preventDefault();
          depth.current += 1;
          setOver(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => {
          depth.current = Math.max(0, depth.current - 1);
          if (depth.current === 0) setOver(false);
        }}
        onDrop={onDrop}
      >
        <span className="lp-drop-icon" aria-hidden="true">
          <FileIcon />
        </span>
        <span className="lp-drop-copy">
          <span className="lp-drop-title">
            {busy ? "Reading file…" : over ? "Drop to open your Wrapped" : <>Open your <code>t3-wrapped-2026.json</code></>}
          </span>
          <span className="lp-drop-help">
            Drop the summary here or click to browse. It opens the story and the PNG export in this tab.
          </span>
        </span>
      </button>
    </>
  );
}
