import { StrictMode, useRef, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startMotion } from "../../lib/motion";
import {
  Button,
  Dialog,
  Field,
  IconButton,
  Menu,
  Meter,
  Segmented,
  StatusMark,
  Switch,
  TooltipHost,
  type MenuEntry,
  type SessionMark,
} from ".";

afterEach(() => vi.restoreAllMocks());

function MenuDemo({ items, onClosed }: { items: MenuEntry[]; onClosed?: () => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} onClick={() => setOpen((o) => !o)}>
        Open
      </button>
      {open && (
        <Menu
          label="Demo"
          items={items}
          anchor={button.current!}
          onClose={() => {
            setOpen(false);
            onClosed?.();
          }}
        />
      )}
    </>
  );
}

describe("Menu", () => {
  const one = vi.fn();
  const items: MenuEntry[] = [
    { heading: "Agents" },
    { label: "Off", disabled: true, onSelect: vi.fn() },
    { label: "One", onSelect: one },
    "line",
    { label: "Two", shortcut: "Ctrl+2", onSelect: vi.fn() },
    { label: "Three", danger: true, onSelect: vi.fn() },
  ];

  it("moves with the arrows, Home and End, skips what is off, and gives the focus back", async () => {
    const user = userEvent.setup();
    render(<MenuDemo items={items} />);
    await user.click(screen.getByText("Open"));
    const item = (name: RegExp) => screen.getByRole("menuitem", { name });
    expect(item(/One/)).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(item(/Two/)).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(item(/One/)).toHaveFocus();
    await user.keyboard("{End}");
    expect(item(/Three/)).toHaveFocus();
    await user.keyboard("{Home}");
    expect(item(/One/)).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByText("Open")).toHaveFocus();
  });

  it("runs the chosen item once, after it has closed", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    one.mockImplementation(() => order.push("chosen"));
    render(<MenuDemo items={items} onClosed={() => order.push("closed")} />);
    await user.click(screen.getByText("Open"));
    await user.keyboard("{Enter}");
    expect(order).toEqual(["closed", "chosen"]);
  });

  it("closes when its button is clicked again, and on a click elsewhere", async () => {
    const user = userEvent.setup();
    render(<MenuDemo items={items} />);
    await user.click(screen.getByText("Open"));
    await user.click(screen.getByText("Open"));
    expect(screen.queryByRole("menu")).toBeNull();
    await user.click(screen.getByText("Open"));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("stays inside the window", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 240, 300));
    render(
      <Menu label="Edge" items={items} anchor={{ x: innerWidth - 5, y: innerHeight - 5 }} onClose={vi.fn()} />
    );
    const menu = screen.getByRole("menu");
    expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(innerWidth - 240);
    expect(parseFloat(menu.style.top)).toBeLessThanOrEqual(innerHeight - 300);
  });
});

