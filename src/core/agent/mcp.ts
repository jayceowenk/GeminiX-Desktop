import type { FunctionDeclaration } from "@google/genai";
export type Profile = {
  name: string;
  endpoint: string;
  args?: string[];
  enabled: boolean;
};
export type Server = Profile & {
  tools: { name: string; description?: string; inputSchema?: unknown }[];
};
function schema(value: unknown, depth = 0): Record<string, unknown> {
  const x = (value ?? {}) as Record<string, unknown>;
  if (depth > 8) return { type: "string" };
  const type =
    typeof x.type === "string" &&
    ["object", "number", "integer", "boolean", "string", "array"].includes(
      x.type,
    )
      ? x.type
      : depth
        ? "string"
        : "object";
  const result: Record<string, unknown> = { type };
  if (typeof x.description === "string")
    result.description = x.description.slice(0, 500);
  if (type === "object") {
    const props = Object.fromEntries(
      Object.entries(x.properties ?? {})
        .filter(([k]) => /^[\w.-]{1,64}$/.test(k))
        .map(([k, v]) => [k, schema(v, depth + 1)]),
    );
    result.properties = props;
    if (Array.isArray(x.required))
      result.required = x.required.filter(
        (k) => typeof k === "string" && Object.hasOwn(props, k),
      );
  }
  if (type === "array") result.items = schema(x.items, depth + 1);
  if (
    type === "string" &&
    Array.isArray(x.enum) &&
    x.enum.length &&
    x.enum.every((v) => typeof v === "string")
  )
    result.enum = x.enum;
  return result;
}
export function discover(servers: Server[]) {
  const declarations: FunctionDeclaration[] = [];
  const routes = new Map<
    string,
    { server: string; endpoint: string; args?: string[]; method: string }
  >();
  for (const s of servers.filter((p) => p.enabled))
    for (const tool of s.tools) {
      if (!tool.name || declarations.length >= 100) continue;
      const base = (
        "mcp__" +
        s.name +
        "__" +
        tool.name.replace(/[^a-zA-Z0-9_]/g, "_")
      ).slice(0, 58);
      let name = base,
        i = 0;
      while (routes.has(name)) name = base + "_" + ++i;
      declarations.push({
        name,
        description: (tool.description || tool.name).slice(0, 600),
        parametersJsonSchema: schema(tool.inputSchema),
      });
      routes.set(name, {
        server: s.name,
        endpoint: s.endpoint,
        args: s.args,
        method: tool.name,
      });
    }
  return {
    declarations,
    route(name: string, args: unknown, root: string) {
      const target = routes.get(name);
      if (!target) return;
      if (!args || typeof args !== "object" || Array.isArray(args))
        throw Error("Expected MCP arguments object");
      return {
        ...target,
        root,
        path: ".",
        tool: "external",
        content: JSON.stringify(args),
      };
    },
  };
}
