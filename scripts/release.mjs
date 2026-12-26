import "./billing-config.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const env = process.env;
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
if (env.GITHUB_REF_NAME && env.GITHUB_REF_NAME !== "v" + config.version)
  throw Error("Tag and app version differ");
function required(name) {
  if (!env[name]?.trim()) throw Error("Missing " + name);
  return env[name].trim();
}
const endpoint = required("UPDATER_ENDPOINT");
if (new URL(endpoint).protocol !== "https:")
  throw Error("HTTPS updater endpoint required");
const bundle = { createUpdaterArtifacts: true };
if (process.platform === "win32")
  bundle.windows = {
    certificateThumbprint: required("WINDOWS_THUMBPRINT"),
    digestAlgorithm: "sha256",
    timestampUrl: "http://timestamp.digicert.com",
  };
if (process.platform === "darwin")
  bundle.macOS = { signingIdentity: required("APPLE_SIGNING_IDENTITY") };
writeFileSync(
  "src-tauri/signing.json",
  JSON.stringify({
    app: JSON.parse(readFileSync("src-tauri/billing.json", "utf8")).app,
    bundle,
    plugins: {
      updater: {
        pubkey: required("UPDATER_PUBLIC_KEY"),
        endpoints: [endpoint],
      },
    },
  }),
);
