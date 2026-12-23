import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type SpreadsheetData } from "../../types";
import panesCss from "../panes.css?raw";
import CsvViewer from "./CsvViewer";
import ExcelViewer from "./ExcelViewer";

vi.mock("../../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../types")>();
  return { ...mod, api: { ...mod.api, readSpreadsheet: vi.fn(), openPathDefault: vi.fn() } };
});

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no layout: give the scroll area a height, so that some rows count as visible.
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(280);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const csv = (content: string, filePath = "/f/a.csv") => (
  <CsvViewer content={content} filePath={filePath} onEdit={() => {}} />
);
const headers = () => screen.getAllByRole("columnheader").map((h) => h.textContent).filter(Boolean);
const bodyRows = () =>
  [...document.querySelectorAll("tbody tr[aria-rowindex]")].map((tr) =>
    [...tr.querySelectorAll("th, td:not([aria-hidden])")].map((c) => c.textContent)
  );
const many = (n: number) => "id,name\n" + Array.from({ length: n }, (_, i) => `${i},row ${i}`).join("\n");

describe("CSV table", () => {
  it("draws only the rows in view, with row numbers, and says how many there are", () => {
    render(csv(many(3000)));
    expect(screen.getByText("3,000 rows")).toBeInTheDocument();
    expect(bodyRows().length).toBeGreaterThan(5);
    expect(bodyRows().length).toBeLessThan(60);
    expect(bodyRows()[0]).toEqual(["1", "0", "row 0"]);
    expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "3001");
  });

  it("keeps the first 50,000 rows and says so", () => {
    render(csv(many(50_001)));
    expect(screen.getByText("Showing first 50,000 of 50,001 rows")).toBeInTheDocument();
    expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "50001");
  });

  it("sorts numbers as numbers and text as text, empty cells last both ways", async () => {
    const user = userEvent.setup();
    render(csv("v\n10\n\"\"\n9\nb\na"));
    const column = () => bodyRows().map((r) => r[1]);
    await user.click(screen.getByRole("button", { name: "v" }));
    expect(column()).toEqual(["9", "10", "a", "b", ""]);
    expect(bodyRows()[0][0]).toBe("3");
    expect(screen.getByRole("columnheader", { name: "v" })).toHaveAttribute("aria-sort", "ascending");
    await user.click(screen.getByRole("button", { name: "v" }));
    expect(column()).toEqual(["b", "a", "10", "9", ""]);
  });

  it.each([
    ["semicolons", 'a;"b,c";d\n1;2,5;3', ["a", "b,c", "d"]],
    ["tabs", "a\tb, or c\td\n1\t2", ["a", "b, or c", "d"]],
    ["commas", 'a,"x;y;z"\n1,2', ["a", "x;y;z"]],
    ["semicolons after a doubled quote", '"Size ""S, M, L""";Price\n1;2', ['Size "S, M, L"', "Price"]],
    ["commas after a doubled quote", '"a ""x; y; z""",b', ['a "x; y; z"', "b"]],
    ["a byte order mark", '\uFEFF"a,b";c\n1;2', ["a,b", "c"]],
  ])("reads a .csv with %s", (_, text, expected) => {
    render(csv(text));
    expect(headers()).toEqual(expected);
  });

  it("keeps a quote inside a field as text, and line breaks inside quotes in one cell", () => {
    render(csv('size,note\n5" pipe,"two\nlines, ""quoted"""\r\nlast,row\r\n'));
    expect(bodyRows()).toEqual([
      ["1", '5" pipe', 'two\nlines, "quoted"'],
      ["2", "last", "row"],
    ]);
  });

  it("shows rows that are longer than the header", () => {
    render(csv("a\n1,2,3"));
    expect(headers()).toEqual(["a", "Col 2", "Col 3"]);
    expect(bodyRows()).toEqual([["1", "1", "2", "3"]]);
  });

  it("shows at most 200 columns and says so", () => {
    render(csv(Array.from({ length: 240 }, (_, i) => `c${i}`).join(",")));
    expect(headers()).toHaveLength(200);
    expect(screen.getByText("0 rows, showing first 200 of 240 columns")).toBeInTheDocument();
  });

  it("gives a cut off cell its full text as tooltip", () => {
    render(csv("a,b\na very long piece of text,x"));
    const long = screen.getByText("a very long piece of text");
    Object.defineProperty(long, "scrollWidth", { value: 900 });
    fireEvent.pointerOver(long);
    expect(long).toHaveAttribute("title", "a very long piece of text");
    const short = screen.getByText("x");
    fireEvent.pointerOver(short);
    expect(short).not.toHaveAttribute("title");
  });

  it("shows new text as it is edited, still sorted", async () => {
    const user = userEvent.setup();
    const view = render(csv("v\n2\n1"));
    await user.click(screen.getByRole("button", { name: "v" }));
    view.rerender(csv("v\n2\n1\n0"));
    expect(bodyRows().map((r) => r[1])).toEqual(["0", "1", "2"]);
  });

  it.each([
    ["semicolons", "/f/a.csv", "n;x\n10;a\n2,5;b\n-3,25;c", ["-3,25", "2,5", "10"]],
    ["tabs", "/f/a.tsv", "n\tx\n10\ta\n2,5\tb\n-3,25\tc", ["-3,25", "2,5", "10"]],
    // Between commas, "2,5" had to be quoted and is text.
    ["commas", "/f/a.csv", 'n,x\n10,a\n"2,5",b\n3,c', ["3", "10", "2,5"]],
  ])("sorts decimal commas as numbers in a file with %s", async (_, path, text, expected) => {
    const user = userEvent.setup();
    render(csv(text, path));
    await user.click(screen.getByRole("button", { name: "n" }));
    expect(bodyRows().map((r) => r[1])).toEqual(expected);
  });

  it("is named after its file", () => {
    render(csv("a\n1", "/f/prices.csv"));
    expect(screen.getByRole("table", { name: "prices.csv" })).toBeInTheDocument();
  });

  it("wraps long cells from one button, so the keyboard can read them", async () => {
    const user = userEvent.setup();
    render(csv("a,b\n1,2"));
    const button = screen.getByRole("button", { name: "Wrap long text" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    button.focus();
    await user.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("table")).toHaveAttribute("data-wrap", "true");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("table")).not.toHaveAttribute("data-wrap");
    expect(bodyRows()).toEqual([["1", "1", "2"]]);
  });

  it("wraps the column headers with the cells", async () => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = panesCss;
    const user = userEvent.setup();
    render(csv("a very long header,b\n1,2"));
    const header = screen.getAllByRole("columnheader")[1];
    expect(getComputedStyle(header).whiteSpace).toBe("nowrap");
    await user.click(screen.getByRole("button", { name: "Wrap long text" }));
    expect(getComputedStyle(header).whiteSpace).toBe("pre-wrap");
    style.remove();
  });

  it("counts a single row in the singular", () => {
    render(csv("a\n1"));
    expect(screen.getByText("1 row")).toBeInTheDocument();
  });

  it("says when the file is empty", () => {
    render(csv(""));
    expect(screen.getByText("This file is empty.")).toBeInTheDocument();
  });
});

