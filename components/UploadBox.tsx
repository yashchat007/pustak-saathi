"use client";

type UploadBoxProps = {
  disabled?: boolean;
  fileName?: string;
  onFile: (file: File) => void;
};

export function UploadBox({ disabled, fileName, onFile }: UploadBoxProps) {
  return (
    <label className="dropzone">
      <strong>Upload a PDF book</strong>
      <span>The browser reads the text first. Scanned PDFs up to about 4 MB and 20 pages can be read with Document AI.</span>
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
      <span className="button secondary">{fileName ? "Choose another PDF" : "Choose PDF"}</span>
      {fileName ? <span className="meta">Selected: {fileName}</span> : null}
    </label>
  );
}
