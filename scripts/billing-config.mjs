import { readFileSync, writeFileSync } from "node:fs";
const origin = new URL(process.env.VITE_GEMINIX_ACCOUNT_URL ?? "http://127.0.0.1:8787");
if (origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password
    || (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname)))) {
  throw Error("Set VITE_GEMINIX_ACCOUNT_URL to the HTTPS account service origin.");
}
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const csp = config.app.security.csp.split(";").map(directive => {
  const name = directive.trim().split(" ")[0];
  if (name === "connect-src" || name === "frame-src") {
    const original = directive.replaceAll(" http://127.0.0.1:8787", "");
    return original + " " + origin.origin;
  }
  return directive;
}).join(";");
writeFileSync("src-tauri/billing.json", JSON.stringify({ app: { security: { csp } } }, null, 2));
