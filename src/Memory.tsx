import React, { useEffect, useState } from "react";
import { control, execute } from "./ui";
export function Memory({ root }: { root: string }) {
  const [items, set] = useState<{ id: string; body: string }[]>([]),
    [query, search] = useState(""),
    [body, edit] = useState("");
  const refresh = async () => set(await control("memories", { root }));
  useEffect(() => {
    if (root) void refresh();
  }, [root]);
  if (!root) return <p>Choose a workspace first.</p>;
  return (
    <>
      <h2>Project memory</h2>
      <p>{root}</p>
      <p>
        Relevant notes are sent with prompts when memory is enabled. Never store
        secrets here.
      </p>
      <input
        placeholder="Search memories"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <textarea
        placeholder="Remember a project convention"
        value={body}
        onChange={(e) => edit(e.target.value)}
      />
      <button
        disabled={!body.trim()}
        onClick={async () => {
          await execute(
            { tool: "save_memory", root, path: ".", content: body },
            () => {},
          );
          edit("");
          await refresh();
        }}
      >
        Save memory
      </button>
      {items
        .filter((i) => i.body.toLowerCase().includes(query.toLowerCase()))
        .map((i) => (
          <article key={i.id}>
            <pre>{i.body}</pre>
            <button
              onClick={async () => {
                await execute(
                  { tool: "delete_memory", id: i.id, root, path: "." },
                  () => {},
                );
                await refresh();
              }}
            >
              Delete
            </button>
          </article>
        ))}
      {!items.length && <p>No memories yet.</p>}
    </>
  );
}
