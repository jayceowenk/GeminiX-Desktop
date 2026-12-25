import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import {
  SquareTerminal,
  Layers,
  FolderOpen,
  Smartphone,
  ScrollText,
  Settings2,
  PanelRight,
  Plus,
  ImagePlus,
  Camera,
  Clipboard,
  ArrowUp,
  ChevronDown,
  X,
  FileCode2,
  GitBranch,
  ShieldCheck,
  ArrowUpRight,
  Orbit,
} from "lucide-react";
import { runBook, starters, type Book } from "./features/playbooks";
import { demo, live, gate, type ImageData, type Action } from "./core/agent";
import {
  Quick,
  Approval,
  Message,
  control,
  native,
  execute,
  Aura,
  type Settings,
} from "./ui";
import { Preferences, Audit, Books, Bridge } from "./panels";
import "highlight.js/styles/github-dark.css";
import "./style.css";
type Turn = { prompt: string; text: string; trace: string[] };
type Snapshot = {
  settings?: Settings;
  history?: Turn[];
  books?: Book[];
  runs?: string[];
  roots: string[];
  hasKey?: boolean;
};
const nav = [
  "Command",
  "Playbooks",
  "Workspaces",
  "Mobile Bridge & MCP",
  "Audit Log",
  "Settings",
];
const icons = [
  SquareTerminal,
  Layers,
  FolderOpen,
  Smartphone,
  ScrollText,
  Settings2,
];
const suggestions = ["Brief this project", "Propose a patch", "Review git log"];
export function App() {
  const [shellRunning, setShellRunning] = useState(false);
  const [page, go] = useState(0),
    [ready, loaded] = useState(false),
    [cfg, configure] = useState<Settings>({}),
    [key, setKey] = useState(false);
  const [history, update] = useState<Turn[]>([]),
    [roots, setRoots] = useState<string[]>([]),
    [root, select] = useState(""),
    [books, setBooks] = useState(starters),
    [runs, setRuns] = useState<string[]>([]);
  const [draft, type] = useState(""),
    [image, attach] = useState<ImageData>(),
    [busy, setBusy] = useState(false),
    [error, warn] = useState(""),
    [pending, ask] = useState<ReturnType<typeof gate>>(),
    [preview, show] = useState(""),
    [drawer, open] = useState(false),
    [uri, setUri] = useState(""),
    [servers, register] = useState<string[]>([]),
    [book, choose] = useState<Book>(),
    [selected, include] = useState<string[]>([]);
  const end = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  const sandbox = !key || !!cfg.demo;
  async function load() {
    warn("");
    const v = await control<Snapshot>("load");
    configure(v.settings ?? {});
    setKey(!!v.hasKey);
    update(v.history ?? []);
    setRoots(v.roots);
    select(v.roots[0] ?? "");
    setBooks(v.books ?? starters);
    setRuns(v.runs ?? []);
    loaded(true);
  }
  useEffect(() => {
    function failed(e: PromiseRejectionEvent) {
      warn(String(e.reason));
    }
    window.addEventListener("unhandledrejection", failed);
    void load();
    const sub = native
      ? listen<string>("prompt", (e) => {
          go(0);
          type(e.payload);
        })
      : undefined;
    return () => {
      window.removeEventListener("unhandledrejection", failed);
      void sub?.then((f) => f());
    };
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [history, pending, busy]);
  async function add() {
    const next = await control<string[]>("add");
    setRoots(next);
    select(next.at(-1) ?? "");
  }
  function file(f?: File) {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 8e6) {
      warn("Choose a PNG, JPEG or WebP under 8 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      attach({ mimeType: f.type, data: String(reader.result).split(",")[1]! });
    reader.readAsDataURL(f);
  }
  async function local(tool: string) {
    const output = await execute(
      {
        tool,
        root,
        path: ".",
        content: tool === "copy" ? history.at(-1)?.text : undefined,
      },
      () => {},
    );
    if (tool === "screen") attach({ mimeType: "image/png", data: output });
    if (tool === "clipboard") type(output);
  }
  async function submit(prompt = draft, external?: string) {
    if (busy || (!prompt.trim() && !book && !image)) return;
    if (book?.title === starters[3]?.title && !image && !sandbox) {
      warn("Attach a screenshot before running this playbook.");
      return;
    }
    go(0);
    setBusy(true);
    warn("");
    type("");
    show("");
    open(false);
    const turn: Turn = {
      prompt:
        [book?.title, prompt].filter(Boolean).join(" · ") || "Inspect image",
      text: "",
      trace: [],
    };
    const refresh = () => update([...history, { ...turn }]);
    const trace = (x: string) => {
      turn.trace.push(x);
      refresh();
    };
    const write = (x: string) => {
      turn.text += x;
      refresh();
    };
    refresh();
    let status = "Completed";
    async function call(action: Action) {
      const start = Date.now();
      trace(action.tool + " " + (action.command ?? action.path));
      if (!sandbox || !["list", "read", "search"].includes(action.tool)) {
        const g = gate(action);
        ask(g);
        const result = await g.result;
        ask(undefined);
        if (!result) {
          await control("decision", { ...action, decision: "cancelled" });
          throw Error("Action cancelled");
        }
        action = result;
      }
      show(action.content ?? action.command ?? "");
      if (action.command || action.content) open(true);
      let output: string;
      if (sandbox) {
        await new Promise((r) => setTimeout(r, 350));
        output =
          action.tool === "shell"
            ? "7813a22 Add approval cards\n138fc58 Fix preview focus\nExit 0"
            : action.tool === "list"
              ? "src/\npackage.json\nREADME.md"
              : action.tool === "read"
                ? '{"name":"starlight","dependencies":{"react":"19"}}'
                : action.tool === "external"
                  ? '[{"name":"sample_lookup"}]'
                  : "Simulation complete";
        await control("decision", {
          ...action,
          decision: "simulated",
          ms: Date.now() - start,
          target: action.path,
        });
      } else {
        setShellRunning(action.tool === "shell");
        try {
          output = await execute(action, (line) =>
            show((x) => x + "\n" + line),
          );
        } finally {
          setShellRunning(false);
        }
      }
      show((action.content ?? action.command ?? "") + "\n" + output);
      return output;
    }
    try {
      const step = async (p: string, i: number) => {
        if (book) {
          trace("Step " + (i + 1) + " of " + book.steps.length);
          write("### Step " + (i + 1) + "\n");
        }
        const before = turn.text.length;
        if (sandbox) await demo(p, { call, write });
        else
          await live(
            await control<string>("key"),
            cfg.model || "gemini-2.5-flash",
            [...new Set([root, ...selected])].filter(Boolean),
            history.slice(-5).flatMap((t) => [
              { role: "user", parts: [{ text: t.prompt }] },
              { role: "model", parts: [{ text: t.text }] },
            ]),
            p,
            image,
            { call, write },
            servers,
          );
        write("\n\n");
        return turn.text.slice(before);
      };
      if (external) {
        const schema = await call({
          tool: "external",
          root,
          path: ".",
          server: external,
          method: "",
          content: "{}",
        });
        if (!sandbox) register([...servers, external + "\n" + schema]);
        write(
          (sandbox ? "Simulated discovery" : "Registered tools") +
            "\n\n```json\n" +
            schema +
            "\n```",
        );
      } else if (book)
        await runBook(book, (p, i) => step(p + "\nUser context: " + prompt, i));
      else await step(prompt || "Inspect this image", 0);
      attach(undefined);
      choose(undefined);
    } catch (e) {
      status = "Stopped";
      warn(String(e));
      write("\n\n*Stopped before completion.*");
      type(prompt);
    } finally {
      setBusy(false);
      void control("history", [...history, turn]);
      if (book) {
        const next = [
          new Date().toISOString() + " · " + book.title + " · " + status,
          ...runs,
        ];
        setRuns(next);
        void control("runs", next);
      }
    }
  }
  const alert = error && (
    <div role="alert">
      {error}
      <button aria-label="Dismiss" onClick={() => warn("")}>
        <X />
      </button>
    </div>
  );
  const prefs = (
    <Preferences
      cfg={cfg}
      hasKey={key}
      setKey={setKey}
      save={async (v) => {
        if (uri && !v.bridge) {
          await control("stop");
          setUri("");
        }
        await control("settings", v);
        configure(v);
      }}
    />
  );
  if (!ready)
    return (
      <main className="welcome">
        {alert || "Opening workspace..."}
        {error && <button onClick={() => void load()}>Retry</button>}
      </main>
    );
  if (!cfg.accepted)
    return (
      <main className="welcome">
        {alert}
        {prefs}
      </main>
    );
  return (
    <div className="flex h-screen overflow-hidden">
      <aside>
        <div className="brand">
          <img src="/mark.svg" />
          Gemini<span>X</span>
        </div>
        <button
          className="new"
          disabled={busy}
          onClick={() => {
            update([]);
            void control("history", []);
            go(0);
            type("");
            choose(undefined);
            attach(undefined);
            show("");
            open(false);
          }}
        >
          <Plus />
          New chat
        </button>
        <small>WORKSPACE</small>
        {nav.map((x, i) => {
          const Icon = icons[i]!;
          return (
            <button
              key={x}
              className={page === i ? "active" : ""}
              disabled={busy && i !== 0}
              onClick={() => go(i)}
            >
              <Icon />
              {x}
            </button>
          );
        })}
        <div className="grow" />
        <div className="status">
          <i />
          {sandbox ? "Sandbox mode" : "Gemini live"}
          <p>{uri ? "Bridge online" : "Bridge offline"}</p>
        </div>
      </aside>
      <main className="flex flex-col flex-1 min-w-0">
        <header>
          <span>{nav[page]}</span>
          <div className="grow" />
          {roots.length ? (
            <select
              disabled={busy || !!uri}
              aria-label="Active workspace"
              value={root}
              onChange={(e) => select(e.target.value)}
            >
              {roots.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          ) : (
            <button disabled={busy} onClick={() => go(2)}>
              <FolderOpen />
              Select workspace
              <ChevronDown />
            </button>
          )}
          <button aria-label="Toggle preview" onClick={() => open(!drawer)}>
            <PanelRight />
          </button>
        </header>
        {alert}
        <div className="flex flex-1 min-h-0">
          {page === 0 ? (
            <section
              className="flex flex-1 flex-col min-w-0"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                file(e.dataTransfer.files[0]);
              }}
            >
              <div className="scroll flex-1">
                {!history.length ? (
                  <div className="hero">
                    <Aura />
                    <h1>
                      What can I <span>help with?</span>
                    </h1>
                    <p>
                      {sandbox
                        ? "Explore the sample project safely. Your files stay untouched."
                        : "Ask about your workspace or plan a change."}
                    </p>
                    <div className="cards">
                      {suggestions.map((x, i) => {
                        const Icon = [Layers, FileCode2, GitBranch][i]!;
                        return (
                          <button key={x} onClick={() => void submit(x)}>
                            <Icon />
                            <ArrowUpRight />
                            {x}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="thread">
                    {history.map((t, i) => (
                      <div key={i}>
                        <div className="user">{t.prompt}</div>
                        <div className="assistant">
                          <img src="/mark.svg" />
                          GeminiX
                        </div>
                        {!!t.trace.length && (
                          <details
                            className={
                              busy && i === history.length - 1 ? "pulse" : ""
                            }
                          >
                            <summary>{t.trace.at(-1)}</summary>
                            {t.trace.map((line, j) => (
                              <div key={j}>{line}</div>
                            ))}
                          </details>
                        )}
                        <div className="markdown">
                          <Message text={t.text} />
                        </div>
                      </div>
                    ))}
                    {busy && !pending && (
                      <p role="status" className="pulse">
                        Working...
                      </p>
                    )}
                    {pending && <Approval pending={pending} />}
                    <div ref={end} />
                  </div>
                )}
              </div>
              <div className="composer">
                {book && (
                  <button onClick={() => choose(undefined)}>
                    {book.title}
                    <X />
                  </button>
                )}
                {image && (
                  <button
                    aria-label="Remove image"
                    onClick={() => attach(undefined)}
                  >
                    <img
                      className="h-12"
                      src={"data:" + image.mimeType + ";base64," + image.data}
                    />
                    <X />
                  </button>
                )}
                <textarea
                  disabled={busy}
                  aria-label="Prompt"
                  placeholder={
                    book
                      ? "Add context or press Enter to run..."
                      : "Ask GeminiX, or drop an image here..."
                  }
                  value={draft}
                  onChange={(e) => type(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                />
                <div className="row">
                  <input
                    type="file"
                    hidden
                    ref={input}
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => file(e.target.files?.[0])}
                  />
                  <button
                    aria-label="Attach image"
                    onClick={() => input.current?.click()}
                  >
                    <ImagePlus />
                  </button>
                  {native && (
                    <>
                      <button
                        aria-label="Take screenshot"
                        onClick={() => void local("screen")}
                      >
                        <Camera />
                      </button>
                      <button
                        aria-label="Read clipboard"
                        onClick={() => void local("clipboard")}
                      >
                        <Clipboard />
                      </button>
                      {history.length > 0 && (
                        <button onClick={() => void local("copy")}>
                          Copy answer
                        </button>
                      )}
                    </>
                  )}
                  <div className="grow" />
                  <small>
                    <Orbit />
                    {sandbox ? "Sandbox" : cfg.model || "Gemini"}
                  </small>
                  {shellRunning ? (
                    <button onClick={() => void invoke("cancel")}>
                      Stop shell
                    </button>
                  ) : (
                    <button
                      className="send"
                      aria-label="Send"
                      disabled={busy || (!draft.trim() && !image && !book)}
                      onClick={() => void submit()}
                    >
                      <ArrowUp />
                    </button>
                  )}
                </div>
              </div>
              <footer>
                <ShieldCheck />
                Changes require your approval
              </footer>
            </section>
          ) : (
            <section className="scroll flex-1">
              <div className="thread">
                {page === 1 && (
                  <Books
                    books={books}
                    runs={runs}
                    save={(v) => {
                      setBooks(v);
                      void control("books", v);
                    }}
                    start={(b) => {
                      choose(b);
                      go(0);
                    }}
                  />
                )}
                {page === 2 && (
                  <>
                    <h2>Workspaces</h2>
                    <p>
                      Choose trusted folders. Check additional repositories for
                      multi-project summaries.
                    </p>
                    {native ? (
                      <button
                        className="primary"
                        disabled={!!uri}
                        onClick={() => void add()}
                      >
                        <Plus />
                        Approve folder
                      </button>
                    ) : (
                      <p>Open the desktop build to approve local folders.</p>
                    )}
                    {roots.map((x) => (
                      <article key={x}>
                        <label>
                          <input
                            type="checkbox"
                            checked={selected.includes(x)}
                            onChange={() =>
                              include(
                                selected.includes(x)
                                  ? selected.filter((y) => y !== x)
                                  : [...selected, x],
                              )
                            }
                          />
                          {x}
                        </label>
                        <button
                          disabled={!!uri}
                          onClick={async () => {
                            const next = await control<string[]>("remove", x);
                            setRoots(next);
                            select(next[0] ?? "");
                            include([]);
                          }}
                        >
                          Revoke
                        </button>
                      </article>
                    ))}
                  </>
                )}
                {page === 3 && (
                  <Bridge
                    root={root}
                    uri={uri}
                    setUri={setUri}
                    servers={servers}
                    register={(x) => void submit("Discover MCP tools", x)}
                  />
                )}
                {page === 4 && <Audit />}
                {page === 5 && prefs}
              </div>
            </section>
          )}
          {drawer && (
            <section className="drawer">
              <div className="row spread">
                <h3>Tool preview</h3>
                <button aria-label="Close preview" onClick={() => open(false)}>
                  <X />
                </button>
              </div>
              <pre>{preview || "Run a tool to inspect its output."}</pre>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
if (document.getElementById("root"))
  createRoot(document.getElementById("root")!).render(
    location.search === "?quick" ? <Quick /> : <App />,
  );
