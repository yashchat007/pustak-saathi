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
      <span>The browser reads the text first. Only that text is sent for the Hindi summary.</span>
      <input
        type="file"
        accept="application/pdf,.pdf"
        disabled={disabled}
        hidden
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
