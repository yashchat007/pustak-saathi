import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));
const source = path.join(pdfjsRoot, "build", "pdf.worker.min.mjs");
const destinationDir = path.join(process.cwd(), "public");
const destination = path.join(destinationDir, "pdf.worker.min.mjs");

await mkdir(destinationDir, { recursive: true });
await copyFile(source, destination);
