import React, { useRef } from "react";
import { Download, FileText, Paperclip, Trash2 } from "lucide-react";
import { formatFileSize } from "../../kanban/utils";
import type { FileEntry } from "./types";

export interface V2FilesProps {
  files: readonly FileEntry[];
  /** When supplied, renders the Attach file control. */
  onUpload?: (files: File[]) => void;
  /** When supplied, renders per-file delete. */
  onDelete?: (name: string) => void;
}

function fileMeta(file: FileEntry): string {
  const parts: string[] = [];
  if (file.size !== undefined) parts.push(formatFileSize(file.size));
  if (file.system) parts.push("system");
  if (parts.length === 0) parts.push(file.mimeType ?? "file");
  return parts.join(" · ");
}

export function V2Files({ files, onUpload, onDelete }: V2FilesProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div className="v2-panel-sec" data-role="v2-files">
      <h3 className="v2-sec-title">
        Files
        <span className="v2-sec-count">{files.length}</span>
        {onUpload ? (
          <button
            type="button"
            className="v2-sec-action"
            onClick={() => inputRef.current?.click()}
          >
            <Paperclip aria-hidden="true" className="v2-ic v2-ic-sm" />
            Attach
          </button>
        ) : null}
      </h3>
      {onUpload ? (
        <input
          ref={inputRef}
          type="file"
          multiple
          aria-label="Attach files"
          className="v2-sr-only"
          onChange={(event) => {
            const list = event.currentTarget.files;
            if (!list || list.length === 0) return;
            onUpload(Array.from(list));
            event.currentTarget.value = "";
          }}
        />
      ) : null}
      {files.length === 0 ? (
        <div className="v2-empty-note">No files attached yet.</div>
      ) : (
        <div className="v2-file-list">
          {files.map((file) => (
            <div key={`${file.name}-${file.createdAt ?? ""}`} className="v2-file-row">
              <span aria-hidden="true" className="v2-file-ic">
                <FileText className="v2-ic" />
              </span>
              <span className="v2-file-main">
                <span className="v2-file-name" title={file.name}>
                  {file.name}
                </span>
                <span className="v2-file-size">{fileMeta(file)}</span>
              </span>
              {file.url ? (
                <a
                  className="v2-file-dl"
                  href={file.url}
                  download={file.name}
                  aria-label={`Download ${file.name}`}
                  title="Download"
                >
                  <Download aria-hidden="true" className="v2-ic v2-ic-sm" />
                </a>
              ) : null}
              {onDelete ? (
                <button
                  type="button"
                  className="v2-file-del"
                  aria-label={`Delete ${file.name}`}
                  title="Delete file"
                  onClick={() => onDelete(file.name)}
                >
                  <Trash2 aria-hidden="true" className="v2-ic v2-ic-sm" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
