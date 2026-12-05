const { spawn } = require("node:child_process");
const path = require("node:path");

const electronBinary = require("electron");
const env = { ...process.env };

// Ensure Electron never launches in Node.js mode if inherited from an IDE/terminal.
delete env.ELECTRON_RUN_AS_NODE;

const projectRoot = path.resolve(__dirname, "..");
const child = spawn(electronBinary, [projectRoot, ...process.argv.slice(2)], {
  cwd: projectRoot,
  env,
  stdio: "inherit",
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
