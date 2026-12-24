import { describe, expect, it } from "vitest";
import { classifyFile, typeLabel } from "./fileKind";

describe("classifyFile", () => {
  it("classifies images, svg, video, csv, markdown, pdf, office, text, and binary files", () => {
    expect(classifyFile("/a/photo.png")).toBe("image");
    expect(classifyFile("/a/photo.JPG")).toBe("image");
    expect(classifyFile("/a/pic.webp")).toBe("image");
    expect(classifyFile("/a/pic.avif")).toBe("image");
    expect(classifyFile("/a/icon.svg")).toBe("svg");
    expect(classifyFile("/a/clip.mp4")).toBe("video");
    expect(classifyFile("/a/clip.webm")).toBe("video");
    expect(classifyFile("/a/clip.mov")).toBe("video");
    expect(classifyFile("/a/data.csv")).toBe("csv");
    expect(classifyFile("/a/data.tsv")).toBe("csv");
    expect(classifyFile("/a/README.md")).toBe("markdown");
    expect(classifyFile("/a/notes.markdown")).toBe("markdown");
    expect(classifyFile("/a/manual.pdf")).toBe("pdf");
    expect(classifyFile("/a/report.docx")).toBe("docx");
    expect(classifyFile("/a/budget.xlsx")).toBe("excel");
    expect(classifyFile("/a/legacy.xls")).toBe("excel");
    expect(classifyFile("/a/deck.pptx")).toBe("pptx");
    expect(classifyFile("/a/main.rs")).toBe("text");
    expect(classifyFile("/a/app.ts")).toBe("text");
    expect(classifyFile("/a/config.json")).toBe("text");
    expect(classifyFile("/a/notes.txt")).toBe("text");
    expect(classifyFile("/a/Makefile")).toBe("text");
    expect(classifyFile(null)).toBe("text");
    expect(classifyFile("/a/app.exe")).toBe("binary");
    expect(classifyFile("/a/archive.zip")).toBe("binary");
    expect(classifyFile("/a/blob.bin")).toBe("binary");
  });
});

describe("audio files", () => {
  it("plays every audio extension", () => {
    for (const ext of ["mp3", "wav", "ogg", "oga", "opus", "flac", "m4a", "aac", "MP3"]) {
      expect(classifyFile(`/m/song.${ext}`)).toBe("audio");
    }
  });
});

it("names a sound file in the Type column", () => {
  expect(typeLabel("song.mp3", false)).toBe("Audio");
});
