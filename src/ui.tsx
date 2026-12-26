import { scope } from "./core/agent";
import React, { useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { createPatch } from "diff";
import { Check, Copy, X, Sparkles, ArrowUp } from "lucide-react";
import Markdown from "react-markdown";
import highlight from "rehype-highlight";
import { type Action, gate } from "./core/agent";
export const native = isTauri();
export async function control<T = unknown>(
  op: string,
  data: unknown = null,
): Promise<T> {
  if (!native)
    throw Error("Open GeminiX Desktop to access the native workspace.");
  return invoke<T>("control", { op, data });
}
export async function execute(action: Action, append: (line: string) => void) {
  const channel = new Channel<string>();
  channel.onmessage = append;
  return invoke<string>("execute", { action, channel });
}
export const permissions = {
  memory: "Project memory",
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
  autoRead?: boolean;
  shortcut?: string;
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
  const a = pending.action;
  const [note, setNote] = useState("");
  const trust = scope(a);
  return (
    <section className="approval">
      <small>AWAITING APPROVAL</small>
      <h3>
        {a.tool} · {a.path}
      </h3>
      <code>{a.root}</code>
      {a.command && (
        <>
          <pre>{a.command}</pre>
          <p>
            Build scripts run with your OS privileges. Only run trusted
            projects.
          </p>
        </>
      )}
      {a.diff !== undefined ? (
        <pre>
          {a.diff.split("\n").map((line, i) => (
            <div
              key={i}
              className={
                line.startsWith("+")
                  ? "plus"
                  : line.startsWith("-")
                    ? "minus"
                    : ""
              }
            >
              {line}
            </div>
          ))}
        </pre>
      ) : (
        !a.command && <pre>{JSON.stringify(a, null, 2)}</pre>
      )}
      <input
        value={note}
        placeholder="Optional denial feedback"
        onChange={(e) => setNote(e.target.value)}
      />
      {trust && (
        <p>
          Session scope:{" "}
          {a.command
            ? "this exact command in this folder"
            : a.diff
              ? "edits to this path"
              : "reads in this workspace"}
        </p>
      )}
      <div className="row">
        <button className="primary" onClick={() => pending.decide(a)}>
          Approve Once
        </button>
        {trust && (
          <button onClick={() => pending.decide({ ...a, session: true })}>
            Approve for Session
          </button>
        )}
        <button
          onClick={() => {
            pending.note = note;
            pending.decide(null);
          }}
        >
          Deny
        </button>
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
  const [error, setError] = useState("");
  function submit(value: string) {
    void invoke("submit", { text: value }).catch(() =>
      setError("Unable to open workspace"),
    );
    set("");
  }
  return (
    <div className="quick">
      <Sparkles />
      <input
        autoFocus
        placeholder={error || "Ask GeminiX..."}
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
