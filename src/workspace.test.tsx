// @vitest-environment jsdom
import React from "react";
import { test, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./main";
test("disclosure, offline patch review, edit, approval and audit", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByText("Accept and continue"));
  await user.click(await screen.findByText("Propose a patch"));
  await user.click(await screen.findByText("Edit parameters"));
  const path = screen.getByDisplayValue("src/config.ts");
  await user.clear(path);
  await user.type(path, "src/options.ts");
  await user.click(screen.getByText("Preview"));
  expect(screen.getByText("patch · src/options.ts")).toBeTruthy();
  await user.click(screen.getByText("Approve"));
  await screen.findByText(
    /Simulated a retry fix in the sample project\./,
    {},
    { timeout: 4000 },
  );
  await waitFor(() =>
    expect((screen.getByText("Audit Log") as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  await user.click(screen.getByText("Audit Log"));
  expect(await screen.findByText("src/options.ts")).toBeTruthy();
}, 12000);