describe("Dialog", () => {
  function DialogDemo({ alert = false }: { alert?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Ask</button>
        <Dialog
          open={open}
          title="Close this session?"
          alert={alert}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button kind="quiet" onClick={() => setOpen(false)}>
                Keep it
              </Button>
              <Button kind="danger">Close it</Button>
            </>
          }
        >
          <p>It is still running.</p>
        </Dialog>
      </>
    );
  }

  it("keeps the focus inside, starts on the safe button, and gives the focus back", async () => {
    const user = userEvent.setup();
    render(<DialogDemo alert />);
    await user.click(screen.getByText("Ask"));
    const dialog = screen.getByRole("alertdialog", { name: "Close this session?" });
    expect(screen.getByText("Keep it")).toHaveFocus();
    for (let i = 0; i < 6; i++) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText("Ask")).toHaveFocus();
  });

  it("closes on a click beside it, not on a click in it", async () => {
    const user = userEvent.setup();
    render(<DialogDemo />);
    await user.click(screen.getByText("Ask"));
    await user.click(screen.getByText("It is still running."));
    const dialog = screen.getByRole("dialog");
    fireEvent.mouseDown(dialog.parentElement!);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

it("Switch says and changes its state from the keyboard", async () => {
  const user = userEvent.setup();
  function Demo() {
    const [on, setOn] = useState(false);
    return <Switch label="Copy on select" checked={on} onChange={setOn} />;
  }
  render(<Demo />);
  const sw = screen.getByRole("switch", { name: "Copy on select" });
  expect(sw).toHaveAttribute("aria-checked", "false");
  sw.focus();
  await user.keyboard(" ");
  expect(sw).toHaveAttribute("aria-checked", "true");
});

it("Segmented is a group of choices the arrows move through", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const options = [
    { value: "dark", label: "Dark" },
    { value: "light", label: "Light" },
  ] as const;
  render(<Segmented label="Appearance" value="dark" options={options} onChange={onChange} />);
  expect(screen.getByRole("radiogroup", { name: "Appearance" })).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  screen.getByRole("radio", { name: "Dark" }).focus();
  await user.keyboard("{ArrowRight}");
  expect(onChange).toHaveBeenCalledWith("light");
});

it("each status has its own shape and spoken name, and nothing means nothing", () => {
  const names: Record<Exclude<SessionMark, null>, string> = {
    working: "Working",
    "needs-you": "Needs you",
    done: "Done",
    failed: "Ended with an error",
    running: "Running",
  };
  const shapes = new Set<string | null>();
  for (const [status, name] of Object.entries(names)) {
    const { unmount } = render(<StatusMark status={status as SessionMark} />);
    shapes.add(screen.getByRole("img", { name }).getAttribute("data-shape"));
    unmount();
  }
  expect(shapes.size).toBe(5);
  expect(render(<StatusMark status={null} />).container).toBeEmptyDOMElement();
});

it("Field passes the input through and marks a wrong value", () => {
  render(<Field aria-label="Name" invalid defaultValue="x" />);
  expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
});

it("Meter tells its value and never leaves 0 to 100", () => {
  render(<Meter label="Memory" value={140} />);
  expect(screen.getByRole("meter", { name: "Memory" })).toHaveAttribute("aria-valuenow", "100");
});

describe("tooltips", () => {
  const hover = (el: Element) => {
    fireEvent.pointerOver(el);
    act(() => vi.advanceTimersByTime(500));
  };
  const boxes = (page: DOMRect | null) =>
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.matches("button")) return new DOMRect(100, 100, 32, 32);
      if (this.matches("[data-browser-page]")) return page!;
      return new DOMRect(0, 0, 80, 28);
    });

  it("shows the name and shortcut of an icon button, and goes away on leave", () => {
    vi.useFakeTimers();
    boxes(null);
    render(
      <>
        <IconButton label="Usage" shortcut="Ctrl+Alt+R" />
        <TooltipHost />
      </>
    );
    const button = screen.getByRole("button", { name: "Usage" });
    expect(button).not.toHaveAttribute("title");
    hover(button);
    expect(screen.getByRole("tooltip")).toHaveTextContent("UsageCtrl+Alt+R");
    fireEvent.pointerOut(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
    vi.useRealTimers();
  });

  it("moves away from a browser page, or is not shown when there is no room", () => {
    vi.useFakeTimers();
    const spy = boxes(new DOMRect(0, 134, 1000, 600));
    render(
      <>
        <IconButton label="Reload" />
        <div data-browser-page="true" />
        <TooltipHost />
      </>
    );
    hover(screen.getByRole("button"));
    expect(parseFloat(screen.getByRole("tooltip").style.top)).toBeLessThan(100);
    fireEvent.pointerOut(screen.getByRole("button"));
    spy.mockRestore();
    boxes(new DOMRect(0, 0, 1000, 1000));
    hover(screen.getByRole("button"));
    expect(screen.queryByRole("tooltip")).toBeNull();
    vi.useRealTimers();
  });
});

