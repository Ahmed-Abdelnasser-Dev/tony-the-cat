import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  Presentation,
  type LucideIcon,
} from "lucide-react";

export interface FileIconSpec {
  icon: LucideIcon;
  colorVar: string;
}

const CODE_EXTS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "rs",
  "py",
  "go",
  "java",
  "c",
  "cpp",
  "cc",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "swift",
  "kt",
  "kts",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "sql",
  "css",
  "scss",
  "sass",
  "less",
  "html",
  "htm",
  "vue",
  "svelte",
  "lua",
  "zig",
  "dart",
]);

const CONFIG_EXTS = new Set(["toml", "yaml", "yml", "xml", "ini", "cfg", "conf", "env", "lock"]);
const TEXT_EXTS = new Set(["md", "markdown", "txt", "rst", "log"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "svg"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "ogv", "mkv", "avi", "m4v"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "oga", "flac", "m4a", "aac", "opus"]);
const SHEET_EXTS = new Set(["xlsx", "xls", "xlsm", "ods", "csv", "tsv"]);
const DOC_EXTS = new Set(["doc", "docx", "odt", "rtf"]);
const SLIDE_EXTS = new Set(["ppt", "pptx", "odp", "key"]);
const ARCHIVE_EXTS = new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar"]);

function extOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower.startsWith(".env")) return "env";
  const dot = lower.lastIndexOf(".");
  if (dot <= 0 || dot === lower.length - 1) return "";
  return lower.slice(dot + 1);
}

export function fileIconSpec(name: string, isDir: boolean): FileIconSpec {
  if (isDir) {
    return { icon: Folder, colorVar: "var(--color-accent)" };
  }
  const ext = extOf(name);
  if (ext === "json" || ext === "jsonc") {
    return { icon: FileJson, colorVar: "var(--color-syn-number)" };
  }
  if (CODE_EXTS.has(ext)) {
    return { icon: FileCode, colorVar: "var(--color-syn-func)" };
  }
  if (CONFIG_EXTS.has(ext)) {
    return { icon: FileCog, colorVar: "var(--color-syn-number)" };
  }
  if (IMAGE_EXTS.has(ext)) {
    return { icon: FileImage, colorVar: "var(--color-syn-string)" };
  }
  if (VIDEO_EXTS.has(ext)) {
    return { icon: FileVideo, colorVar: "var(--color-syn-keyword)" };
  }
  if (AUDIO_EXTS.has(ext)) {
    return { icon: FileAudio, colorVar: "var(--color-syn-keyword)" };
  }
  if (ext === "pdf") {
    return { icon: FileText, colorVar: "var(--color-bad)" };
  }
  if (SHEET_EXTS.has(ext)) {
    return { icon: FileSpreadsheet, colorVar: "var(--color-syn-string)" };
  }
  if (SLIDE_EXTS.has(ext)) {
    return { icon: Presentation, colorVar: "var(--color-syn-number)" };
  }
  if (DOC_EXTS.has(ext) || TEXT_EXTS.has(ext)) {
    return { icon: FileText, colorVar: "var(--color-syn-type)" };
  }
  if (ARCHIVE_EXTS.has(ext)) {
    return { icon: FileArchive, colorVar: "var(--color-syn-comment)" };
  }
  return { icon: File, colorVar: "var(--color-soft)" };
}
