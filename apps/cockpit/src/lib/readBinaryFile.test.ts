import { describe, expect, it, vi } from "vitest";
import { api } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => new Uint8Array([7, 8]).buffer) }));

describe("api.readBinaryFile", () => {
  it("gives the raw bytes of the file", async () => {
    await expect(api.readBinaryFile("/a.bin")).resolves.toEqual(new Uint8Array([7, 8]));
  });
});
