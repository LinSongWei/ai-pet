const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const packageJson = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8")
);
const toolRoot = [root, process.env.ZERO_TWO_BUILD_TOOLS].filter(Boolean).find(dir =>
  fs.existsSync(path.join(dir, "node_modules", "electron", "dist", "electron.exe")) &&
  fs.existsSync(path.join(dir, "node_modules", "electron-builder", "cli.js")));
if (!toolRoot) {
  console.error("未找到构建依赖。请先执行 npm ci，或设置 ZERO_TWO_BUILD_TOOLS 指向已安装构建依赖的项目根目录。");
  process.exit(1);
}
const stage = fs.mkdtempSync(path.join(os.tmpdir(), `zero-two-ai-pet-stage-${packageJson.version}-`));

fs.cpSync(path.join(root, "src"), path.join(stage, "src"), { recursive: true });
// Edition-specific generation sources, alternate atlases and QA files are
// not needed by the application and should not go into the installer.
const runtimeAssets = ["spritesheet.png", "app-icon.ico", "chat-avatar.png", "tray.png"];
fs.mkdirSync(path.join(stage, "assets"));
for (const file of runtimeAssets) fs.copyFileSync(path.join(root, "assets", file), path.join(stage, "assets", file));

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
  [builderCli, "--projectDir", stage, "--win", process.argv.includes("--dir") ? "dir" : "nsis"],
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
