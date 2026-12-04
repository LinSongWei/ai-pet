const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const toolsRoot = path.resolve(process.env.RAIDEN_BUILD_TOOLS || root);
const electronDist = path.join(toolsRoot, "node_modules", "electron", "dist");
const builderCli = path.join(toolsRoot, "node_modules", "electron-builder", "cli.js");
if (!fs.existsSync(path.join(electronDist, "electron.exe")) || !fs.existsSync(builderCli)) {
  console.error("Windows x64 build tools not installed. Run npm ci in this project first.");
  process.exit(1);
}
const packageJson = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8")
);
const stage = path.join(
  os.tmpdir(),
  `raiden-ai-pet-stage-${packageJson.version}-${process.pid}-${Date.now()}`
);

fs.mkdirSync(stage, { recursive: true });
fs.cpSync(path.join(root, "src"), path.join(stage, "src"), { recursive: true });
fs.mkdirSync(path.join(stage, "assets"));
for (const filename of packageJson.build.files.filter(value => value.startsWith("assets/"))) {
  fs.copyFileSync(path.join(root, filename), path.join(stage, filename));
}

packageJson.build.electronDist = electronDist;
packageJson.build.electronVersion = fs
  .readFileSync(path.join(electronDist, "version"), "utf8")
  .trim();
packageJson.build.directories.output = path.resolve(process.env.RAIDEN_BUILD_OUTPUT || path.join(root, "dist"));
// The packaged app has no production Node dependencies. Keeping development
// dependencies in the clean stage would make electron-builder run npm install.
delete packageJson.devDependencies;
delete packageJson.scripts;
delete packageJson.allowScripts;
fs.writeFileSync(
  path.join(stage, "package.json"),
  JSON.stringify(packageJson, null, 2),
  "utf8"
);

console.log(`Clean build stage: ${stage}`);
const builder = process.execPath;
const target = process.argv.includes("--dir") ? ["--win", "--dir", "--x64"] : ["--win", "nsis", "--x64"];
const result = spawnSync(
  builder,
  [builderCli, "--projectDir", stage, ...target],
  {
    cwd: root,
    stdio: "inherit",
    shell: false,
    env: {
      ...process.env,
      ELECTRON_BUILDER_CACHE: process.env.ELECTRON_BUILDER_CACHE || path.join(root, ".builder-cache"),
      ELECTRON_CACHE: process.env.ELECTRON_CACHE || path.join(root, ".electron-cache"),
      npm_config_cache: process.env.npm_config_cache || path.join(root, ".npm-cache")
    }
  }
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
