import React, { useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { createPatch } from "diff";
import { Check, Copy, X, Sparkles, ArrowUp } from "lucide-react";
import Markdown from "react-markdown";
import highlight from "rehype-highlight";
import { type Action, gate } from "./core/agent";
export const native = isTauri();
const memory: Record<string, unknown> = { audit: [] };
export async function control<T = unknown>(
  op: string,
  data: unknown = null,
): Promise<T> {
  if (native) return invoke<T>("control", { op, data });
  if (op === "load") return { roots: [], ...memory } as T;
  if (op === "audit") return memory.audit as T;
  if (op === "decision")
    (memory.audit as unknown[]).unshift({
      ...(data as object),
      utc: new Date().toISOString(),
    });
  else memory[op] = data;
  return undefined as T;
}
export async function execute(action: Action, append: (line: string) => void) {
  const channel = new Channel<string>();
  channel.onmessage = append;
  return invoke<string>("execute", { action, channel });
}
export const permissions = {
  files: "Read & search files",
  writes: "Create, patch & move",
  terminal: "Terminal",
  clipboard: "Clipboard",
  screen: "Capture screen",
  launch: "Open links & files",
  mcp: "External MCP",
  bridge: "Mobile bridge",
};
export type Settings = Partial<Record<keyof typeof permissions, boolean>> & {
  accepted?: boolean;
  demo?: boolean;
  timeout?: number;
  deny?: string;
  model?: string;
};
export function Choices({
  value,
  onChange,
}: {
  value: Settings;
  onChange: (v: Settings) => void;
}) {
  return (
    <div className="choices">
      {Object.entries(permissions).map(([k, label]) => (
        <label key={k}>
          <input
            type="checkbox"
            checked={!!value[k as keyof Settings]}
            onChange={(e) => onChange({ ...value, [k]: e.target.checked })}
          />
          {label}
        </label>
      ))}
    </div>
  );
}
export function Approval({ pending }: { pending: ReturnType<typeof gate> }) {
  const [editing, edit] = useState(false),
    [a, set] = useState(pending.action);
  const diff =
    a.tool === "create"
      ? createPatch(a.path, "", a.content ?? "")
      : a.tool === "move"
        ? "- " + a.path + "\n+ " + a.to
        : a.content;
  return (
    <section className="approval">
      <small>AWAITING APPROVAL</small>
      <h3>
        {a.tool} · {a.path}
      </h3>
      <code>{a.root}</code>
      {editing ? (
        Object.entries(a).map(
          ([k, v]) =>
            k !== "tool" &&
            k !== "root" && (
              <label className="field" key={k}>
                {k}
                <textarea
                  rows={k === "content" ? 6 : 1}
                  value={v}
                  onChange={(e) => set({ ...a, [k]: e.target.value })}
                />
              </label>
            ),
        )
      ) : (
        <>
          <pre>
            {[a.server, a.method, a.url, a.shell, a.command]
              .filter(Boolean)
              .join(" ")}
          </pre>
          {diff && (
            <pre>
              {diff.split("\n").map((x, i) => (
                <div
                  key={i}
                  className={
                    x.startsWith("+")
                      ? "plus"
                      : x.startsWith("-")
                        ? "minus"
                        : ""
                  }
                >
                  {x}
                </div>
              ))}
            </pre>
          )}
        </>
      )}
      <div className="row">
        <button className="primary" onClick={() => pending.decide(a)}>
          <Check />
          Approve
        </button>
        <button onClick={() => edit(!editing)}>
          {editing ? "Preview" : "Edit parameters"}
        </button>
        <button onClick={() => pending.decide(null)}>Cancel</button>
      </div>
    </section>
  );
}
async function copyCode(content: string) {
  if (native)
    await execute({ tool: "copy", path: ".", root: "", content }, () => {});
  else await navigator.clipboard.writeText(content);
}
export function Message({ text }: { text: string }) {
  return (
    <Markdown
      rehypePlugins={[highlight]}
      skipHtml
      components={{
        img: () => null,
        a: ({ children }) => <span>{children}</span>,
        pre: ({ children }) => (
          <pre>
            <button
              aria-label="Copy code"
              onClick={(e) =>
                void copyCode(
                  e.currentTarget.parentElement?.querySelector("code")
                    ?.textContent ?? "",
                )
              }
            >
              <Copy />
            </button>
            {children}
          </pre>
        ),
      }}
    >
      {text}
    </Markdown>
  );
}
export function Quick() {
  const [text, set] = useState("");
  function submit(value: string) {
    void invoke("submit", { text: value });
    set("");
  }
  return (
    <div className="quick">
      <Sparkles />
      <input
        autoFocus
        placeholder="Ask GeminiX..."
        value={text}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit(text);
          if (e.key === "Escape") submit("");
        }}
      />
      <button aria-label="Send to workspace" onClick={() => submit(text)}>
        <ArrowUp />
      </button>
      <button aria-label="Close" onClick={() => submit("")}>
        <X />
      </button>
    </div>
  );
}
export function Aura() {
  return (
    <svg viewBox="0 0 360 132" className="aura" aria-hidden>
      <defs>
        <linearGradient id="waves">
          <stop stopColor="#38bdf8" stopOpacity="0" />
          <stop offset=".32" stopColor="#38bdf8" />
          <stop offset=".68" stopColor="#9686ff" />
          <stop offset="1" stopColor="#818cf8" stopOpacity="0" />
        </linearGradient>
      </defs>
      {Array.from({ length: 32 }, (_, i) => (
        <path
          key={i}
          d={`M0 67 C85 ${60 - i}, 104 ${-40 + i * 5},180 66 S270 ${165 - i * 5},360 67`}
          stroke="url(#waves)"
          strokeWidth=".7"
          opacity=".62"
          fill="none"
        />
      ))}
      <path
        d="M180 24Q184 62 217 66Q184 70 180 108Q176 70 143 66Q176 62 180 24"
        fill="white"
      />
    </svg>
  );
}
