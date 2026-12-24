export type FileViewerKind =
  | "text"
  | "image"
  | "svg"
  | "video"
  | "audio"
  | "csv"
  | "markdown"
  | "pdf"
  | "docx"
  | "excel"
  | "pptx"
  | "binary";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "ogv", "mkv"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "oga", "opus", "flac", "m4a", "aac"]);
const CSV_EXTS = new Set(["csv", "tsv"]);
const MARKDOWN_EXTS = new Set(["md", "markdown"]);
const EXCEL_EXTS = new Set(["xlsx", "xls", "xlsm", "ods"]);
const BINARY_EXTS = new Set([
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "dat",
  "zip",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "7z",
  "rar",
  "wasm",
  "class",
  "o",
  "a",
  "pyc",
  "pyo",
  "db",
  "sqlite",
  "sqlite3",
  "ttf",
  "otf",
  "woff",
  "woff2",
  "doc",
  "ppt",
]);

export function fileExtension(filePath: string | null): string {
  if (!filePath) return "";
  const slash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const name = filePath.slice(slash + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1);
}

/** The type a browser needs to draw an image file. */
export function imageMime(filePath: string): string {
  const ext = fileExtension(filePath);
  if (ext === "svg") return "image/svg+xml";
  if (ext === "jpg") return "image/jpeg";
  if (ext === "ico") return "image/x-icon";
  return IMAGE_EXTS.has(ext) ? `image/${ext}` : "application/octet-stream";
}

export function classifyFile(filePath: string | null): FileViewerKind {
  if (!filePath) return "text";
  const ext = fileExtension(filePath);
  if (!ext) return "text";
  if (ext === "svg") return "svg";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (CSV_EXTS.has(ext)) return "csv";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (EXCEL_EXTS.has(ext)) return "excel";
  if (ext === "pptx") return "pptx";
  if (BINARY_EXTS.has(ext)) return "binary";
  return "text";
}

const KIND_LABELS: Partial<Record<FileViewerKind, string>> = {
  image: "Image",
  svg: "Image",
  video: "Video",
  audio: "Audio",
  csv: "Table",
  markdown: "Markdown",
  pdf: "PDF",
  docx: "Document",
  excel: "Spreadsheet",
  pptx: "Presentation",
};

/** What the Type column of the File Explorer says. */
export function typeLabel(name: string, isDir: boolean): string {
  if (isDir) return "Folder";
  const label = KIND_LABELS[classifyFile(name)];
  if (label) return label;
  const ext = fileExtension(name);
  return ext ? `${ext.toUpperCase()} file` : "File";
}
