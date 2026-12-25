"use client";

import { flowCopy } from "@/lib/flow-copy";

type UploadBoxProps = {
  disabled?: boolean;
  fileName?: string;
  language?: string;
  onFile: (file: File) => void;
};

export function UploadBox({ disabled, fileName, language = "hi", onFile }: UploadBoxProps) {
  const copy = flowCopy(language);
  return (
    <label className="dropzone">
      <strong>{copy.uploadTitle}</strong>
      <span>{copy.uploadHint}</span>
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
      <span className="button secondary">{fileName ? copy.chooseAnotherPdf : copy.choosePdf}</span>
      {fileName ? (
        <span className="meta">
          {copy.selected}: {fileName}
        </span>
      ) : null}
    </label>
  );
}
