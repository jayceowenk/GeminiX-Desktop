import { it, expect } from "vitest";
import { gate, demo } from "./index";
import { runBook, starters } from "../../features/playbooks";
it("waits for one decision and uses edited parameters", async () => {
  const g = gate({ root: "r", path: "a", tool: "create" });
  let ran = false;
  void g.result.then(() => (ran = true));
  await Promise.resolve();
  expect(ran).toBe(false);
  g.decide({ ...g.action, path: "b" });
  expect((await g.result)?.path).toBe("b");
  expect(() => g.decide(null)).toThrow();
});
it("cancels without a tool", async () => {
  const g = gate({ root: "r", path: "a", tool: "shell" });
  g.decide(null);
  expect(await g.result).toBeNull();
});
it("runs sequentially and carries findings", async () => {
  const seen: string[] = [];
  await runBook(starters[0]!, async (p) => {
    seen.push(p);
    return "found";
  });
  expect(seen[1]).toContain("found");
});
it("stops on denial", async () => {
  let n = 0;
  await expect(
    runBook(starters[1]!, async () => {
      n++;
      throw Error("denied");
    }),
  ).rejects.toThrow();
  expect(n).toBe(1);
});
it("simulates patch requests", async () => {
  let diff = "";
  await demo("fix", {
    write() {},
    async call(a) {
      diff = a.content ?? "";
      return "";
    },
  });
  expect(diff).toContain("@@");
});
