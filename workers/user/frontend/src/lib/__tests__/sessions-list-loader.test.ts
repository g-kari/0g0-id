// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { fileURLToPath, URL as NodeURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createSessionListLoader } from "../sessions-list-loader";

describe("session list read recovery markup", () => {
  beforeEach(() => {
    const page = readFileSync(
      fileURLToPath(new NodeURL("../../pages/sessions.astro", import.meta.url)),
      "utf8",
    );
    document.body.innerHTML = page.split(/<Base[^>]*>/)[1].split("</Base>")[0];
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  function setup(prefix: string, read: () => Promise<readonly string[]>) {
    const get = (name: string) => document.getElementById(prefix + name)!;
    const retry = get("sessions-retry-btn") as HTMLButtonElement;
    const render = vi.fn((items: readonly string[]) => {
      get("list").textContent = items.join(", ");
    });
    const run = createSessionListLoader({
      loading: get("loading"),
      error: get("error"),
      errorMessage: get("error-message"),
      empty: get("empty"),
      list: get("list"),
      retry,
      heading: get("sessions-heading"),
      actions: prefix === "" ? get("actions") : undefined,
      read,
      render,
      failureMessage: "Synthetic read failure",
    });
    return { get, retry, render, run };
  }
  it.each(["bff-", ""])("provides an independent accessible %s list retry", (prefix) => {
    const retry = document.getElementById(
      prefix + "sessions-retry-btn",
    ) as HTMLButtonElement | null;
    expect(retry).not.toBeNull();
    expect(retry?.type).toBe("button");
    expect(document.getElementById(prefix + "error")?.contains(retry)).toBe(true);
    expect(document.getElementById(prefix + "error-message")?.getAttribute("role")).toBe("alert");
    expect(document.getElementById(prefix + "loading")?.getAttribute("role")).toBe("status");
  });

  it("recovers only the failed list, keeps other data, and never repeats an account operation", async () => {
    const bffRead = vi
      .fn<() => Promise<readonly string[]>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(["Browser"]);
    const appRead = vi.fn(async () => ["Application"]);
    const bff = setup("bff-", bffRead);
    const app = setup("", appRead);
    await Promise.all([bff.run(), app.run()]);
    expect(bff.get("error").style.display).toBe("");
    expect(bff.get("empty").style.display).toBe("none");
    expect(bff.get("list").style.display).toBe("none");
    expect(app.get("list").textContent).toBe("Application");
    expect(app.get("actions").style.display).toBe("");
    bff.retry.focus();
    bff.retry.click();
    await vi.waitFor(() => expect(bff.get("list").textContent).toBe("Browser"));
    expect(bffRead).toHaveBeenCalledTimes(2);
    expect(appRead).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(bff.get("sessions-heading"));
    expect(bff.get("error").style.display).toBe("none");
  });
  it("distinguishes empty success and errors, hiding the revoke-all action until nonempty", async () => {
    const read = vi
      .fn<() => Promise<readonly string[]>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(["Application"]);
    const app = setup("", read);
    await app.run();
    expect(app.get("error-message").textContent).toBe("Synthetic read failure");
    expect(app.get("empty").style.display).toBe("none");
    expect(app.get("actions").style.display).toBe("none");
    app.retry.click();
    await vi.waitFor(() => expect(app.get("empty").style.display).toBe(""));
    expect(app.get("error").style.display).toBe("none");
    expect(app.get("actions").style.display).toBe("none");
    await app.run();
    expect(app.get("list").textContent).toBe("Application");
    expect(app.get("actions").style.display).toBe("");
  });
  it("suppresses repeated explicit retry while fetching and restores retry on re-failure", async () => {
    let reject!: (err: Error) => void;
    const pending = new Promise<readonly string[]>((_, fail) => {
      reject = fail;
    });
    const read = vi
      .fn<() => Promise<readonly string[]>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(pending);
    const app = setup("", read);
    await app.run();
    app.retry.focus();
    app.retry.click();
    app.retry.dispatchEvent(new MouseEvent("click"));
    expect(read).toHaveBeenCalledTimes(2);
    expect(app.retry.disabled).toBe(true);
    reject(new Error("still offline"));
    await vi.waitFor(() => expect(app.retry.disabled).toBe(false));
    expect(document.activeElement).toBe(app.retry);
    expect(app.get("error").style.display).toBe("");
  });
  it.each([true, false])(
    "does not steal focus while delayed retry settles (%s)",
    async (success) => {
      let resolve!: (value: readonly string[]) => void;
      let reject!: (err: Error) => void;
      const pending = new Promise<readonly string[]>((ok, fail) => {
        resolve = ok;
        reject = fail;
      });
      const read = vi
        .fn<() => Promise<readonly string[]>>()
        .mockRejectedValueOnce(new Error("offline"))
        .mockReturnValueOnce(pending);
      const app = setup("", read);
      await app.run();
      app.retry.focus();
      app.retry.click();
      const outside = document.createElement("button");
      document.body.append(outside);
      outside.focus();
      if (success) resolve(["Application"]);
      else reject(new Error("failure"));
      await vi.waitFor(() => expect(app.retry.disabled).toBe(false));
      expect(document.activeElement).toBe(outside);
    },
  );
  it("coalesces a read refresh requested during an active read without stale final results", async () => {
    let resolve!: (value: readonly string[]) => void;
    const pending = new Promise<readonly string[]>((ok) => {
      resolve = ok;
    });
    const read = vi
      .fn<() => Promise<readonly string[]>>()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(["New"]);
    const app = setup("", read);
    const first = app.run();
    const second = app.run();
    const third = app.run();
    expect(read).toHaveBeenCalledOnce();
    resolve(["Old"]);
    await Promise.all([first, second, third]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(app.get("list").textContent).toBe("New");
  });
  it.each([
    ["bff-", true, false],
    ["bff-", false, false],
    ["bff-", true, true],
    ["bff-", false, true],
    ["", true, false],
    ["", false, false],
    ["", true, true],
    ["", false, true],
  ] as const)(
    "restores focus from the final queued %s read (success=%s, moved=%s)",
    async (prefix, success, moved) => {
      let resolveFirst!: (items: readonly string[]) => void;
      let resolveFinal!: (items: readonly string[]) => void;
      let rejectFinal!: (error: Error) => void;
      const first = new Promise<readonly string[]>((resolve) => {
        resolveFirst = resolve;
      });
      const final = new Promise<readonly string[]>((resolve, reject) => {
        resolveFinal = resolve;
        rejectFinal = reject;
      });
      const read = vi
        .fn<() => Promise<readonly string[]>>()
        .mockRejectedValueOnce(new Error("offline"))
        .mockReturnValueOnce(first)
        .mockReturnValueOnce(final);
      const list = setup(prefix, read);
      await list.run();
      list.retry.focus();
      list.retry.click();
      const queued = list.run();
      resolveFirst(["Intermediate"]);
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
      const outside = document.createElement("button");
      document.body.append(outside);
      if (moved) outside.focus();
      if (success) resolveFinal(["Final"]);
      else rejectFinal(new Error("offline again"));
      await queued;
      expect(list.get("error").style.display).toBe(success ? "none" : "");
      expect(list.get("list").style.display).toBe(success ? "" : "none");
      if (success) expect(list.get("list").textContent).toBe("Final");
      expect(document.activeElement).toBe(
        moved ? outside : success ? list.get("sessions-heading") : list.retry,
      );
    },
  );
});
