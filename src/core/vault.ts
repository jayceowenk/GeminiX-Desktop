import { invoke } from "@tauri-apps/api/core";
type Box = { iv: number[]; salt: number[]; cipher: number[] };
let unlocked = "";
const encoder = new TextEncoder();
const store = (op: string, data: unknown = null) =>
  invoke("control", { op, data });
async function derive(pass: string, salt: Uint8Array<ArrayBuffer>) {
  if (pass.length < 12)
    throw Error("Choose a passphrase of at least 12 characters.");
  const base = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function fallback(pass: string, key: string) {
  if (key) {
    const iv = crypto.getRandomValues(new Uint8Array(12)),
      salt = crypto.getRandomValues(new Uint8Array(16));
    const cipher = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await derive(pass, salt),
      encoder.encode(key),
    );
    await store("vault", {
      iv: [...iv],
      salt: [...salt],
      cipher: [...new Uint8Array(cipher)],
    });
    unlocked = key;
  } else {
    const box = (await store("vault")) as Box;
    if (!box?.cipher) throw Error("Enter the API key first.");
    try {
      unlocked = new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: new Uint8Array(box.iv) },
          await derive(pass, new Uint8Array(box.salt)),
          new Uint8Array(box.cipher),
        ),
      );
    } catch {
      throw Error("Cannot unlock. Check the passphrase.");
    }
  }
}
export async function credential() {
  return unlocked || ((await store("key")) as string);
}
export async function changeKey(key: string) {
  if (key || !unlocked) await store("key", key);
  await store("vault", false);
  unlocked = "";
}
