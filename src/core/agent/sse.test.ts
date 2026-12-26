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
test("relay uses the Gemini-compatible streaming route and relay key", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(
        'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"hello"}]}}]}\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  try {
    const write = vi.fn();
    await live(
      "gx_live_fixture",
      "gemini-2.5-flash",
      "",
      [],
      "test",
      undefined,
      {
        call: vi.fn(),
        signal: new AbortController().signal,
        write,
        thought: vi.fn(),
        retry: vi.fn(),
      },
      [],
      undefined,
      "https://relay.example.org",
    );
    expect(fetcher.mock.calls[0]).toBeDefined();
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
      "https://relay.example.org/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    );
    const args = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(new Headers(args?.headers).get("x-goog-api-key")).toBe(
      "gx_live_fixture",
    );
    expect(write).toHaveBeenCalledWith("hello");
  } finally {
    vi.unstubAllGlobals();
  }
});
