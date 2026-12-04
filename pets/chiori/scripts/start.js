const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const electronCli = [root, process.env.CHIORI_BUILD_TOOLS].filter(Boolean)
  .map(dir => path.join(dir, "node_modules", "electron", "cli.js"))
  .find(file => fs.existsSync(file));

if (!electronCli) {
  console.error("Electron 未安装。请先在项目目录执行 npm ci。");
  process.exit(1);
}

const result = spawnSync(process.execPath, [electronCli, root, ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  windowsHide: true
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
