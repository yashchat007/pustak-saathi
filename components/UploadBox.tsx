"use client";

import { FileDocIcon, UploadBookIcon } from "@/components/Icons";
import { flowCopy } from "@/lib/flow-copy";
import { readerCopy } from "@/lib/reader-copy";

type UploadBoxProps = {
  disabled?: boolean;
  fileName?: string;
  language?: string;
  onFile: (file: File) => void;
};

export function UploadBox({ disabled, fileName, language = "hi", onFile }: UploadBoxProps) {
  const copy = flowCopy(language);
  const rCopy = readerCopy(language);
  return (
    <label
      className={fileName ? "dropzone has-file" : "dropzone"}
      data-dragging="false"
      onDragEnter={(event) => {
        if (disabled) {
          return;
        }
        event.preventDefault();
        event.currentTarget.dataset.dragging = "true";
      }}
      onDragOver={(event) => {
        if (disabled) {
          return;
        }
        event.preventDefault();
        event.currentTarget.dataset.dragging = "true";
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          event.currentTarget.dataset.dragging = "false";
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.currentTarget.dataset.dragging = "false";
        if (disabled) {
          return;
        }
        const file = event.dataTransfer.files?.[0];
        if (file) {
          onFile(file);
        }
      }}
    >
      <input
        className="file-input"
        type="file"
        accept="application/pdf,.pdf"
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            onFile(file);
          }
          event.target.value = "";
        }}
      />
      <div className="dropzone-main">
        <span className="dropzone-icon">
          <UploadBookIcon size={22} />
        </span>
        <div className="dropzone-copy">
          <strong>{copy.uploadTitle}</strong>
          <span className="dropzone-hint">{rCopy.uploadShortHint}</span>
        </div>
      </div>
      <div className="dropzone-actions">
        <span className="button dropzone-cta">
          {fileName ? copy.chooseAnotherPdf : copy.choosePdf}
        </span>
        {fileName ? (
          <span className="selected-file-pill">
            <FileDocIcon size={14} />
            <span>
              {copy.selected}: {fileName}
            </span>
          </span>
        ) : null}
      </div>
    </label>
  );
}
