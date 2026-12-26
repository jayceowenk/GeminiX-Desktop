// @vitest-environment jsdom

import { test, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./main";
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async (_: string, { op }: { op: string }) =>
    op === "load"
      ? { roots: [] }
      : op === "profiles"
        ? { profiles: [], connected: {} }
        : [],
  ),
  Channel: class {},
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
test("routes missing credentials to Settings without simulating a reply", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByText("Accept and continue"));
  await user.click(await screen.findByText("Propose a patch"));
  expect(await screen.findByText(/No key configured/)).toBeTruthy();
});
afterEach(cleanup);
test("navigates all routes, edits playbooks, toggles settings and opens the drawer", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const user = userEvent.setup({ delay: null });
  render(<App />);
  const click = async (name: string) =>
    user.click(await screen.findByRole("button", { name }));
  await click("Accept and continue");
  await click("Playbooks");
  await click("New playbook");
  await user.type(screen.getByPlaceholderText("Name"), "Local");
  await user.type(
    screen.getByPlaceholderText("One instruction per step"),
    "step",
  );
  await click("Save");
  await click("Edit Local");
  await click("Cancel");
  await click("Workspaces");
  expect(screen.getByText("Approve folder")).toBeTruthy();
  await click("Mobile Bridge & MCP");
  await user.click(screen.getByLabelText("Read only"));
  expect(screen.getByText("Add profile")).toBeTruthy();
  await click("Audit Log");
  await click("Refresh");
  await click("Memory");
  expect(screen.getByText("Choose a workspace first.")).toBeTruthy();
  await click("Settings");
  await user.click(screen.getByLabelText(/Auto-approve/));
  await click("Save settings");
  expect(await screen.findByText("Saved")).toBeTruthy();
  await click("Command");
  await click("Toggle preview");
  await click("Close preview");
  await click("New chat");
  expect(screen.getByLabelText("Send")).toBeTruthy();
}, 30000);
import { Approval, Quick } from "./ui";
import { gate } from "./core/agent";
import { invoke } from "@tauri-apps/api/core";
test("approval cards retain the reviewed payload and denial reason", async () => {
  const user = userEvent.setup();
  const a = {
    tool: "write_file",
    path: "note.md",
    root: "project",
    diff: "+hello",
    proof: "hash",
  };
  for (const decision of ["Approve Once", "Approve for Session", "Deny"]) {
    const pending = gate(a);
    const view = render(<Approval pending={pending} />);
    expect(screen.getByText("+hello")).toBeTruthy();
    await user.type(
      screen.getByPlaceholderText("Optional denial feedback"),
      "wrong file",
    );
    await user.click(screen.getByText(decision));
    expect(await pending.result).toEqual(
      decision === "Deny"
        ? null
        : decision === "Approve Once"
          ? a
          : { ...a, session: true },
    );
    if (decision === "Deny") expect(pending.note).toBe("wrong file");
    view.unmount();
  }
});
test("Spotlight sends a draft and Escape closes without a prompt", async () => {
  const user = userEvent.setup();
  render(<Quick />);
  await user.type(screen.getByRole("textbox"), "inspect{Enter}");
  expect(invoke).toHaveBeenCalledWith("submit", { text: "inspect" });
  await user.keyboard("{Escape}");
  expect(invoke).toHaveBeenCalledWith("submit", { text: "" });
});
