import type { Profile, Server } from "./core/agent/mcp";
import { fallback, changeKey } from "./core/vault";
import React, { useState, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import { control, native, Choices, type Settings } from "./ui";
import { type Book } from "./features/playbooks";

import { Play, Plus, PenLine, Download, ShieldCheck } from "lucide-react";
export function Preferences({
  locked,
  workspace,
  cfg,
  save,
  hasKey,
  setKey,
}: {
  locked: boolean;
  workspace: React.ReactNode;
  cfg: Settings;
  save: (v: Settings) => Promise<void>;
  hasKey: boolean;
  setKey: (b: boolean) => void;
}) {
  const [value, set] = useState(cfg),
    [key, input] = useState(""),
    [checking, setChecking] = useState(false),
    [status, say] = useState("");
  const [manual, setManual] = useState(locked),
    [pass, setPass] = useState("");
  return (
    <article>
      <small>LOCAL CONTROL</small>
      <h2>{cfg.accepted ? "Settings" : "AI Data & Local Access Disclosure"}</h2>
      <p>
        GeminiX sends prompts, attached images, project paths, enabled memories,
        recent chat, connected tool schemas and approved results to Google.
        Local SQLite stores chat, tool events, diffs, snapshots and memories
        without encryption. Only add trusted folders. External servers can run
        with your user privileges. Leave permissions off to use chat alone.
      </p>
      <Choices value={value} onChange={set} />
      {cfg.accepted && (
        <>
          {native && (
            <button
              disabled={checking}
              onClick={async () => {
                setChecking(true);
                say("");
                try {
                  say(await control<string>("update"));
                } catch (error) {
                  say("Update check failed. " + String(error));
                } finally {
                  setChecking(false);
                }
              }}
            >
              {checking ? "Checking..." : "Check for updates"}
            </button>
          )}
          {workspace}
          <h3>Gemini BYOK</h3>
          <p>
            {hasKey
              ? "Key available for this session."
              : "No key configured. Add a key to start chatting."}
          </p>
          {native && (
            <div className="row">
              <input
                type="password"
                autoComplete="off"
                placeholder="Gemini API key"
                value={key}
                onChange={(e) => input(e.target.value)}
              />
              <button
                disabled={!key.trim() && !hasKey}
                onClick={async () => {
                  try {
                    await changeKey(key.trim());
                    setManual(false);
                  } catch {
                    setManual(true);
                    say("OS credential operation failed.");
                    return;
                  }
                  setKey(!!key.trim());
                  input("");
                  say("Credential updated");
                }}
              >
                {key.trim() ? "Store key" : "Remove key"}
              </button>
            </div>
          )}
          {manual && (
            <div>
              <p>
                Credential store unavailable or locked. Use a passphrase to
                encrypt locally. Unlock after each restart.
              </p>
              <input
                aria-label="Vault passphrase"
                type="password"
                value={pass}
                onChange={(e) => setPass(e.target.value)}
              />
              <button
                onClick={async () => {
                  try {
                    await fallback(pass, key.trim());
                    input("");
                    setPass("");
                    setKey(true);
                    say("Local vault unlocked");
                  } catch (e) {
                    say(String(e));
                  }
                }}
              >
                {key ? "Encrypt locally" : "Unlock"}
              </button>
            </div>
          )}
          <label>
            <input
              type="checkbox"
              checked={!!value.autoRead}
              onChange={(e) => set({ ...value, autoRead: e.target.checked })}
            />
            Auto-approve workspace reads and send results to Gemini
          </label>
          <label className="field">
            Model
            <input
              list="models"
              value={value.model ?? "gemini-3.8-flash"}
              onChange={(e) => set({ ...value, model: e.target.value })}
            />
            <datalist id="models">
              <option value="gemini-3.8-flash" />
              <option value="gemini-2.5-flash" />
            </datalist>
          </label>
          <label className="field">
            Spotlight shortcut
            <input
              value={value.shortcut ?? "CommandOrControl+Shift+G"}
              onChange={(e) => set({ ...value, shortcut: e.target.value })}
            />
          </label>
          <label className="field">
            Terminal timeout in seconds (1 to 120)
            <input
              type="number"
              min="1"
              max="120"
              value={value.timeout ?? 30}
              onChange={(e) =>
                set({ ...value, timeout: Number(e.target.value) })
              }
            />
          </label>
          <label className="field">
            Additional blocked phrases, one per line
            <textarea
              value={value.deny ?? ""}
              onChange={(e) => set({ ...value, deny: e.target.value })}
            />
          </label>
        </>
      )}
      <button
        className="primary"
        onClick={async () => {
          try {
            if (
              !Number.isInteger(value.timeout ?? 30) ||
              (value.timeout ?? 30) < 1 ||
              (value.timeout ?? 30) > 120
            )
              throw Error("Choose a timeout between 1 and 120 seconds.");
            await save({
              ...value,
              accepted: true,
              model: value.model?.trim() || "gemini-3.8-flash",
              shortcut: cfg.accepted
                ? value.shortcut?.trim() || "CommandOrControl+Shift+G"
                : value.shortcut,
            });
            say("Saved");
          } catch (e) {
            say(String(e));
          }
        }}
      >
        <ShieldCheck />
        {cfg.accepted ? "Save settings" : "Accept and continue"}
      </button>{" "}
      {status}
    </article>
  );
}
export function Books({
  books,
  runs,
  save,
  start,
}: {
  books: Book[];
  runs: string[];
  save: (b: Book[]) => void;
  start: (b: Book) => void;
}) {
  const [idx, select] = useState(-1),
    [title, name] = useState(""),
    [body, edit] = useState("");
  function change(i: number) {
    select(i);
    name(books[i]?.title ?? "");
    edit(books[i]?.steps.join("\n") ?? "");
  }
  return (
    <>
      <div className="row spread">
        <h2>Playbooks</h2>
        <button onClick={() => change(books.length)}>
          <Plus />
          New playbook
        </button>
      </div>
      {idx >= 0 && (
        <article>
          <input
            placeholder="Name"
            value={title}
            onChange={(e) => name(e.target.value)}
          />
          <textarea
            rows={5}
            placeholder="One instruction per step"
            value={body}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="row">
            <button
              disabled={!title.trim() || !body.trim()}
              onClick={() => {
                const next = books.slice();
                next[idx] = {
                  title,
                  steps: body.split("\n").filter((x) => x.trim()),
                };
                save(next);
                select(-1);
              }}
            >
              Save
            </button>
            <button onClick={() => select(-1)}>Cancel</button>
          </div>
        </article>
      )}
      {books.map((b, i) => (
        <article key={i}>
          <div className="row spread">
            <h3>{b.title}</h3>
            <div className="row">
              <button aria-label={"Edit " + b.title} onClick={() => change(i)}>
                <PenLine />
              </button>
              <button onClick={() => start(b)}>
                <Play />
                Run
              </button>
            </div>
          </div>
          {b.steps.map((x, j) => (
            <p key={j}>
              {j + 1}. {x}
            </p>
          ))}
        </article>
      ))}
      <h3>History</h3>
      {runs.length ? (
        runs.map((x, i) => <p key={i}>{x}</p>)
      ) : (
        <p>No runs yet.</p>
      )}
    </>
  );
}
type Entry = {
  utc: string;
  tool: string;
  target: string;
  decision: string;
  ms: number;
};
export function Audit() {
  const [data, set] = useState<Entry[]>([]),
    [query, search] = useState(""),
    [filter, pick] = useState("");
  function refresh() {
    void control<Entry[]>("audit").then(set);
  }
  useEffect(refresh, []);
  const rows = data.filter(
    (x) =>
      (!filter || x.tool === filter) &&
      JSON.stringify(x).toLowerCase().includes(query.toLowerCase()),
  );
  function download(csv: boolean) {
    const value = csv
      ? [
          "UTC,Tool,Target,Decision,Milliseconds",
          ...rows.map((x) =>
            [x.utc, x.tool, x.target, x.decision, x.ms]
              .map(
                (v) =>
                  '"' +
                  String(v)
                    .replace(/^([=+@\-\t\r])/, "'$1")
                    .replaceAll('"', '""') +
                  '"',
              )
              .join(","),
          ),
        ].join("\r\n")
      : JSON.stringify(rows, null, 2);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([value]));
    link.download = "audit." + (csv ? "csv" : "json");
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <>
      <h2>Audit Log</h2>
      <div className="row">
        <input
          placeholder="Search events"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label="Tool" onChange={(e) => pick(e.target.value)}>
          <option value="">All tools</option>
          {Array.from(new Set(data.map((x) => x.tool))).map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <button onClick={refresh}>Refresh</button>
        <button onClick={() => download(true)}>
          <Download />
          CSV
        </button>
        <button onClick={() => download(false)}>JSON</button>
      </div>
      {!rows.length && <p>No matching events.</p>}
      {rows.map((x, i) => (
        <article key={i}>
          <small>
            {x.utc} · {x.ms} ms
          </small>
          <h3>
            {x.tool} · {x.decision}
          </h3>
          <code>{x.target}</code>
        </article>
      ))}
    </>
  );
}
export function Bridge({
  root,
  uri,
  setUri,
  register,
  forget,
  servers,
}: {
  root: string;
  uri: string;
  setUri: (s: string) => void;
  register: (s: Profile) => void;
  forget: (name: string) => void;
  servers: Server[];
}) {
  const [flags, set] = useState<Record<string, boolean>>({ readonly: true }),
    [args, setArgs] = useState(""),
    [profiles, setProfiles] = useState<Profile[]>([]),
    [connected, status] = useState<Record<string, number>>({}),
    [editing, edit] = useState(""),
    [name, label] = useState(""),
    [server, input] = useState(""),
    [error, warn] = useState("");
  type State = { profiles: Profile[]; connected: Record<string, number> };
  function apply(x: State) {
    setProfiles(x.profiles);
    status(x.connected);
    warn("");
  }
  useEffect(() => {
    let active = true;
    const refresh = () =>
      control<State>("profiles")
        .then((v) => {
          if (active) {
            setProfiles(v.profiles);
            status(v.connected);
          }
        })
        .catch((e) => warn(String(e)));
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  async function save(list: Profile[], changed: string) {
    try {
      apply(await control<State>("profiles", list));
      forget(changed);
      setArgs("");
      input("");
      label("");
      edit("");
    } catch (e) {
      warn(String(e));
    }
  }
  return (
    <>
      <h2>Mobile Bridge & MCP</h2>
      <article>
        <h3>{uri ? "Bridge online" : "Bridge offline"}</h3>
        <p>
          {root || "Choose a workspace first."} · Plain HTTP. Use LAN only on an
          isolated, trusted network.
        </p>
        {!uri ? (
          <>
            <div className="choices">
              {[
                "lan",
                "readonly",
                "list",
                "search",
                "read",
                "create",
                "patch",
                "move",
                "shell",
              ].map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={!!flags[k]}
                    onChange={(e) => set({ ...flags, [k]: e.target.checked })}
                  />
                  {k === "lan"
                    ? "Allow LAN"
                    : k === "readonly"
                      ? "Read only"
                      : k}
                </label>
              ))}
            </div>
            <button
              disabled={!native || !root}
              onClick={async () =>
                setUri(await control<string>("start", { ...flags, root }))
              }
            >
              Start bridge
            </button>
          </>
        ) : (
          <>
            <QRCodeSVG value={uri} marginSize={4} size={200} />
            <p>Scan within two minutes. Stop to revoke and pair again.</p>
            <button
              onClick={async () => {
                await control("stop");
                setUri("");
              }}
            >
              Stop bridge
            </button>
          </>
        )}
      </article>
      <article>
        <h3>External tools</h3>
        <p>
          Connect a trusted standalone executable or HTTPS endpoint. Servers run
          with your OS privileges. Keep credentials out of profiles.
        </p>
        <div className="row">
          <input
            placeholder="Profile name"
            value={name}
            onChange={(e) => label(e.target.value)}
          />
          <input
            placeholder="Absolute path or https://"
            value={server}
            onChange={(e) => input(e.target.value)}
          />
          {!server.trim().startsWith("https://") && (
            <textarea
              aria-label="Server arguments"
              placeholder="One stdio argument per line, no secrets"
              rows={2}
              value={args}
              onChange={(e) => setArgs(e.target.value)}
            />
          )}
          <button
            disabled={!server.trim() || !name.trim()}
            onClick={() =>
              void save(
                [
                  ...profiles.filter((p) => p.name !== editing),
                  {
                    name: name.trim(),
                    endpoint: server.trim(),
                    args: server.trim().startsWith("https://")
                      ? []
                      : args.split("\n").filter(Boolean),
                    enabled: true,
                  },
                ],
                editing,
              )
            }
          >
            {editing ? "Save profile" : "Add profile"}
          </button>
          {editing && (
            <button
              onClick={() => {
                edit("");
                setArgs("");
                input("");
                label("");
              }}
            >
              Cancel
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {profiles.map((p) => (
          <article key={p.name}>
            <strong>
              {p.name} ·{" "}
              {!p.enabled
                ? "Disabled"
                : connected[p.name] === undefined
                  ? "Disconnected"
                  : "Connected · " + connected[p.name] + " tools"}
            </strong>
            <p>{p.endpoint}</p>
            {!!p.args?.length && <pre>{JSON.stringify(p.args)}</pre>}
            <div className="row">
              <button
                onClick={() => {
                  edit(p.name);
                  input(p.endpoint);
                  setArgs(p.args?.join("\n") ?? "");
                  label(p.name);
                }}
              >
                Edit
              </button>
              <button
                onClick={() =>
                  void save(
                    profiles.map((v) =>
                      v === p ? { ...p, enabled: !p.enabled } : v,
                    ),
                    p.name,
                  )
                }
              >
                {p.enabled ? "Disable" : "Enable"}
              </button>
              {p.enabled && (
                <button onClick={() => register(p)}>
                  {connected[p.name] === undefined ? "Connect" : "Restart"}
                </button>
              )}
              <button
                onClick={() =>
                  void save(
                    profiles.filter((v) => v !== p),
                    p.name,
                  )
                }
              >
                Remove
              </button>
            </div>
            {servers
              .find((s) => s.name === p.name)
              ?.tools.map((t) => (
                <details key={t.name}>
                  <summary>{t.name}</summary>
                  <pre>{JSON.stringify(t, null, 2)}</pre>
                </details>
              ))}
          </article>
        ))}
      </article>
    </>
  );
}
