import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { InterpretationDocument } from "@agentjourney/contracts";
import { SqliteJourneyArchive } from "@agentjourney/archive";
import type { SourceAdapterPlugin } from "@agentjourney/plugin-sdk";
import { CaptureCoordinator } from "../src/capture-coordinator.js";
import { EventHub } from "../src/event-hub.js";
import { SettingsStore } from "../src/settings.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

function interpretation(): InterpretationDocument {
  return {
    schemaVersion: "1.0.0",
    adapter: { id: "fixture.failable", version: "1.0.0" },
    journey: { sourceAgent: "fixture-agent", nativeSessionId: "fixture-session" },
    activities: [{ id: "a", kind: "agent-output", evidenceAnchor: "session.jsonl#L1", threadId: "main", sourceOrder: 1, text: "recovered" }],
    threads: [{ id: "main" }],
    coverage: { sourceRecordCount: 1, dispositions: [{ evidenceAnchor: "session.jsonl#L1", disposition: "canonical", activityIds: ["a"] }], missing: [] },
    fidelity: { contentKinds: ["agent-output"], timedKinds: [], deliveryTraces: false, agentThreads: false, causalLinks: false, terminalStream: false, knownGaps: [] }
  };
}

describe("CaptureCoordinator", () => {
  it("reopens referenced sessions on demand without persisting source bytes or activity text", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agentjourney-reference-"));
    roots.push(root);
    const source = path.join(root, "source");
    const database = path.join(root, "archive");
    await mkdir(source);
    const marker = "privateBodyMarker";
    const raw = [
      JSON.stringify({ type: "session", version: 3, id: "reference", timestamp: "2026-01-01T00:00:00Z" }),
      JSON.stringify({ type: "message", id: "m1", message: { role: "user", content: marker } })
    ].join("\n");
    const file = path.join(source, "session.jsonl");
    await writeFile(file, raw);
    const settings = new SettingsStore(path.join(root, "settings.json"));
    const grant = { sourceAgent: "pi", root: source, storageMode: "reference", scanPolicy: "manual" } as const;
    await settings.approveSourceRoot(grant);
    let archive = await SqliteJourneyArchive.open(database);
    const adapters = [(await import("@agentjourney/builtin-adapters")).piAdapter];
    let coordinator = new CaptureCoordinator(adapters, archive, settings, new EventHub());
    const [captured] = (await coordinator.capture("pi")).results;
    const { journeyId, revisionId } = captured!;
    archive.close();
    archive = await SqliteJourneyArchive.open(database);
    coordinator = new CaptureCoordinator(adapters, archive, settings, new EventHub());
    expect((await archive.getJourney(journeyId))?.stage.activities.some((item) => item.text === marker)).toBe(true);
    expect((await archive.listJourneys())[0]?.activityCount).toBeGreaterThan(0);
    const [globalHits, journeyHits] = await Promise.all([
      archive.search(marker),
      archive.search({ query: marker, journeyId, sourceAgent: "pi", kind: "human-input", limit: 1 })
    ]);
    expect(globalHits[0]?.journeyId).toBe(journeyId);
    expect(journeyHits[0]?.journeyId).toBe(journeyId);
    expect(await archive.search({ query: marker, journeyId, kind: "agent-output" })).toEqual([]);
    expect((await archive.searchEvidence(revisionId, marker)).length).toBeGreaterThan(0);
    const portable = await archive.exportJourneyPackage([journeyId]);
    const destination = await SqliteJourneyArchive.open(path.join(root, "imported"));
    await destination.importJourneyPackage(portable);
    expect((await destination.getJourney(journeyId))?.stage.activities.some((item) => item.text === marker)).toBe(true);
    destination.close();
    expect(await archive.verify()).toMatchObject({ issues: [] });
    for (const name of await readdir(database)) {
      if (name.startsWith("archive.sqlite")) expect((await readFile(path.join(database, name))).includes(marker)).toBe(false);
    }
    const objects = path.join(database, "objects", "sha256");
    for (const prefix of await readdir(objects)) {
      for (const name of await readdir(path.join(objects, prefix))) {
        expect(gunzipSync(await readFile(path.join(objects, prefix, name))).includes(marker)).toBe(false);
      }
    }
    const sha = createHash("sha256").update(raw).digest("hex");
    await expect(readFile(path.join(objects, sha.slice(0, 2), sha.slice(2) + ".gz"))).rejects.toMatchObject({ code: "ENOENT" });
    await settings.revokeSourceRoot("pi");
    await expect(archive.getJourney(journeyId)).rejects.toThrow(/revoked/);
    await settings.approveSourceRoot(grant);
    await writeFile(file, raw + "\n");
    await expect(archive.getJourney(journeyId)).rejects.toThrow(/changed/);
    expect((await archive.verify()).issues).toContainEqual(expect.objectContaining({kind: "reference-unavailable", journeyId}));
    const [next] = (await coordinator.capture("pi")).results;
    expect(next?.revisionId).not.toBe(revisionId);
    await expect(archive.getJourney(journeyId, { revisionId })).rejects.toThrow(/changed/);
    await settings.approveSourceRoot({ ...grant, storageMode: "archive" });
    await coordinator.capture("pi");
    await rm(file);
    expect((await archive.getJourney(journeyId))?.stage.activities.some((item) => item.text === marker)).toBe(true);
    archive.close();
  });

  it("imports explicitly selected native raw files without a Source Root grant", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agentjourney-coordinator-"));
    roots.push(root);
    const archive = await SqliteJourneyArchive.open(path.join(root, "archive"));
    const settings = new SettingsStore(path.join(root, "settings.json"));
    await settings.load();
    const coordinator = new CaptureCoordinator(
      [(await import("@agentjourney/builtin-adapters")).piAdapter],
      archive,
      settings,
      new EventHub()
    );
    const raw = [
      JSON.stringify({ type: "session", version: 3, id: "manual-import", timestamp: "2026-01-01T00:00:00Z", cwd: "/workspace" }),
      JSON.stringify({ type: "message", id: "m1", parentId: null, timestamp: "2026-01-01T00:00:01Z", message: { role: "user", content: "Imported manually" } })
    ].join("\n");
    const outcome = await coordinator.importSourceBundle("pi", [{ relativePath: "manual.jsonl", bytes: new TextEncoder().encode(raw) }]);
    expect(outcome.results).toHaveLength(1);
    expect(await archive.listJourneys()).toHaveLength(1);
    archive.close();
  });

  it("retains interpretation failures and retries from preserved evidence", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agentjourney-coordinator-"));
    roots.push(root);
    const sourceRoot = path.join(root, "source");
    await mkdir(sourceRoot);
    await writeFile(path.join(sourceRoot, "session.jsonl"), "{}\n");
    let fails = true;
    const adapter: SourceAdapterPlugin = {
      manifest: {
        id: "fixture.failable",
        version: "1.0.0",
        interfaceVersion: "1.0.0",
        displayName: "Failable",
        sourceAgent: "fixture-agent",
        defaultRootSegments: { posix: [], windows: [] }
      },
      async discover() {
        return [{ sourceAgent: "fixture-agent", nativeSessionId: "fixture-session", relativePaths: ["session.jsonl"], locator: { mainPath: "session.jsonl" } }];
      },
      async interpret() {
        if (fails) throw new Error("unsupported fixture shape");
        return interpretation();
      }
    };
    const archive = await SqliteJourneyArchive.open(path.join(root, "archive"));
    const settings = new SettingsStore(path.join(root, "settings.json"));
    await settings.load();
    await settings.approveSourceRoot({ sourceAgent: "fixture-agent", root: sourceRoot, scanPolicy: "manual" });
    const coordinator = new CaptureCoordinator([adapter], archive, settings, new EventHub());

    const outcome = await coordinator.capture("fixture-agent");
    expect(outcome.results).toEqual([]);
    expect(outcome.pending).toHaveLength(1);
    expect(await archive.listJourneys()).toEqual([]);

    fails = false;
    const committed = await coordinator.retryPending(outcome.pending[0]!.id);
    expect(committed.newJourney).toBe(true);
    expect(await archive.listPendingEvidence()).toEqual([]);
    expect(await archive.listJourneys()).toHaveLength(1);
    archive.close();
  });
});
