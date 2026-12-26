import { test, expect } from "vitest";
import { discover } from "./mcp";
test("schema filtering and collision safe MCP routing", () => {
  const tools = [
    {
      name: "a/b",
      inputSchema: {
        type: "object",
        oneOf: [],
        properties: { x: { type: "string", pattern: "x" } },
        required: ["x", "missing"],
      },
    },
    { name: "a-b" },
  ];
  const x = discover([
    { name: "docs", endpoint: "/srv", enabled: true, tools },
    { name: "off", endpoint: "/srv2", enabled: false, tools },
  ]);
  expect(x.declarations).toHaveLength(2);
  expect(x.declarations[0]?.parametersJsonSchema).toEqual({
    type: "object",
    properties: { x: { type: "string" } },
    required: ["x"],
  });
  expect(x.route("mcp__docs__a_b", { x: 4 }, "root")).toMatchObject({
    server: "docs",
    endpoint: "/srv",
    method: "a/b",
    content: '{"x":4}',
  });
  expect(x.route("mcp__docs__a_b_1", {}, "root")?.method).toBe("a-b");
  expect(x.route("mcp__off__a_b", {}, "root")).toBeUndefined();
});
