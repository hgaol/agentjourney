import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArguments } from "../src/cli.js";

describe("AgentJourney CLI", () => {
  it("parses one local foreground platform invocation", () => {
    expect(parseCliArguments([
      "start",
      "--port", "4318",
      "--data-dir", "./archive",
      "--no-open"
    ], {})).toEqual({
      command: "start",
      dataDirectory: path.resolve("archive"),
      port: 4318,
      openBrowser: false
    });
  });

  it("supports help and version without accepting unsafe ports", () => {
    expect(parseCliArguments(["--help"], {}).command).toBe("help");
    expect(parseCliArguments(["--version"], {}).command).toBe("version");
    expect(() => parseCliArguments(["--port", "0"], {})).toThrow(/Invalid port/u);
    expect(() => parseCliArguments(["--host", "0.0.0.0"], {})).toThrow(/Unknown argument/u);
  });

  it("parses update commands independently of server configuration", () => {
    expect(parseCliArguments(["update"], { AGENTJOURNEY_PORT: "invalid" })).toEqual({
      command: "update",
      checkOnly: false
    });
    expect(parseCliArguments(["update", "--check"], {})).toEqual({
      command: "update",
      checkOnly: true
    });
    expect(parseCliArguments(["update", "--help"], {}).command).toBe("help");
    expect(() => parseCliArguments(["--check"], {})).toThrow("--check requires the update command.");
    expect(() => parseCliArguments(["update", "--port", "4318"], {})).toThrow(/update command/u);
    expect(() => parseCliArguments(["start", "update"], {})).toThrow(/Only one command/u);
  });
});
