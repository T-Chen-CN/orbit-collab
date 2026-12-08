import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { syncOrbitSkillModule } from "../../plugins/scripts/sync-skill.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const version = rootPkg.version;
if (!version) {
  throw new Error("Missing \"version\" field in root package.json.");
}

// Ensure shared generated Skill module matches plugins/source before bundling
syncOrbitSkillModule();

const outDir = path.join(__dirname, "dist");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "orbit-mcp.mjs");

await build({
  entryPoints: [path.join(__dirname, "src", "index.ts")],
  outfile: outFile,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  sourcemap: false,
  minify: false,
  treeShaking: true,
  define: {
    __ORBIT_VERSION__: JSON.stringify(version),
  },
  banner: {
    js: [
      "#!/usr/bin/env node",
      "import { createRequire as __orbitCreateRequire } from 'node:module';",
      "const require = __orbitCreateRequire(import.meta.url);",
    ].join("\n"),
  },
});

try {
  fs.chmodSync(outFile, 0o755);
} catch {
  // Windows ignores POSIX executable bit
}

const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`[orbit-mcp] Bundled ${path.relative(repoRoot, outFile)} (${sizeKb} KB, v${version})`);
