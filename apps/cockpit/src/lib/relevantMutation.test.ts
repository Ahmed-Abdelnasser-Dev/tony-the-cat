import { afterEach, describe, expect, it } from "vitest";
import { hasRelevantMutation } from "./relevantMutation";

async function recordsOf(change: () => void): Promise<MutationRecord[]> {
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  change();
  const records = observer.takeRecords();
  observer.disconnect();
  return records;
}

describe("hasRelevantMutation", () => {
  afterEach(() => document.body.replaceChildren());

  const page = () => {
    document.body.innerHTML = `<div id="pane"><div class="xterm"><div id="row"></div></div></div>`;
    return { pane: document.getElementById("pane")!, row: document.getElementById("row")! };
  };

  it("ignores changes that are only inside terminals", async () => {
    const { row } = page();
    const records = await recordsOf(() => {
      row.append(document.createElement("span"));
      row.setAttribute("style", "width: 1px");
      row.closest(".xterm")!.setAttribute("class", "xterm focus");
    });
    expect(records).toHaveLength(3);
    expect(hasRelevantMutation(records)).toBe(false);
  });

  it("notices one change outside among many", async () => {
    const { pane, row } = page();
    const records = await recordsOf(() => {
      for (let i = 0; i < 50; i++) row.append(document.createElement("span"));
      pane.setAttribute("style", "width: 1px");
      row.append(document.createElement("span"));
    });
    expect(hasRelevantMutation(records)).toBe(true);
  });

  it("notices a terminal that comes or goes", async () => {
    const { pane } = page();
    expect(hasRelevantMutation(await recordsOf(() => pane.replaceChildren()))).toBe(true);
  });
});