const sheet = (name: string, extra: Partial<SpreadsheetData> = {}): SpreadsheetData => ({
  sheets: ["One", "Two", "Chart"],
  sheet: name,
  rows: [["n"], [`${name} 2`], [`${name} 1`]],
  total_rows: 3,
  total_columns: 1,
  error: null,
  text_cut: false,
  ...extra,
});

describe("spreadsheet table", () => {
  it("loads a sheet when its tab is chosen, and sorts it", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readSpreadsheet).mockImplementation((_, name) => Promise.resolve(sheet(name ?? "One")));
    render(<ExcelViewer filePath="/f/b.xlsx" />);
    expect(await screen.findByText("One 2")).toBeInTheDocument();
    expect(api.readSpreadsheet).toHaveBeenCalledTimes(1);
    expect(api.readSpreadsheet).toHaveBeenLastCalledWith("/f/b.xlsx", null, 2001);
    expect(screen.getByText("2 rows")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "n" }));
    expect(bodyRows().map((r) => r[1])).toEqual(["One 1", "One 2"]);

    await user.click(screen.getByRole("tab", { name: "Two" }));
    expect(await screen.findByText("Two 2")).toBeInTheDocument();
    expect(api.readSpreadsheet).toHaveBeenLastCalledWith("/f/b.xlsx", "Two", 2001);
    expect(screen.getByRole("tab", { name: "Two" })).toHaveAttribute("aria-selected", "true");
    // A new sheet starts unsorted.
    expect(bodyRows().map((r) => r[1])).toEqual(["Two 2", "Two 1"]);
  });

  it("shows a sheet's message and keeps the other tabs", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readSpreadsheet).mockImplementation((_, name) =>
      Promise.resolve(
        name === "Chart"
          ? sheet("Chart", { rows: [], total_rows: 0, total_columns: 0, error: "This sheet is a chart." })
          : sheet(name ?? "One")
      )
    );
    render(<ExcelViewer filePath="/f/b.xlsx" />);
    await user.click(await screen.findByRole("tab", { name: "Chart" }));
    expect(await screen.findByText("This sheet is a chart.")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "One" }));
    expect(await screen.findByText("One 2")).toBeInTheDocument();
  });

  it("shows a failed sheet switch for that sheet and keeps the tabs", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readSpreadsheet).mockImplementation((_, name) =>
      name === "Two" ? Promise.reject("The file is gone") : Promise.resolve(sheet(name ?? "One"))
    );
    render(<ExcelViewer filePath="/f/b.xlsx" />);
    await user.click(await screen.findByRole("tab", { name: "Two" }));
    expect(await screen.findByText("The file is gone")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Two" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: "Chart" }));
    expect(await screen.findByText("Chart 2")).toBeInTheDocument();
    expect(screen.queryByText("The file is gone")).not.toBeInTheDocument();
  });

  it("tries a failed sheet again when its tab is clicked", async () => {
    const user = userEvent.setup();
    let failures = 1;
    vi.mocked(api.readSpreadsheet).mockImplementation((_, name) =>
      name === "Two" && failures-- > 0 ? Promise.reject("Busy") : Promise.resolve(sheet(name ?? "One"))
    );
    render(<ExcelViewer filePath="/f/b.xlsx" />);
    await user.click(await screen.findByRole("tab", { name: "Two" }));
    expect(await screen.findByText("Busy")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Two" }));
    expect(await screen.findByText("Two 2")).toBeInTheDocument();
    expect(screen.queryByText("Busy")).not.toBeInTheDocument();
  });

  it("shows the chosen sheet when an earlier one answers late", async () => {
    const user = userEvent.setup();
    const answer: Record<string, () => void> = {};
    vi.mocked(api.readSpreadsheet).mockImplementation((_, name) =>
      name === null
        ? Promise.resolve(sheet("One"))
        : new Promise((resolve) => {
            answer[name] = () => resolve(sheet(name));
          })
    );
    render(<ExcelViewer filePath="/f/b.xlsx" />);
    await user.click(await screen.findByRole("tab", { name: "Two" }));
    await user.click(screen.getByRole("tab", { name: "Chart" }));
    await act(async () => answer.Chart());
    await act(async () => answer.Two());
    expect(screen.getByText("Chart 2")).toBeInTheDocument();
    expect(screen.queryByText("Two 2")).not.toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Chart" })).toBeInTheDocument();
  });

  it("says how much of a large sheet is shown", async () => {
    vi.mocked(api.readSpreadsheet).mockResolvedValue(sheet("One", { total_rows: 9001, total_columns: 240 }));
    render(<ExcelViewer filePath="/f/b.xlsx" />);
    await waitFor(() =>
      expect(screen.getByText("Showing first 2 of 9,000 rows, showing first 200 of 240 columns")).toBeInTheDocument()
    );
  });

  it("says when long text was cut to keep the sheet small", async () => {
    vi.mocked(api.readSpreadsheet).mockResolvedValue(sheet("One", { text_cut: true }));
    render(<ExcelViewer filePath="/f/b.xlsx" />);
    expect(await screen.findByText("2 rows, some long text is cut")).toBeInTheDocument();
  });

  it("offers the default app for a file that is too large", async () => {
    vi.mocked(api.readSpreadsheet).mockRejectedValue("File exceeds 25 MB limit");
    render(<ExcelViewer filePath="/f/b.xlsx" />);
    expect(await screen.findByText(/File exceeds 25 MB limit/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open in default app" })).toBeInTheDocument();
  });
});