describe("motion", () => {
  let stop: () => void;
  beforeEach(() => {
    stop = startMotion();
  });
  afterEach(() => {
    stop();
    document.querySelectorAll(".leaving").forEach((el) => el.remove());
  });

  const copies = () => document.querySelectorAll(".leaving.leave-gone");
  const chosen = vi.fn();
  const items: MenuEntry[] = [{ label: "One", onSelect: chosen }];

  /** Every button is at `button`; a menu is 240 by 300. */
  function boxes(button: DOMRect) {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.tagName === "BUTTON" ? button : new DOMRect(0, 0, 240, 300);
    });
  }

  it("a menu grows from the pointer, also when it was pushed back from the edge", () => {
    boxes(new DOMRect());
    render(<Menu label="M" items={items} anchor={{ x: 100, y: 50 }} onClose={vi.fn()} />);
    expect(screen.getByRole("menu").style.transformOrigin).toBe("0px 0px");
    const x = innerWidth - 20;
    const y = innerHeight - 30;
    render(<Menu label="Edge" items={items} anchor={{ x, y }} onClose={vi.fn()} />);
    const edge = screen.getByRole("menu", { name: "Edge" });
    expect(edge.style.transformOrigin).toBe(
      `${x - parseFloat(edge.style.left)}px ${y - parseFloat(edge.style.top)}px`
    );
  });

  it.each([
    ["under its button", new DOMRect(100, 20, 40, 30), "below" as const, "20px 0px"],
    ["beside its button", new DOMRect(10, 100, 40, 30), "right" as const, "0px 15px"],
    ["for a button at the window's edge", new DOMRect(innerWidth - 40, 20, 30, 30), "below" as const, "221px 0px"],
  ])("a menu grows from the middle of its button: %s", (_, box, side, origin) => {
    boxes(box);
    const button = document.body.appendChild(document.createElement("button"));
    render(<Menu label="M" items={items} anchor={button} side={side} onClose={vi.fn()} />);
    expect(screen.getByRole("menu").style.transformOrigin).toBe(origin);
    button.remove();
  });

  it.each([
    ["above it, growing from its own bottom edge", new DOMRect(8, 500, 76, 36), [], ["8px", "194px", "38px 300px"]],
    ["above what sticks out of it", new DOMRect(8, 500, 76, 36), [470], ["8px", "164px", "38px 300px"]],
    ["below when there is no room above", new DOMRect(100, 20, 40, 30), [], ["100px", "56px", "20px 0px"]],
    ["beside when there is room neither way", new DOMRect(10, 200, 40, 400), [], ["56px", "200px", "0px 200px"]],
  ])("a menu set above its button opens %s", (_, box, out, [left, top, origin]) => {
    vi.stubGlobal("innerHeight", 768);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.tagName === "BUTTON") return box;
      if (this.tagName === "SPAN" && this.parentElement?.tagName === "BUTTON") return new DOMRect(20, out[0], 50, 22);
      return new DOMRect(0, 0, 240, 300);
    });
    const button = document.body.appendChild(document.createElement("button"));
    for (const _top of out) button.appendChild(document.createElement("span"));
    render(<Menu label="M" items={items} anchor={button} side="above" onClose={vi.fn()} />);
    const { style } = screen.getByRole("menu");
    expect([style.left, style.top, style.transformOrigin]).toEqual([left, top, origin]);
    button.remove();
    vi.unstubAllGlobals();
  });

  it("leaves one picture of a menu closed by the pointer, and runs the item at once", async () => {
    const user = userEvent.setup();
    render(<MenuDemo items={items} />);
    await user.click(screen.getByText("Open"));
    expect(copies()).toHaveLength(0);
    fireEvent.pointerDown(screen.getByRole("menuitem"));
    fireEvent.click(screen.getByRole("menuitem"));
    expect(chosen).toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(copies()).toHaveLength(1);
    expect(screen.getByText("Open")).toHaveFocus();
  });

  it("leaves none after Esc", async () => {
    const user = userEvent.setup();
    render(<MenuDemo items={items} />);
    await user.click(screen.getByText("Open"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(copies()).toHaveLength(0);
  });

  it.each([
    ["the pointer", 1],
    ["Esc", 0],
  ])("a window closed by %s leaves %i picture of it and its veil", async (by, count) => {
    const user = userEvent.setup();
    function Demo() {
      const [open, setOpen] = useState(true);
      return (
        <Dialog open={open} title="Settings" onClose={() => setOpen(false)}>
          <p>Look</p>
        </Dialog>
      );
    }
    render(<Demo />);
    if (by === "Esc") await user.keyboard("{Escape}");
    else await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(copies()).toHaveLength(count);
    if (count) expect(copies()[0]).toHaveClass("ui-veil");
  });

  it("leaves no picture when a menu or window only opens in strict mode", () => {
    render(
      <StrictMode>
        <Menu label="M" items={items} anchor={{ x: 1, y: 1 }} onClose={vi.fn()} />
        <Dialog open title="Settings" onClose={vi.fn()} />
      </StrictMode>
    );
    expect(copies()).toHaveLength(0);
  });
});
