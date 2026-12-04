const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const packageJson = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8")
);
const toolRoot = [root, process.env.CHIORI_BUILD_TOOLS].filter(Boolean).find(dir =>
  fs.existsSync(path.join(dir, "node_modules", "electron", "dist", "electron.exe")) &&
  fs.existsSync(path.join(dir, "node_modules", "electron-builder", "cli.js"))
);
if (!toolRoot) {
  console.error("未找到构建工具。请先运行 npm ci，或使用 CHIORI_BUILD_TOOLS 指定工具目录。");
  process.exit(1);
}

const stage = fs.mkdtempSync(path.join(os.tmpdir(), `chiori-ai-pet-${packageJson.version}-`));
fs.cpSync(path.join(root, "src"), path.join(stage, "src"), { recursive: true });
// Generated-source material and individual animation frames are not needed
// by the desktop application, which loads its atlas as a single PNG.
fs.mkdirSync(path.join(stage, "assets"), { recursive: true });
for (const asset of ["spritesheet.png", "app-icon.ico", "chat-avatar.png", "tray.png"]) {
  fs.copyFileSync(path.join(root, "assets", asset), path.join(stage, "assets", asset));
}

packageJson.build.electronDist = path.join(toolRoot, "node_modules", "electron", "dist");
packageJson.build.electronVersion = fs
  .readFileSync(path.join(toolRoot, "node_modules", "electron", "dist", "version"), "utf8")
  .trim();
packageJson.build.directories.output = path.join(root, "dist");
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
const builderCli = path.join(toolRoot, "node_modules", "electron-builder", "cli.js");
const result = spawnSync(
  builder,
  [builderCli, "--projectDir", stage, "--win", process.argv.includes("--dir") ? "dir" : "nsis", "--x64"],
  {
    cwd: root,
    stdio: "inherit",
    shell: false,
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_BUILDER_CACHE: path.join(root, ".builder-cache"),
      ELECTRON_CACHE: path.join(root, ".electron-cache"),
      npm_config_cache: path.join(root, ".npm-cache")
    }
  }
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
