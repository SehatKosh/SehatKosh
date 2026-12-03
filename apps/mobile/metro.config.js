const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");
const path = require("path");
const { FileStore } = require("metro-cache");

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

// ─── Watch the entire monorepo so Metro can follow pnpm symlinks ──────────────
// (inotify limit has been raised to 524288 to support this)
config.watchFolders = [monorepoRoot];

// ─── Resolve node_modules from app first, then monorepo root ─────────────────
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(monorepoRoot, "node_modules"),
];

// ─── Workspace packages expose raw .ts files ─────────────────────────────────
for (const ext of ["tsx", "ts", "jsx", "js", "json", "cjs", "mjs"]) {
  if (!config.resolver.sourceExts.includes(ext)) {
    config.resolver.sourceExts.push(ext);
  }
}

// ─── Store cache inside the project (avoids stale monorepo-root cache) ───────
config.cacheStores = [
  new FileStore({ root: path.join(projectRoot, ".metro-cache") }),
];

// ─── Server config: rewrite /apps/mobile requests for monorepo clients ────────
config.server = {
  rewriteRequestUrl: (url) => {
    if (url.startsWith("/apps/mobile/")) {
      return url.replace(/^\/apps\/mobile/, "");
    }
    return url;
  },
};

module.exports = withNativeWind(config, {
  input: path.resolve(projectRoot, "global.css"),
  projectRoot: projectRoot,
  configPath: path.resolve(projectRoot, "tailwind.config.js"),
});
