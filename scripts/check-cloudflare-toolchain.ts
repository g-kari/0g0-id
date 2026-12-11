/** Inventory and startup guards, not a proof that bundled Undici is fixed. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export function assertCloudflareStartup(): void {
  const validNodeOptions = (process.env.NODE_OPTIONS?.trim() ?? "") === "";
  assert.ok(validNodeOptions, "Undeclared NODE_OPTIONS");
  // This is the declared CI launcher, also inherited by every Vite child.
  const validExecArgv =
    process.execArgv.length === 2 &&
    process.execArgv[0] === "--import" &&
    process.execArgv[1] === "tsx";
  assert.ok(validExecArgv, "Undeclared Node startup arguments");
}

// Keep explicit inventory paths useful within the repo, without exposing
// absolute paths or the names of packages resolved outside the workspace.
function diagnosticPath(repository: string, filename: string): string {
  const relative = path.relative(repository, filename);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return "<outside-workspace>";
  }
  return relative.split(path.sep).join("/");
}

export function checkCloudflareToolchain(repository: string): void {
  assertCloudflareStartup();
  const seen = new Set<string>();
  for (const worker of ["id", "user", "admin", "mcp"]) {
    const requireWorker = createRequire(path.join(repository, "workers", worker, "package.json"));
    for (const [name, version, miniflareVersion, bundledUndici] of [
      ["@cloudflare/vite-plugin", "1.70.2", "5.20261123.1-beta", ["7.30.2", "7.30.1"]],
      ["wrangler", "4.169.0", "5.20261127.0-beta", []],
    ] as const) {
      // The plugin exposes an import-only entry, so require.resolve(name) cannot
      // resolve it. Locate its manifest in this worker's Node search path instead.
      const pluginManifest =
        name === "@cloudflare/vite-plugin"
          ? requireWorker.resolve
              .paths(name)
              ?.map((directory) => path.join(directory, name, "package.json"))
              .find(existsSync)
          : undefined;
      if (name === "@cloudflare/vite-plugin")
        assert.ok(pluginManifest, "Missing Cloudflare plugin");
      const entry = realpathSync(
        pluginManifest
          ? path.join(path.dirname(pluginManifest), "dist/index.mjs")
          : requireWorker.resolve(name),
      );
      const requireEntry = createRequire(entry);
      const miniflareEntry = realpathSync(requireEntry.resolve("miniflare"));
      const recordPath = (role: string, launcher: string, miniflare: string): void => {
        console.log(
          `[cloudflare-path] ${worker} ${role} ${diagnosticPath(repository, launcher)} -> ${diagnosticPath(repository, miniflare)}`,
        );
      };
      if (name === "@cloudflare/vite-plugin") {
        const nested = realpathSync(requireEntry.resolve("wrangler"));
        recordPath("plugin", entry, miniflareEntry);
        recordPath(
          "plugin-wrangler",
          nested,
          realpathSync(createRequire(nested).resolve("miniflare")),
        );
      } else {
        recordPath("direct-wrangler", entry, miniflareEntry);
      }
      if (seen.has(entry)) continue;
      seen.add(entry);
      const requireParent = createRequire(entry);
      // Wrangler exports its package manifest; the plugin's entry is dist/index.mjs.
      const manifestPath =
        name === "wrangler"
          ? requireParent.resolve("wrangler/package.json")
          : path.resolve(path.dirname(entry), "../package.json");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { version: string };
      assert.equal(manifest.version, version, `${name} reviewed version changed`);
      if (name === "@cloudflare/vite-plugin") {
        const nestedWranglerManifest = JSON.parse(
          readFileSync(requireParent.resolve("wrangler/package.json"), "utf8"),
        ) as { version: string };
        assert.equal(nestedWranglerManifest.version, "4.168.0", "Plugin nested Wrangler changed");
        const nestedWranglerEntry = realpathSync(requireParent.resolve("wrangler"));
        const nestedWranglerBundle = readFileSync(nestedWranglerEntry, "utf8");
        const nestedUndici = [
          ...new Set(
            [...nestedWranglerBundle.matchAll(/undici@(\d+\.\d+\.\d+)/g)].map((m) => m[1]),
          ),
        ];
        assert.deepEqual(nestedUndici, [], "Plugin nested Wrangler bundle changed");
      }
      const bundle = readFileSync(entry, "utf8");
      const bundled = [
        ...new Set([...bundle.matchAll(/undici@(\d+\.\d+\.\d+)/g)].map((m) => m[1])),
      ];
      assert.deepEqual(bundled, bundledUndici, `${name} bundle changed: redo source review`);
      console.log(
        bundled.length > 0
          ? `[cloudflare-inventory] ${name}@${version}: bundled Undici ${bundled.join(", ")} remains version-affected`
          : `[cloudflare-inventory] ${name}@${version}: no bundled Undici markers; Undici is an external dependency`,
      );
      const miniflare = realpathSync(requireParent.resolve("miniflare"));
      if (name === "@cloudflare/vite-plugin") {
        const nestedWranglerEntry = realpathSync(requireParent.resolve("wrangler"));
        const nestedWranglerRequire = createRequire(nestedWranglerEntry);
        assert.equal(
          realpathSync(nestedWranglerRequire.resolve("miniflare")),
          miniflare,
          "Plugin nested Wrangler resolved a different Miniflare",
        );
      }
      const requireMiniflare = createRequire(miniflare);
      const mfManifest = JSON.parse(
        readFileSync(requireMiniflare.resolve("miniflare/package.json"), "utf8"),
      ) as { version: string };
      assert.equal(
        mfManifest.version,
        miniflareVersion,
        `${name} reviewed Miniflare version changed`,
      );
      const undiciManifest = realpathSync(requireMiniflare.resolve("undici/package.json"));
      const undici = JSON.parse(readFileSync(undiciManifest, "utf8")) as { version: string };
      assert.equal(
        undici.version,
        "7.30.2",
        `Unpatched external Undici at ${diagnosticPath(repository, undiciManifest)}`,
      );
      // The synchronous worker uses createRequire(workerData.filename), where
      // its host passes __filename. Check that exact reviewed mechanism remains.
      const source = readFileSync(miniflare, "utf8");
      assert.ok(source.includes("const actualRequire = createRequire(filename);"));
      assert.ok(source.includes('const { Pool, fetch } = actualRequire("undici");'));
      assert.ok(source.includes("filename: __filename"));
      console.log(
        `[cloudflare-inventory] ${diagnosticPath(repository, miniflare)}: external and synchronous-worker resolver -> ${diagnosticPath(repository, undiciManifest)} (${undici.version})`,
      );
    }
  }
  console.log(
    "[cloudflare-inventory] Resolution/source checks only; existing application smoke must still pass. Bundled findings are not fixed.",
  );
}
