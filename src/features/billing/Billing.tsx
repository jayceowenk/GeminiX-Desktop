import { control } from "../../ui";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  CheckCircle2,
  CreditCard,
  KeyRound,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  findPlan,
  plans,
  TOKEN_INFO,
  usd,
  type BillingModel,
  type Plan,
} from "../../config/pricing";
import {
  billingPortal,
  catalog,
  changePassword,
  checkout,
  copyKey,
  createKey,
  paymentStatus,
  provider,
  refreshInfo,
  relayBase,
  resumeCheckout,
  revokeKey,
  signIn,
  signOut,
  stripeBrowser,
  type Checkout,
  type Choice,
  type useAccount,
} from "./account";
import "./billing.css";

type State = ReturnType<typeof useAccount>;
type View = "account" | "billing";
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="billing-modal"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="row spread">
        <h2>{title}</h2>
        <button onClick={close} aria-label="Close dialog">
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function Auth({
  close,
  done,
}: {
  close: () => void;
  done: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false),
    [error, warn] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    warn("");
    try {
      await signIn(
        mode,
        String(form.get("email")),
        String(form.get("password")),
      );
      await done();
    } catch (err) {
      warn(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={mode === "login" ? "Sign in" : "Create account"}
      close={close}
    >
      <p>
        No Google account linking required. Your email identifies your account
        and is used for billing receipts. GeminiX does not log relay prompts.
      </p>
      <form onSubmit={(e) => void submit(e)}>
        <label className="field">
          Email
          <input required name="email" type="email" autoComplete="email" />
        </label>
        <label className="field">
          Password
          <input
            required
            name="password"
            type="password"
            minLength={12}
            maxLength={72}
            autoComplete={
              mode === "login" ? "current-password" : "new-password"
            }
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button className="primary" disabled={busy}>
            {busy
              ? "Connecting…"
              : mode === "login"
                ? "Sign in"
                : "Create account"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              warn("");
            }}
          >
            {mode === "login" ? "Create an account" : "Use existing account"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Pay({
  value,
  fallback,
  close,
}: {
  value: Checkout;
  fallback: () => Promise<void>;
  close: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [error, warn] = useState(""),
    [busy, setBusy] = useState(!value.url);
  useEffect(() => {
    if (!value.clientSecret || !value.publishableKey) return;
    const origin = new URL(relayBase).origin;
    function message(event: MessageEvent<{ type?: string; state?: string }>) {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== origin ||
        event.data?.type !== "geminix-checkout"
      )
        return;
      if (event.data.state === "ready") {
        frame.current?.contentWindow?.postMessage(
          {
            type: "stripe-session",
            clientSecret: value.clientSecret,
            publishableKey: value.publishableKey,
          },
          origin,
        );
      } else {
        clearTimeout(timeout);
        setBusy(false);
        if (event.data.state === "error")
          warn("Embedded checkout could not start. Continue in your browser.");
      }
    }
    window.addEventListener("message", message);
    const timeout = setTimeout(() => {
      setBusy(false);
      warn("If Stripe is still loading, continue in your browser.");
    }, 18000);
    return () => {
      window.removeEventListener("message", message);
      clearTimeout(timeout);
    };
  }, [value]);
  return (
    <Modal title="Secure Stripe checkout" close={close}>
      {value.url ? (
        <>
          <p>
            Complete your payment in your browser. GeminiX is waiting for Stripe
            confirmation.
          </p>
          <button
            onClick={() =>
              void stripeBrowser(value.url!).catch((e) => warn(String(e)))
            }
          >
            Reopen Stripe Checkout
          </button>
        </>
      ) : (
        <>
          {busy && <p role="status">Loading Stripe…</p>}
          <iframe
            ref={frame}
            className="stripe-frame"
            title="Stripe payment form"
            src={relayBase + "/checkout/embed"}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
            allow="payment"
          />
          <button onClick={() => void fallback().catch((e) => warn(String(e)))}>
            Pay in your browser
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}

function PlanCard({
  plan,
  promo,
  available,
  choose,
}: {
  plan: Plan;
  promo: boolean;
  available: boolean;
  choose: () => void;
}) {
  const price = promo ? plan.promo : plan.standard;
  const saving = Math.round(100 * (1 - price / plan.standard));
  const featured = plan.id.startsWith("pro-");
  return (
    <article className={featured ? "price-card featured" : "price-card"}>
      {featured && (
        <span className="deal-label">
          {plan.kind === "prepaid" ? "Most popular" : "Best value"}
        </span>
      )}
      <h3>{plan.name}</h3>
      <p>
        <strong>{plan.tokens.toLocaleString("en-US")}</strong>{" "}
        <span title={TOKEN_INFO}>Privacy Tokens</span>
        {plan.kind === "subscription" ? " / month" : ""}
      </p>
      <div className="row price">
        <strong>
          {usd(price)}
          {plan.kind === "subscription" ? " / mo" : ""}
        </strong>
        {saving > 0 && (
          <>
            <s>{usd(plan.standard)}</s>
            <span className="deal-label">Save {saving}%</span>
          </>
        )}
      </div>
      <small>
        {plan.kind === "prepaid"
          ? usd((price * 100) / plan.tokens) + " / 100 tokens"
          : promo && plan.bonus > 0
            ? "+" + plan.bonus.toLocaleString("en-US") + " bonus in month 1"
            : plan.rollover
              ? "Up to 1× rollover"
              : "Monthly allowance"}
      </small>
      <p>{plan.description}</p>
      <button
        className={featured ? "primary" : ""}
        onClick={choose}
        disabled={!available}
      >
        {plan.kind === "prepaid" ? "Buy tokens" : "Subscribe"}
      </button>
    </article>
  );
}
export function Commerce({
  state,
  view,
  go,
}: {
  state: State;
  view: View;
  go: (v: View) => void;
}) {
  const [mode, setMode] = useState<BillingModel>("prepaid"),
    [offer, setOffer] = useState<Awaited<ReturnType<typeof catalog>>>(),
    [catalogError, setCatalogError] = useState("");
  const [auth, setAuth] = useState(false),
    [pending, setPending] = useState<Choice>(),
    [pay, setPay] = useState<Checkout>();
  const [status, notify] = useState(""),
    [error, warn] = useState(""),
    [busy, setBusy] = useState(false);
  const [password, setPassword] = useState(false),
    [reload, retry] = useState(0);
  useEffect(() => {
    if (view !== "billing") return;
    let active = true;
    void catalog()
      .then((v) => {
        if (active) {
          setOffer(v);
          setCatalogError("");
        }
      })
      .catch(() => {
        if (active)
          setCatalogError(
            "Billing service is unavailable. BYOK is still available.",
          );
      });
    return () => {
      active = false;
    };
  }, [view, reload]);
  const current = pay?.id ?? state.pendingCheckout;
  useEffect(() => {
    if (!current || !state.signedIn) return;
    let done = false,
      inFlight = false;
    async function poll() {
      if (done || inFlight || !current) return;
      inFlight = true;
      try {
        const result = await paymentStatus(current);
        if (!done && result !== "pending") {
          done = true;
          setPay(undefined);
          if (result === "fulfilled")
            notify("Payment confirmed. Your balance is up to date.");
          else warn("Checkout expired. Choose a plan to try again.");
        }
      } catch (e) {
        if (!done) warn(String(e));
      } finally {
        inFlight = false;
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 3500);
    return () => {
      done = true;
      clearInterval(timer);
    };
  }, [current, state.signedIn]);
  async function action(fn: () => Promise<void>, message = "") {
    setBusy(true);
    warn("");
    notify("");
    try {
      await fn();
      if (message) notify(message);
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function startCheckout(choice: Choice) {
    const value = await checkout(
      choice,
      offer?.embedded ? "embedded" : "hosted",
    );
    setPay(value);
    if (value.url) await stripeBrowser(value.url);
  }
  function purchase(choice: Choice) {
    if (!state.signedIn) {
      setPending(choice);
      setAuth(true);
      return;
    }
    void action(() => startCheckout(choice));
  }
  async function passwordSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await action(async () => {
      await changePassword(
        String(form.get("current")),
        String(form.get("new")),
        form.has("revoke"),
      );
      setPassword(false);
    }, "Password updated.");
  }
  const account = state.info,
    plan = account?.subscription && findPlan(account.subscription.planId);
  const topUp = () => {
    setMode("prepaid");
    go("billing");
  };
  const promo = !!offer?.promo;
  return (
    <div className="commerce">
      <article className="billing-status">
        <div className="row spread">
          <div>
            <h2>{view === "account" ? "Account" : "Privacy Tokens"}</h2>
            <p>
              {account?.email ??
                (state.signedIn
                  ? "Account details unavailable"
                  : "Use GeminiX without an account in BYOK mode.")}
            </p>
          </div>
          <span className="provider-pill">
            <ShieldCheck />
            {state.relay ? "Private Relay" : "Free BYOK"}
          </span>
        </div>
        {account && (
          <>
            <div className="balances" title={TOKEN_INFO}>
              <div>
                <small>Monthly allowance</small>
                <strong>
                  {account.wallet.subscriptionBalance.toLocaleString("en-US")}
                </strong>
              </div>
              <div>
                <small>Prepaid tokens · Never expire</small>
                <strong>
                  {account.wallet.prepaidBalance.toLocaleString("en-US")}
                </strong>
              </div>
            </div>
            <p>
              {plan
                ? plan.name +
                  " · " +
                  account.subscription?.status.replace("_", " ")
                : "No monthly plan"}
              {account.subscription?.cancelAtPeriodEnd
                ? " · Cancels at the end of this period"
                : ""}{" "}
              ·{" "}
              {state.localKey
                ? "Relay key ready"
                : "No relay key saved on this device"}
            </p>
          </>
        )}
        <div className="row">
          {state.signedIn ? (
            <>
              <button disabled={busy} onClick={() => void action(refreshInfo)}>
                Refresh account
              </button>
              <button disabled={busy} onClick={() => void action(signOut)}>
                Sign out
              </button>
            </>
          ) : (
            <button
              className="primary"
              onClick={() => {
                setPending(undefined);
                setAuth(true);
              }}
            >
              Sign In / Create Account
            </button>
          )}
          {account?.canManageBilling && (
            <button disabled={busy} onClick={() => void action(billingPortal)}>
              Manage Billing
            </button>
          )}
          {view === "account" ? (
            <button onClick={topUp}>
              <CreditCard />
              Top Up Tokens
            </button>
          ) : (
            <button onClick={() => go("account")}>Account settings</button>
          )}
        </div>
      </article>
      {(error || state.error) && (
        <p role="alert" className="billing-notice">
          {error || state.error}
        </p>
      )}
      {status && (
        <p role="status" className="row billing-notice">
          <CheckCircle2 />
          {status}
        </p>
      )}
      {state.pendingCheckout && !pay && (
        <div className="row">
          <p role="status">Checking your Stripe payment…</p>
          <button
            onClick={() =>
              void action(async () =>
                setPay(await resumeCheckout(state.pendingCheckout!)),
              )
            }
          >
            Reopen checkout
          </button>
        </div>
      )}
      {view === "account" && (
        <>
          <article>
            <h3>
              <KeyRound /> Relay keys
            </h3>
            {offer && offer.available.length === 0 && !catalogError && (
              <p role="status">
                Checkout opens when the service operator connects Stripe. You
                can use your own Gemini key in Settings.
              </p>
            )}
            <p>{TOKEN_INFO}</p>
            {account?.tokens.map((key) => (
              <div className="row relay-key" key={key.id}>
                <span>
                  {key.label} <code>{key.keyPrefix}…</code>
                </span>
                {state.localKey === key.id && (
                  <button
                    disabled={busy}
                    onClick={() => void action(copyKey, "Relay key copied.")}
                  >
                    Copy key
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() =>
                    void action(() => createKey(key.id), "Relay key rotated.")
                  }
                >
                  Rotate
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void action(() => revokeKey(key.id), "Relay key revoked.")
                  }
                >
                  Revoke
                </button>
              </div>
            ))}
            <div className="row">
              {state.signedIn && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void action(
                      () => createKey(),
                      "Relay key saved to this device.",
                    )
                  }
                >
                  Create relay key
                </button>
              )}
              {state.signedIn && state.localKey && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void action(() => provider(!state.relay))}
                >
                  {state.relay
                    ? "Switch to Free BYOK"
                    : "Activate private relay"}
                </button>
              )}
            </div>
          </article>
          {state.signedIn && (
            <article>
              <h3>Password</h3>
              {password ? (
                <form onSubmit={(e) => void passwordSubmit(e)}>
                  <label className="field">
                    Current password
                    <input
                      autoComplete="current-password"
                      type="password"
                      name="current"
                      required
                    />
                  </label>
                  <label className="field">
                    New password
                    <input
                      autoComplete="new-password"
                      type="password"
                      name="new"
                      required
                      minLength={12}
                      maxLength={72}
                    />
                  </label>
                  <label>
                    <input type="checkbox" name="revoke" defaultChecked /> Sign
                    out other devices
                  </label>
                  <div className="row">
                    <button className="primary" disabled={busy}>
                      Save password
                    </button>
                    <button type="button" onClick={() => setPassword(false)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <button onClick={() => setPassword(true)}>
                  Change password
                </button>
              )}
            </article>
          )}
        </>
      )}
      {view === "billing" && (
        <>
          <section className="billing-hero">
            {promo && (
              <div className="deal-label promo-shimmer">
                <Sparkles /> New Year's 2027 Deal · Ends Jan 31
              </div>
            )}
            <h2>
              {promo ? "New Year, Zero-Log AI." : "GeminiX Private Relay"}
            </h2>
            <p>
              {promo
                ? "Power GeminiX with prepaid Privacy Tokens or lock in New Year's monthly relay rates without linking your personal Google account."
                : "Choose prepaid credits or a monthly relay allowance."}
            </p>
            <p className="trust-bar">
              Zero GeminiX prompt logging · Prepaid credits never expire ·
              Open-source BYOK stays free
            </p>
          </section>
          <div
            className="billing-segments row"
            role="group"
            aria-label="Billing model"
          >
            <button
              aria-pressed={mode === "prepaid"}
              onClick={() => setMode("prepaid")}
            >
              Prepaid packs
            </button>
            <button
              aria-pressed={mode === "subscription"}
              onClick={() => setMode("subscription")}
            >
              Monthly relay plans
            </button>
          </div>
          {catalogError && (
            <p role="alert">
              {catalogError}{" "}
              <button onClick={() => retry((n) => n + 1)}>Retry</button>
            </p>
          )}
          <p>{TOKEN_INFO}</p>
          <div className="pricing-grid">
            {plans
              .filter((p) => p.kind === mode)
              .map((p) => (
                <PlanCard
                  key={p.id}
                  plan={p}
                  promo={promo}
                  available={!busy && !!offer?.available.includes(p.id)}
                  choose={() =>
                    purchase({ planId: p.id, billingModel: p.kind })
                  }
                />
              ))}
          </div>
          <article className="row spread">
            <div>
              <h3>Free BYOK · $0 / month</h3>
              <p>
                Open-source GeminiX with your own Gemini API key and provider
                limits.
              </p>
            </div>
            <button
              onClick={() =>
                void action(
                  () => provider(false),
                  "Free BYOK is active. Configure your Gemini API key in Settings.",
                )
              }
            >
              Use Free BYOK
            </button>
          </article>
        </>
      )}
      {auth && (
        <Auth
          close={() => setAuth(false)}
          done={async () => {
            setAuth(false);
            if (pending) {
              setPending(undefined);
              await action(() => startCheckout(pending));
            }
          }}
        />
      )}
      {pay && (
        <Pay
          key={pay.id}
          value={pay}
          close={() => setPay(undefined)}
          fallback={async () => {
            const hosted = await checkout(pay, "hosted", pay.id);
            setPay(hosted);
            if (hosted.url) await stripeBrowser(hosted.url);
          }}
        />
      )}
    </div>
  );
}

export function Promo({ open }: { open: () => void }) {
  const [show, set] = useState(false);
  useEffect(() => {
    let active = true;
    void control<boolean>("billing_offer_dismissed")
      .then(async (dismissed) => {
        if (!dismissed) {
          const offer = await catalog();
          if (active && offer.promo) set(true);
        }
      })

      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (!show) return null;
  return (
    <div className="promo-banner row spread">
      <span>New Year's 2027 Privacy Token offer</span>
      <button onClick={open}>View plans</button>
      <button
        aria-label="Dismiss New Year's offer"
        onClick={() => {
          void control("billing_offer_dismissed", true).catch(() => {});
          set(false);
        }}
      >
        <X />
      </button>
    </div>
  );
}
