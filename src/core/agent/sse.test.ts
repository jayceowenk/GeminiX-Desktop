import { test, vi, expect } from "vitest";
import { live } from "./index";
test("official SDK reads SSE thought, tool, and text frames and returns function response", async () => {
  const frame = (p: unknown) =>
    "data: " +
    JSON.stringify({
      candidates: [{ content: { role: "model", parts: [p] } }],
    }) +
    "\n\n";
  const sse = (s: string) =>
    new Response(s, { headers: { "Content-Type": "text/event-stream" } });
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      sse(
        frame({ thought: true, text: "Inspect" }) +
          frame({
            functionCall: { name: "mcp__demo__test", args: { query: "hello" } },
            thoughtSignature: "YWJj",
          }),
      ),
    )
    .mockResolvedValueOnce(sse(frame({ text: "finished" })));
  vi.stubGlobal("fetch", fetcher);
  const call = vi.fn(async () => "ok"),
    write = vi.fn(),
    thought = vi.fn();
  try {
    await live(
      "fixture",
      "gemini-2.5-flash",
      "root",
      [],
      "hello",
      undefined,
      {
        call,
        write,
        thought,
        signal: new AbortController().signal,
        retry: vi.fn(),
      },
      [
        {
          enabled: true,
          name: "demo",
          endpoint: "/example",
          tools: [
            {
              name: "test",
              inputSchema: {
                type: "object",
                properties: { query: { type: "string" } },
              },
            },
          ],
        },
      ],
    );
    expect(call).toHaveBeenCalledWith(
      expect.objectContaining({
        tool: "external",
        server: "demo",
        method: "test",
        content: '{"query":"hello"}',
      }),
    );
    expect(thought).toHaveBeenCalledWith("Inspect");
    expect(write).toHaveBeenCalledWith("finished");
    expect(fetcher.mock.calls[1]?.[1].body).toContain("functionResponse");
    expect(fetcher.mock.calls[1]?.[1].body).toContain("YWJj");
  } finally {
    vi.unstubAllGlobals();
  }
});
