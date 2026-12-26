import type { Content } from "@google/genai";
type Past = {
  prompt: string;
  text: string;
  edits?: { diff: string; undone?: boolean }[];
};
export function context(turns: Past[]): Content[] {
  let left = 64000;
  const out: Content[] = [];
  for (const turn of [...turns].reverse()) {
    const changes =
      turn.edits
        ?.filter((x) => !x.undone)
        .map((x) => x.diff)
        .join("\n")
        .slice(-6000) ?? "";
    const text = turn.text.slice(-12000) + "\n" + changes;
    const prompt = turn.prompt.slice(-6000);
    left -= text.length + prompt.length;
    if (left < 0) break;
    if (text.trim())
      out.unshift(
        { role: "user", parts: [{ text: prompt }] },
        { role: "model", parts: [{ text }] },
      );
  }
  return out;
}
export function compact(contents: Content[]) {
  for (const c of contents.slice(0, -2))
    for (const part of c.parts ?? []) {
      const result = part.functionResponse?.response;
      if (
        result &&
        typeof result.output === "string" &&
        result.output.length > 1200
      )
        result.output =
          result.output.slice(0, 600) +
          " [compacted] " +
          result.output.slice(-600);
    }
  while (
    contents.length > 5 &&
    JSON.stringify(contents, (_k, v) =>
      typeof v === "string" ? v.slice(0, 50000) : v,
    ).length > 180000
  ) {
    const first = contents.findIndex(
      (c) =>
        c.parts?.some((p) => p.text) &&
        c.role === "user" &&
        !c.parts.some((p) => p.functionResponse),
    );
    if (first < 0 || !contents[first + 1]) break;
    const later = contents
      .slice(first + 1)
      .findIndex(
        (c) =>
          c.role === "user" &&
          c.parts?.some((p) => p.text) &&
          !c.parts.some((p) => p.functionResponse),
      );
    if (later >= 0) contents.splice(first, later + 1);
    else if (
      contents[first + 1]?.parts?.some((p) => p.functionCall) &&
      contents[first + 2]?.parts?.some((p) => p.functionResponse)
    )
      contents.splice(first + 1, 2);
    else break;
  }
}
