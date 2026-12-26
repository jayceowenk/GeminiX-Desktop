import { it, expect, vi } from "vitest";
import { live } from "./index";
const send = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  Type: { STRING: "STRING", OBJECT: "OBJECT" },
  GoogleGenAI: class {
    models = { generateContentStream: send };
  },
}));
function stream(...parts: unknown[]) {
  return (async function* () {
    for (const part of parts)
      yield { candidates: [{ content: { parts: [part] } }] };
  })();
}
const run = (
  c: AbortController,
  call: () => Promise<string>,
  write = vi.fn(),
) =>
  live(
    "",
    "model",
    "root",
    [],
    "prompt",
    undefined,
    {
      signal: c.signal,
      call,
      write,
      parallel: true,
      thought: vi.fn(),
      retry: vi.fn(),
    },
    [],
  );
it("streams, returns validation errors, and groups parallel reads", async () => {
  const read = (id: string) => ({
    functionCall: { name: "read_file", args: { path: "a" }, id },
  });
  send
    .mockResolvedValueOnce(
      stream(
        { functionCall: { name: "read_file", args: {} } },
        read("a"),
        read("b"),
      ),
    )
    .mockResolvedValueOnce(stream({ text: "done" }));
  const call = vi.fn(async () => "ok"),
    write = vi.fn();
  await run(new AbortController(), call, write);
  expect(call).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledWith("done");
  const reply = send.mock.calls[1]![0].contents[2].parts;
  expect(reply).toHaveLength(3);
  expect(reply[0].functionResponse.response.error.message).toMatch(/Missing/);
});
it("stops consuming after cancellation", async () => {
  const c = new AbortController();
  send.mockResolvedValueOnce(stream({ text: "one" }, { text: "two" }));
  const write = vi.fn(() => c.abort());
  await expect(run(c, vi.fn(), write)).rejects.toThrow();
  expect(write).toHaveBeenCalledTimes(1);
});
