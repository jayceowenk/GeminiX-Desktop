import { TOKEN_INFO } from "./config/pricing";
import { Commerce, Promo } from "./features/billing/Billing";
import {
  useAccount,
  relayBase,
  relayCredential,
  refreshInfo,
} from "./features/billing/account";
import type { Profile, Server } from "./core/agent/mcp";
import { context } from "./core/context";
import { Memory } from "./Memory";
import { credential } from "./core/vault";
import { useEffect, useState, useRef } from "react";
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
  Wallet,
  ArrowUpRight,
  Orbit,
} from "lucide-react";
import { runBook, starters, type Book } from "./features/playbooks";
import {
  scope,
  type ToolEvent,
  Limit,
  explain,
  readOnly,
  live,
  gate,
  type ImageData,
  type Action,
} from "./core/agent";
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
type Turn = {
  events?: ToolEvent[];
  edits?: {
    id: string;
    path: string;
    root: string;
    diff: string;
    undone?: boolean;
  }[];
  thoughts?: string;
  prompt: string;
  text: string;
  trace: string[];
};
type Snapshot = {
  shortcutFailed?: boolean;
  settings?: Settings;
  history?: Turn[];
  books?: Book[];
  runs?: string[];
  roots: string[];
  active?: string;
  locked?: boolean;
  hasKey?: boolean;
};
const nav = [
  "Command",
  "Playbooks",
  "Workspaces",
  "Mobile Bridge & MCP",
  "Audit Log",
  "Settings",
  "Memory",
  "Account",
  "Billing",
];
const icons = [
  SquareTerminal,
  Layers,
  FolderOpen,
  Smartphone,
  ScrollText,
  Settings2,
  Layers,
  ShieldCheck,
  Wallet,
];
const suggestions = ["Brief this project", "Propose a patch", "Review git log"];
export function App() {
  const account = useAccount();
  type Thread = { id: string; title: string };
  const [threads, setThreads] = useState<Thread[]>([]),
    [thread, chooseThread] = useState(() => crypto.randomUUID() as string);
  async function persist(turns: Turn[]) {
    const list = await control<Thread[]>("save_thread", {
      root,
      id: thread,
      title: turns[0]?.prompt.slice(0, 64) ?? "Untitled",
      turns,
    });
    setThreads(list);
  }
  async function switchThread(value: string, id?: string) {
    const turns = id
      ? await control<Turn[]>("thread", { root: value, id })
      : [];
    chooseThread(id ?? crypto.randomUUID());
    update(turns);
    grants.current.clear();
    setResume(undefined);
    show("");
    open(false);
    type("");
    choose(undefined);
    attach(undefined);
  }
  const grants = useRef(new Set<string>());
  const abort = useRef<AbortController | null>(null);
  const [locked, setLocked] = useState(false),
    [resume, setResume] = useState<Limit>();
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
    [servers, register] = useState<Server[]>([]),
    [book, choose] = useState<Book>();
  const end = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  async function activate(value: string) {
    await control("active", value);
    grants.current.clear();
    select(value);
    const list = await control<Thread[]>("threads", { root: value });
    setThreads(list);
    await switchThread(value, list[0]?.id);
    setResume(undefined);
    show("");
    open(false);
  }
  function cancel() {
    abort.current?.abort();
    pending?.decide(null);
    void invoke("cancel");
  }

  async function load() {
    warn("");
    const v = await control<Snapshot>("load");
    if (v.shortcutFailed)
      warn(
        "Spotlight shortcut unavailable. Choose a different shortcut in Settings. You can still open GeminiX from the tray.",
      );
    configure(v.settings ?? {});
    setKey(!!v.hasKey);

    setRoots(v.roots);
    setLocked(!!v.locked);
    await activate(
      v.active && v.roots.includes(v.active) ? v.active : (v.roots[0] ?? ""),
    );
    setBooks(v.books ?? starters);
    setRuns(v.runs ?? []);
    loaded(true);
  }
  useEffect(() => {
    function failed(e: PromiseRejectionEvent) {
      e.preventDefault();
      warn(String(e.reason));
    }
    window.addEventListener("unhandledrejection", failed);
    void load().catch((e) => warn(String(e)));
    const sub = native
      ? listen<string>("prompt", (e) => {
          go(0);
          type((d) => (d ? d + "\n" + e.payload : e.payload));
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
    const next = await control<{ selected?: string; roots: string[] }>("add");
    setRoots(next.roots);
    if (next.selected) await activate(next.selected);
  }
  function file(f?: File) {
    if (!f || busy || capturing) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 8e6) {
      warn("Choose a PNG, JPEG or WebP under 8 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      attach({ mimeType: f.type, data: String(reader.result).split(",")[1]! });
    reader.readAsDataURL(f);
  }
  const [capturing, capture] = useState(false);
  async function local(tool: string, window = false) {
    try {
      if (tool === "screen") {
        capture(true);
        warn("");
      }
      const output = await execute(
        {
          tool,
          root,
          path: ".",
          window,
          content: tool === "copy" ? history.at(-1)?.text : undefined,
        },
        () => {},
      );
      if (tool === "screen") attach({ mimeType: "image/png", data: output });
      if (tool === "clipboard") type(output);
    } catch (e) {
      warn(
        String(e) +
          (tool === "screen"
            ? " Enable Capture screen in Settings. On macOS allow Screen Recording, on Linux allow the screenshot portal. On Windows keep the window visible on your primary display."
            : ""),
      );
    } finally {
      if (tool === "screen") capture(false);
    }
  }
  async function submit(
    prompt = draft,
    external?: Profile,
    continuation?: Limit,
  ) {
    if (
      abort.current ||
      busy ||
      capturing ||
      (!prompt.trim() && !book && !image)
    )
      return;
    if (!key && !account.relay && !external) {
      go(5);
      type(prompt);
      return;
    }
    if (!external && book?.title === starters[3]?.title && !image) {
      warn("Attach a screenshot before running this playbook.");
      return;
    }
    go(0);
    const relayKey = relayCredential();
    const controller = new AbortController();
    abort.current = controller;
    const signal = controller.signal;
    setResume(undefined);
    setBusy(true);
    warn("");
    if (!external) type("");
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
      const emit = (kind: ToolEvent["kind"], detail: string) => {
        (turn.events ??= []).push({
          kind,
          tool: action.tool,
          time: Date.now(),
          detail,
        });
        refresh();
      };
      signal.throwIfAborted();
      trace(action.tool + " " + (action.command ?? action.path));
      emit(
        "started",
        action.server ? [action.server, action.method].join("/") : action.path,
      );
      try {
        if (["write_file", "apply_patch", "move"].includes(action.tool)) {
          const preview = await control<{ diff: string; proof: string }>(
            "preview",
            action,
          );
          action = { ...action, ...preview };
        }
        signal.throwIfAborted();
        const grant = scope(action);
        if (
          !(cfg.autoRead && readOnly.has(action.tool)) &&
          !grants.current.has(grant)
        ) {
          emit("awaiting_approval", action.command ?? action.path);
          const g = gate(action);
          ask(g);
          const result = await g.result;
          ask(undefined);
          if (signal.aborted)
            await control("decision", { ...action, decision: "cancelled" });
          signal.throwIfAborted();
          if (!result) {
            await control("decision", { ...action, decision: "denied" });
            throw Error("Denied by user: " + g.note);
          }
          action = result;
          if (grant && result.session) grants.current.add(grant);
        }
        const previewText =
          action.diff ?? action.command ?? action.content ?? "";
        show(previewText);
        if (previewText) open(true);
        if (action.tool === "run_command") open(true);
        const output = await execute({ ...action, reviewed: true }, (line) => {
          emit(line.startsWith("stderr:") ? "stderr" : "stdout", line);
          show((x) => x + line);
        });
        if (action.diff !== undefined) {
          const { undo } = JSON.parse(output) as { undo: string };
          (turn.edits ??= []).push({
            path: action.path,
            root: action.root,
            id: undo,
            diff: action.diff,
          });
        }
        signal.throwIfAborted();
        emit("completed", external ? "Connected" : output.slice(-300));
        trace("Completed " + action.tool);
        show(previewText + "\n" + output);
        return output;
      } catch (e) {
        emit(
          signal.aborted || String(e).includes("Denied")
            ? "cancelled"
            : "failed",
          String(e),
        );
        throw e;
      }
    }
    try {
      const step = async (p: string, i: number) => {
        if (book) {
          trace("Step " + (i + 1) + " of " + book.steps.length);
          write("### Step " + (i + 1) + "\n");
        }
        const before = turn.text.length;
        await live(
          relayKey ?? (await credential()),
          cfg.model || "gemini-3.8-flash",
          root,
          context(history),
          p,
          image,
          {
            call,
            write,
            signal,
            memories:
              cfg.memory && root
                ? await control("suggest", { root, query: p })
                : [],
            parallel: cfg.autoRead,
            thought: (v) => {
              turn.thoughts = (turn.thoughts ?? "") + v;
              refresh();
            },
            retry: (ms) => trace("Rate limit, retry in " + ms / 1000 + "s"),
          },
          cfg.mcp ? servers : [],
          continuation?.contents,
          relayKey ? relayBase : undefined,
        );
        write("\n\n");
        return turn.text.slice(before);
      };
      if (external) {
        register((prev) => prev.filter((p) => p.name !== external.name));
        const schema = await call({
          tool: "external",
          root,
          path: ".",
          server: external.name,
          endpoint: external.endpoint,
          args: external.args,
          method: "",
          content: "{}",
        });
        register((prev) => [
          ...prev.filter((p) => p.name !== external.name),
          { ...external, tools: JSON.parse(schema) },
        ]);
        write(
          "Connected to " +
            external.name +
            ". Inspect discovered tools in Mobile Bridge & MCP.",
        );
      } else if (book)
        await runBook(book, (p, i) => step(p + "\nUser context: " + prompt, i));
      else await step(prompt || "Inspect this image", 0);
      if (!external) {
        attach(undefined);
        choose(undefined);
      }
    } catch (e) {
      status = "Stopped";
      if (e instanceof Limit) setResume(e);
      warn(
        signal.aborted ? "Stopped by user" : external ? String(e) : explain(e),
      );
      write("\n\n*Stopped before completion.*");
      if (!external) type(prompt);
    } finally {
      abort.current = null;
      if (relayKey) void refreshInfo().catch(() => {});

      try {
        await persist([...history, turn]);
      } catch (e) {
        warn("Could not save chat. " + String(e));
      } finally {
        setBusy(false);
      }
      if (book && !external) {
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
      locked={locked}
      workspace={
        <button disabled={!!uri} onClick={() => void add()}>
          Choose workspace
        </button>
      }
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
        if (!v.mcp) register([]);
        grants.current.clear();
        warn("");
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
          disabled={busy || capturing}
          onClick={() => {
            grants.current.clear();
            setResume(undefined);
            update([]);
            void switchThread(root);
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
        {threads.length > 0 && (
          <select
            aria-label="Chat history"
            disabled={busy || capturing}
            value={thread}
            onChange={(e) => void switchThread(root, e.target.value)}
          >
            <option disabled value={thread}>
              {threads.find((t) => t.id === thread)?.title || "Chat history"}
            </option>
            {threads
              .filter((t) => t.id !== thread)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
          </select>
        )}
        <small>WORKSPACE</small>
        {nav.slice(0, 7).map((x, i) => {
          const Icon = icons[i]!;
          return (
            <button
              key={x}
              className={page === i ? "active" : ""}
              disabled={(busy || capturing) && i !== 0}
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
          {account.relay
            ? "Private Relay"
            : key
              ? "Gemini live"
              : "Setup required"}
          <p>{uri ? "Bridge online" : "Bridge offline"}</p>
        </div>
      </aside>
      <main className="flex flex-col flex-1 min-w-0">
        <header>
          <span>{nav[page]}</span>
          <button disabled={busy || capturing} onClick={() => go(7)}>
            <ShieldCheck />
            Account
          </button>
          <button
            disabled={busy || capturing}
            title={TOKEN_INFO}
            onClick={() => go(8)}
          >
            <Wallet />
            {account.info
              ? account.info.wallet.totalBalance.toLocaleString("en-US") +
                " tokens"
              : "Billing"}
          </button>
          <div className="grow" />
          {roots.length ? (
            <select
              disabled={busy || capturing || !!uri}
              aria-label="Active workspace"
              value={root}
              onChange={(e) => void activate(e.target.value)}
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
        {!busy && page === 0 && <Promo open={() => go(8)} />}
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
                      {key || account.relay
                        ? "Ask about your workspace or plan a change."
                        : "Add your Gemini key in Settings to begin."}{" "}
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
                          <img alt="" src="/mark.svg" />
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
                        {t.thoughts && (
                          <details>
                            <summary>Thinking summary</summary>
                            {t.thoughts}
                          </details>
                        )}
                        <div className="markdown">
                          <Message text={t.text} />
                          {t.events?.length ? (
                            <details>
                              <summary>Tool timeline</summary>
                              {t.events.map((e, j) => (
                                <pre key={j}>
                                  {new Date(e.time).toLocaleTimeString()} ·{" "}
                                  {e.tool} · {e.kind}
                                  {"\n"}
                                  {e.detail}
                                </pre>
                              ))}
                            </details>
                          ) : null}
                          {t.edits?.map((edit) => (
                            <details key={edit.id}>
                              <summary>{edit.path}</summary>
                              <pre>{edit.diff}</pre>
                              <button
                                disabled={
                                  busy || edit.undone || root !== edit.root
                                }
                                onClick={async () => {
                                  await execute(
                                    {
                                      tool: "undo",
                                      id: edit.id,
                                      path: edit.path,
                                      root,
                                    },
                                    () => {},
                                  );
                                  edit.undone = true;
                                  update([...history]);
                                  await persist(history);
                                }}
                              >
                                {edit.undone ? "Reverted" : "Undo"}
                              </button>
                            </details>
                          ))}
                        </div>
                      </div>
                    ))}
                    {busy && !pending && (
                      <p role="status" className="pulse">
                        Working...
                      </p>
                    )}
                    {resume && (
                      <button
                        onClick={() =>
                          void submit("Continue", undefined, resume)
                        }
                      >
                        Continue
                      </button>
                    )}{" "}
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
                {capturing && (
                  <p>
                    Choose the window or switch to it within three seconds on
                    Windows. Review the result before sending.
                  </p>
                )}
                {image && (
                  <button
                    aria-label="Remove image"
                    onClick={() => attach(undefined)}
                  >
                    <img
                      alt="Attached image preview"
                      className="max-h-36 max-w-full"
                      src={"data:" + image.mimeType + ";base64," + image.data}
                    />
                    <X />
                  </button>
                )}
                <textarea
                  disabled={busy}
                  onPaste={(e) => {
                    const f = e.clipboardData.files[0];
                    if (f) {
                      e.preventDefault();
                      file(f);
                    }
                  }}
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
                        disabled={busy || capturing}
                        onClick={() => void local("screen")}
                      >
                        <Camera />
                        Attach Screen
                      </button>
                      <button
                        disabled={busy || capturing}
                        title="On Windows, switch to the desired window within three seconds after approval. Overlapping content may appear."
                        onClick={() => void local("screen", true)}
                      >
                        Active Window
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
                    {account.relay
                      ? "Private Relay"
                      : key
                        ? cfg.model || "Gemini"
                        : "Add key"}
                  </small>
                  {busy ? (
                    <button onClick={cancel}>Stop</button>
                  ) : (
                    <button
                      className="send"
                      aria-label="Send"
                      disabled={
                        busy || capturing || (!draft.trim() && !image && !book)
                      }
                      onClick={() => void submit()}
                    >
                      <ArrowUp />
                    </button>
                  )}
                </div>
              </div>
              <footer>
                <ShieldCheck />~{Math.ceil(JSON.stringify(history).length / 4)}{" "}
                tokens in thread · Changes require approval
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
                      Choose one active folder. Switching folders resets the
                      session.{" "}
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
                        <button
                          disabled={!!uri || x === root}
                          onClick={() => void activate(x)}
                        >
                          {x === root ? "Active · " : "Use · "}
                          {x}
                        </button>{" "}
                        <button
                          disabled={!!uri}
                          onClick={async () => {
                            const next = await control<string[]>("remove", x);
                            setRoots(next);
                            await activate(next[0] ?? "");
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
                    forget={(name) =>
                      register((prev) => prev.filter((p) => p.name !== name))
                    }
                    register={(x) => void submit("Discover MCP tools", x)}
                  />
                )}
                {page === 4 && <Audit />}
                {page === 6 && <Memory key={root} root={root} />}{" "}
                {page === 5 && (
                  <>
                    <div className="row">
                      <button onClick={() => go(7)}>Account settings</button>
                      <button onClick={() => go(8)}>Billing</button>
                    </div>
                    {prefs}
                  </>
                )}
                {(page === 7 || page === 8) && (
                  <Commerce
                    state={account}
                    view={page === 7 ? "account" : "billing"}
                    go={(v) => go(v === "account" ? 7 : 8)}
                  />
                )}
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
