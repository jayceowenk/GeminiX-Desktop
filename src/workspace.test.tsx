// @vitest-environment jsdom
import React from "react";
import { test, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./main";
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async (_: string, { op }: { op: string }) =>
    op === "load" ? { roots: [] } : [],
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
