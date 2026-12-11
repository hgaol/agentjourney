import { execFile, spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import semver from "semver";
import packageDocument from "../package.json" with { type: "json" };

const execFileAsync = promisify(execFile);

function npmInvocation(args: string[]) {
  if (process.platform === "win32") {
    // cmd.exe runs the npm.cmd shim. Arguments are fixed flags or a validated version.
    return {
      executable: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", ["npm.cmd", ...args].join(" ")],
      options: { windowsVerbatimArguments: true }
    };
  }
  return { executable: "npm", args, options: {} };
}

async function readNpm(args: string[]): Promise<string> {
  const npm = npmInvocation(args);
  const { stdout } = await execFileAsync(npm.executable, npm.args, {
    ...npm.options,
    timeout: 20_000
  });
  return stdout.trim();
}

async function installVersion(version: string): Promise<void> {
  const npm = npmInvocation([
    "install", "--global", "--engine-strict", `${packageDocument.name}@${version}`
  ]);
  const child = spawn(npm.executable, npm.args, { ...npm.options, stdio: "inherit" });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`npm install ended with ${signal ?? `exit code ${code}`}.`));
    });
  });
}

export async function updateAgentJourney({ checkOnly, cliFile }: {
  checkOnly: boolean;
  cliFile: string;
}): Promise<void> {
  const current = packageDocument.version;
  const result: unknown = JSON.parse(await readNpm([
    "view", `${packageDocument.name}@latest`, "version", "--global", "--json",
    "--prefer-online", "--fetch-retries=0", "--fetch-timeout=15000"
  ]));
  const latest = typeof result === "string" ? semver.valid(result) : null;
  if (!latest) throw new Error("npm did not return a valid latest version.");

  console.log(`Installed: ${current}\nLatest:    ${latest}`);
  if (!semver.gt(latest, current)) {
    console.log("AgentJourney is up to date.");
    return;
  }

  if (checkOnly) {
    console.log(`Update available: ${current} → ${latest}.`);
    return;
  }

  const globalRoot = await readNpm(["root", "--global"]);
  const globalCli = await realpath(path.join(globalRoot, packageDocument.name, packageDocument.bin.agentjourney))
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
      throw error;
    });
  if (globalCli !== await realpath(cliFile)) {
    throw new Error(
      "In-place updates require an npm global installation. " +
      "Run npm install --global agentjourney@latest to install globally, or npx --yes agentjourney@latest to run once."
    );
  }

  console.log(`Updating AgentJourney to ${latest}…`);
  await installVersion(latest);
  console.log(`Updated AgentJourney to ${latest}. Restart AgentJourney to use the new version.`);
}
