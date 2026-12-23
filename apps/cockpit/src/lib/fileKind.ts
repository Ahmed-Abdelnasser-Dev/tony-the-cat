export type FileViewerKind =
  | "text"
  | "image"
  | "svg"
  | "video"
  | "csv"
  | "markdown"
  | "pdf"
  | "docx"
  | "excel"
  | "pptx"
  | "binary";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "ogv", "mkv"]);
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
  "mp3",
  "wav",
  "ogg",
  "flac",
  "m4a",
  "aac",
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

export function classifyFile(filePath: string | null): FileViewerKind {
  if (!filePath) return "text";
  const ext = fileExtension(filePath);
  if (!ext) return "text";
  if (ext === "svg") return "svg";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (CSV_EXTS.has(ext)) return "csv";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (EXCEL_EXTS.has(ext)) return "excel";
  if (ext === "pptx") return "pptx";
  if (BINARY_EXTS.has(ext)) return "binary";
  return "text";
}
