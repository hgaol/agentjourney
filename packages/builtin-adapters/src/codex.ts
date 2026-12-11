import type { DiscoveredJourney, SourceAdapterPlugin, SourceBundleView, VirtualSource } from "@agentjourney/plugin-sdk";
import {
  InterpretationBuilder,
  assertNoTrailingPartialJson,
  asArray,
  asNumber,
  asRecord,
  asString,
  firstText,
  jsonValue,
  normalizeTimestamp,
  parseJsonLines,
  statusFrom,
  textFrom,
  toolCapabilities
} from "./utils.js";

const manifest = {
  id: "builtin.codex-cli",
  version: "0.1.4",
  interfaceVersion: "1.0.0",
  displayName: "OpenAI Codex CLI",
  sourceAgent: "codex-cli",
  defaultRootSegments: {
    posix: [".codex", "sessions"],
    windows: [".codex", "sessions"]
  }
} as const;

interface CodexCandidateMeta {
  path: string;
  id: string;
  parentThreadId?: string | undefined;
  forkedFromId?: string | undefined;
  title?: string | undefined;
  workspace?: string | undefined;
  version?: string | undefined;
  startedAt?: string | undefined;
  turnCountEstimate: number;
}

async function readCandidateMeta(source: VirtualSource, relativePath: string): Promise<CodexCandidateMeta> {
  const lines = parseJsonLines(relativePath, await source.readText(relativePath));
  const metaLine = lines.find(({ value }) => value?.type === "session_meta");
  const payload = asRecord(metaLine?.value?.payload) ?? {};
  const id = asString(payload.id) ?? asString(payload.session_id) ?? relativePath.replace(/^.*rollout-/u, "").replace(/\.jsonl$/u, "");
  let title: string | undefined;
  for (const line of lines.slice(0, 120)) {
    const record = line.value;
    const item = asRecord(record?.payload);
    if (record?.type === "event_msg" && item?.type === "user_message") {
      title = firstText(item.message)?.slice(0, 120);
      break;
    }
  }
  const turnCountEstimate = lines.filter(({ value: record }) => {
    const item = asRecord(record?.payload);
    return record?.type === "event_msg" && item?.type === "user_message";
  }).length;
  return {
    path: relativePath,
    id,
    turnCountEstimate,
    ...(asString(payload.parent_thread_id) ? { parentThreadId: asString(payload.parent_thread_id) } : {}),
    ...(asString(payload.forked_from_id) ? { forkedFromId: asString(payload.forked_from_id) } : {}),
    ...(title ? { title } : {}),
    ...(asString(payload.cwd) ? { workspace: asString(payload.cwd) } : {}),
    ...(asString(payload.cli_version) ? { version: asString(payload.cli_version) } : {}),
    ...(normalizeTimestamp(payload.timestamp ?? metaLine?.value?.timestamp)
      ? { startedAt: normalizeTimestamp(payload.timestamp ?? metaLine?.value?.timestamp) }
      : {})
  };
}

async function discover(source: VirtualSource): Promise<DiscoveredJourney[]> {
  const entries = await source.list();
  const files = entries
    .map(({ path }) => path.replaceAll("\\", "/"))
    .filter((filePath) => filePath.endsWith(".jsonl"));
  const metas = await Promise.all(files.map((filePath) => readCandidateMeta(source, filePath)));
  const byParent = new Map<string, CodexCandidateMeta[]>();
  for (const meta of metas) {
    if (!meta.parentThreadId) continue;
    const children = byParent.get(meta.parentThreadId) ?? [];
    children.push(meta);
    byParent.set(meta.parentThreadId, children);
  }

  const collectChildren = (id: string, seen = new Set<string>()): CodexCandidateMeta[] => {
    if (seen.has(id)) return [];
    seen.add(id);
    const direct = byParent.get(id) ?? [];
    return direct.flatMap((child) => [child, ...collectChildren(child.id, seen)]);
  };

  return metas
    .filter((meta) => !meta.parentThreadId || !metas.some(({ id }) => id === meta.parentThreadId))
    .map((meta) => {
      const children = collectChildren(meta.id);
      return {
        sourceAgent: manifest.sourceAgent,
        nativeSessionId: meta.id,
        relativePaths: [meta.path, ...children.map(({ path }) => path)].sort(),
        ...(meta.title ? { title: meta.title } : {}),
        ...(meta.workspace ? { workspace: meta.workspace } : {}),
        ...(meta.version ? { sourceAgentVersion: meta.version } : {}),
        ...(meta.startedAt ? { startedAt: meta.startedAt } : {}),
        turnCountEstimate: meta.turnCountEstimate + children.reduce(
          (total, child) => total + child.turnCountEstimate,
          0
        ),
        locator: {
          mainPath: meta.path,
          ...(meta.forkedFromId ? { parentNativeSessionId: meta.forkedFromId } : {})
        }
      };
    })
    .sort((left, right) => (right.startedAt ?? "").localeCompare(left.startedAt ?? ""));
}

function itemText(item: Record<string, unknown>): string {
  return firstText(item.message ?? item.content ?? item.summary ?? item.text) ?? "";
}

function decodedToolPayload(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return asRecord(JSON.parse(value)) ?? value;
  } catch {
    return value;
  }
}

function usageCounters(value: unknown): number[] | undefined {
  const record = asRecord(value);
  const input = asNumber(record?.input_tokens);
  const output = asNumber(record?.output_tokens);
  const total = asNumber(record?.total_tokens);
  if (input === undefined || output === undefined || total === undefined) return undefined;
  return [
    input, output, total,
    asNumber(record?.cached_input_tokens) ?? 0,
    asNumber(record?.cache_write_input_tokens) ?? 0,
    asNumber(record?.reasoning_output_tokens) ?? 0
  ];
}

function usageFingerprint(usage: unknown, cumulative: unknown): string | undefined {
  const last = usageCounters(usage);
  const total = usageCounters(cumulative);
  return last && total ? JSON.stringify([last, total]) : undefined;
}

type CompletedActivity = Pick<Parameters<InterpretationBuilder["addActivity"]>[0],
  "kind" | "actor" | "text" | "nativeName" | "status"
>;

function completedActivity(item: Record<string, unknown>, type: string): CompletedActivity | undefined {
  switch (type) {
    case "UserMessage":
      return { kind: "human-input", actor: "human", text: itemText(item) };
    case "AgentMessage":
      return { kind: "agent-output", actor: "agent", text: itemText(item) };
    case "Reasoning":
      return { kind: "reasoning", actor: "agent", text: firstText(item.summary_text) ?? textFrom(item.raw_content) };
    case "CommandExecution": {
      const exitCode = asNumber(item.exit_code);
      const status = exitCode === undefined ? statusFrom(item.status) : statusFrom(exitCode === 0);
      return { kind: "tool-result", actor: "tool", nativeName: type, status, text: textFrom(item.aggregated_output) };
    }
    case "McpToolCall":
      return {
        kind: "tool-result",
        actor: "tool",
        nativeName: [asString(item.server), asString(item.tool)].filter(Boolean).join(".") || type,
        status: statusFrom(item.status)
      };
    case "ImageView":
      return { kind: "tool-result", actor: "tool", nativeName: type, text: textFrom(item.path) };
    default:
      return undefined;
  }
}

function parseCodexFile(
  relativePath: string,
  fileIndex: number,
  threadId: string,
  bundle: SourceBundleView,
  builder: InterpretationBuilder,
  metadata: Record<string, string | undefined>,
  toolCalls: Map<string, string>,
  deliveryActivities: Map<string, string>
): void {
  if (threadId !== "main") builder.addThread({ id: threadId, parentThreadId: "main", label: threadId });
  const sourceText = bundle.readText(relativePath);
  const lines = parseJsonLines(relativePath, sourceText);
  assertNoTrailingPartialJson(sourceText, lines);
  const projectedHumanText = new Set(
    lines.flatMap(({ value }) => {
      const item = asRecord(value?.payload);
      return value?.type === "event_msg" && item?.type === "user_message" ? [itemText(item)] : [];
    }).filter(Boolean)
  );
  const projectedAgentText = new Set(
    lines.flatMap(({ value }) => {
      const item = asRecord(value?.payload);
      return value?.type === "event_msg" && item?.type === "agent_message" ? [itemText(item)] : [];
    }).filter(Boolean)
  );

  const responseItemsById = new Map<string, Record<string, unknown>>();
  const toolOutputsByCallId = new Set<string>();
  const legacyUsage = new Map<string, number>();
  for (const { value } of lines) {
    const payload = asRecord(value?.payload);
    if (value?.type === "response_item" && payload) {
      const id = asString(payload.id);
      if (id) responseItemsById.set(id, payload);
      const callId = asString(payload.call_id);
      if (callId && asString(payload.type)?.endsWith("_call_output")) toolOutputsByCallId.add(callId);
    }
    if (value?.type === "event_msg" && payload?.type === "token_count") {
      const info = asRecord(payload.info);
      const key = usageFingerprint(info?.last_token_usage, info?.total_token_usage);
      if (key) legacyUsage.set(key, (legacyUsage.get(key) ?? 0) + 1);
    }
  }

  for (const [index, line] of lines.entries()) {
    if (!line.value) {
      builder.malformed(line);
      continue;
    }
    const record = line.value;
    const recordType = asString(record.type) ?? "unknown";
    const payload = asRecord(record.payload) ?? {};
    const payloadType = asString(payload.type) ?? "unknown";
    const timestamp = normalizeTimestamp(record.timestamp ?? payload.timestamp ?? payload.occurred_at);
    const sourceBase = fileIndex * 1_000_000 + line.line * 1000;
    const activityIds: string[] = [];
    const evidencedTurnId = asString(payload.turn_id);
    if (evidencedTurnId) builder.setCurrentTurn(threadId, evidencedTurnId);

    if (recordType === "session_meta") {
      metadata.nativeSessionId ??= asString(payload.id) ?? asString(payload.session_id);
      metadata.workspace ??= asString(payload.cwd);
      metadata.sourceAgentVersion ??= asString(payload.cli_version);
      metadata.modelProvider ??= asString(payload.model_provider);
      metadata.startedAt ??= normalizeTimestamp(payload.timestamp ?? record.timestamp);
      metadata.gitBranch ??= asString(asRecord(payload.git)?.branch);
      builder.disposition(line.anchor, "metadata");
      continue;
    }

    if (recordType === "token_usage_record") {
      const key = usageFingerprint(payload.usage, payload.thread_token_usage);
      const matches = key ? legacyUsage.get(key) ?? 0 : 0;
      if (key && matches > 0) {
        legacyUsage.set(key, matches - 1);
        builder.disposition(line.anchor, "duplicate", [], "Usage counters also recorded by event_msg token_count");
        continue;
      }
      if (![payload.usage, payload.thread_token_usage, payload.turn_token_usage].some(usageCounters)) {
        builder.unclassified(line, "Codex token_usage_record has no usage counters");
        continue;
      }
      activityIds.push(builder.addActivity({
        kind: "usage-observation", anchor: line.anchor, sourceOrder: sourceBase, threadId,
        timestamp, actor: "system", nativeName: recordType, payload: jsonValue(payload)
      }));
    } else if (recordType === "event_msg") {
      if (payloadType === "item_completed") {
        const item = asRecord(payload.item);
        const type = asString(item?.type) ?? "unknown";
        const activity = item && completedActivity(item, type);
        if (!item || !activity) {
          builder.unclassified(line, `unknown Codex completed item: ${type}`);
          continue;
        }
        const id = asString(item.id);
        const response = id ? responseItemsById.get(id) : undefined;
        const message = activity.kind === "human-input" || activity.kind === "agent-output";
        const role = activity.kind === "human-input" ? "user" : "assistant";
        const eventType = role === "user" ? "user_message" : "agent_message";
        const matchingNeighbor = message && Boolean(activity.text)
          && [lines[index - 1]?.value, lines[index + 1]?.value].some((neighbor) => {
            const counterpart = asRecord(neighbor?.payload);
            return counterpart && itemText(counterpart) === activity.text && (
              (neighbor?.type === "event_msg" && counterpart.type === eventType) ||
              (neighbor?.type === "response_item" && counterpart.type === "message" && counterpart.role === role
                && (role === "user" || !id || !asString(counterpart.id)))
            );
          });
        const matchingResponse = response && itemText(response) === activity.text && (
          (message && response.type === "message" && response.role === role) ||
          (activity.kind === "reasoning" && response.type === "reasoning")
        );
        const callId = asString(item.call_id) ?? id;
        const matchingToolOutput = activity.kind === "tool-result" && callId && toolOutputsByCallId.has(callId);
        if (matchingNeighbor || matchingResponse || matchingToolOutput) {
          builder.disposition(line.anchor, "duplicate", [], `Completed ${type} also recorded elsewhere in the rollout`);
          continue;
        }
        if (activity.kind !== "tool-result" && !activity.text) {
          builder.disposition(line.anchor, "transport", [], `Completed ${type} contains no visible text`);
          continue;
        }
        const streamKey = `${threadId}:${activity.kind}`;
        const streamedId = deliveryActivities.get(streamKey);
        if (activity.text && streamedId) {
          builder.setActivityText(streamedId, activity.text);
          activityIds.push(streamedId);
          deliveryActivities.delete(streamKey);
        } else {
          activityIds.push(builder.addActivity({
            ...activity, anchor: line.anchor, sourceOrder: sourceBase, threadId, timestamp, payload: jsonValue(item)
          }));
        }
        if (activity.kind === "human-input" && activity.text) metadata.title ??= activity.text.slice(0, 120);
      } else if (payloadType === "agent_message_delta" || payloadType === "reasoning_content_delta") {
        const delta = textFrom(payload.delta ?? payload.message ?? payload.text);
        if (delta) {
          const kind = payloadType === "agent_message_delta" ? "agent-output" as const : "reasoning" as const;
          const key = `${threadId}:${kind}`;
          let activityId = deliveryActivities.get(key);
          if (!activityId) {
            activityId = builder.addActivity({
              kind,
              anchor: `${line.anchor}/stream`,
              sourceOrder: sourceBase,
              threadId,
              timestamp,
              actor: "agent",
              text: ""
            });
            deliveryActivities.set(key, activityId);
          }
          builder.appendDeliveryChunk(activityId, delta, timestamp);
          activityIds.push(activityId);
        }
      } else if (payloadType === "user_message") {
        const text = itemText(payload);
        if (text) {
          activityIds.push(
            builder.addActivity({
              kind: "human-input",
              anchor: line.anchor,
              sourceOrder: sourceBase,
              threadId,
              timestamp,
              actor: "human",
              text,
              payload: jsonValue(payload)
            })
          );
          metadata.title ??= text.slice(0, 120);
        }
      } else if (payloadType === "agent_message") {
        const text = itemText(payload);
        const streamedId = deliveryActivities.get(`${threadId}:agent-output`);
        if (text && streamedId) {
          builder.setActivityText(streamedId, text);
          activityIds.push(streamedId);
          deliveryActivities.delete(`${threadId}:agent-output`);
        } else if (text) {
          activityIds.push(
            builder.addActivity({
              kind: "agent-output",
              anchor: line.anchor,
              sourceOrder: sourceBase,
              threadId,
              timestamp,
              actor: "agent",
              text,
              payload: jsonValue(payload)
            })
          );
        }
      } else if (payloadType === "token_count") {
        activityIds.push(
          builder.addActivity({
            kind: "usage-observation",
            anchor: line.anchor,
            sourceOrder: sourceBase,
            threadId,
            timestamp,
            actor: "system",
            payload: jsonValue(payload)
          })
        );
      } else if (payloadType === "patch_apply_end") {
        const callId = asString(payload.call_id);
        const targetActivityId = callId ? toolCalls.get(callId) : undefined;
        activityIds.push(
          builder.addActivity({
            kind: "tool-result",
            anchor: line.anchor,
            sourceOrder: sourceBase,
            threadId,
            timestamp,
            actor: "tool",
            nativeName: "apply_patch",
            status: statusFrom(payload.success),
            text: textFrom(payload.stdout ?? payload.stderr),
            payload: jsonValue(payload),
            ...(targetActivityId ? { links: [{ relation: "result-of", targetActivityId }] } : {})
          })
        );
      } else if (payloadType === "web_search_end") {
        builder.disposition(line.anchor, "transport", [], "web_search_end is represented by its response item");
        continue;
      } else if (payloadType === "sub_agent_activity") {
        const agentThreadId = asString(payload.agent_thread_id);
        if (agentThreadId) builder.addThread({ id: `agent:${agentThreadId}`, parentThreadId: threadId, label: asString(payload.agent_path) ?? agentThreadId });
        activityIds.push(
          builder.addActivity({
            kind: "state-transition",
            anchor: line.anchor,
            sourceOrder: sourceBase,
            threadId,
            timestamp,
            actor: "system",
            nativeName: "sub-agent-activity",
            payload: jsonValue(payload)
          })
        );
      } else if (payloadType === "turn_aborted") {
        activityIds.push(
          builder.addActivity({
            kind: "diagnostic",
            anchor: line.anchor,
            sourceOrder: sourceBase,
            threadId,
            timestamp,
            actor: "system",
            nativeName: payloadType,
            status: "cancelled",
            text: "Conversation interrupted",
            payload: jsonValue(payload)
          })
        );
      } else if (["task_started", "task_complete", "turn_started", "thread_settings_applied", "context_compacted"].includes(payloadType)) {
        activityIds.push(
          builder.addActivity({
            kind: "state-transition",
            anchor: line.anchor,
            sourceOrder: sourceBase,
            threadId,
            timestamp,
            actor: "system",
            nativeName: payloadType,
            status: payloadType.includes("aborted") ? "cancelled" : "unknown",
            payload: jsonValue(payload)
          })
        );
      } else {
        builder.unclassified(line, `unknown Codex event message: ${payloadType}`);
        continue;
      }
    } else if (recordType === "response_item") {
      if (payloadType === "reasoning") {
        const text = itemText(payload);
        const streamedId = deliveryActivities.get(`${threadId}:reasoning`);
        if (streamedId) {
          if (text.trim()) builder.setActivityText(streamedId, text);
          activityIds.push(streamedId);
          deliveryActivities.delete(`${threadId}:reasoning`);
        } else if (text.trim()) activityIds.push(
          builder.addActivity({
            kind: "reasoning",
            anchor: line.anchor,
            sourceOrder: sourceBase,
            threadId,
            timestamp,
            actor: "agent",
            text,
            payload: jsonValue(payload)
          })
        );
      } else if (["function_call", "custom_tool_call", "local_shell_call", "web_search_call"].includes(payloadType)) {
        const nativeName = payloadType === "web_search_call"
          ? "web_search"
          : asString(payload.name) ?? payloadType;
        const activityId = builder.addActivity({
          kind: "tool-invocation",
          anchor: line.anchor,
          sourceOrder: sourceBase,
          threadId,
          timestamp,
          actor: "agent",
          nativeName,
          toolCapabilities: toolCapabilities(nativeName),
          status: statusFrom(payload.status),
          payload: jsonValue(decodedToolPayload(
            payloadType === "web_search_call"
              ? payload.action ?? payload
              : payload.arguments ?? payload.input ?? payload
          ))
        });
        const callId = asString(payload.call_id) ?? asString(payload.id);
        if (callId) toolCalls.set(callId, activityId);
        activityIds.push(activityId);
      } else if (["function_call_output", "custom_tool_call_output", "local_shell_call_output", "web_search_call_output"].includes(payloadType)) {
        const callId = asString(payload.call_id);
        const targetActivityId = callId ? toolCalls.get(callId) : undefined;
        activityIds.push(
          builder.addActivity({
            kind: "tool-result",
            anchor: line.anchor,
            sourceOrder: sourceBase,
            threadId,
            timestamp,
            actor: "tool",
            status: "unknown",
            text: textFrom(payload.output),
            payload: jsonValue(payload),
            ...(targetActivityId ? { links: [{ relation: "result-of", targetActivityId }] } : {})
          })
        );
      } else if (payloadType === "message") {
        const role = asString(payload.role) ?? "unknown";
        const text = itemText(payload);
        const projected = role === "user" ? projectedHumanText.has(text) : role === "assistant" ? projectedAgentText.has(text) : false;
        if (projected) {
          builder.disposition(line.anchor, "duplicate", [], `response_item ${role} message is represented by event_msg projection`);
          continue;
        }
        const injected = role === "developer" || role === "system" || (role === "user" && /(?:AGENTS\.md|<environment_context>|<INSTRUCTIONS>|<turn_aborted>)/iu.test(text));
        if (role === "assistant" || role === "user" || injected) {
          const kind = role === "assistant" ? "agent-output" : injected ? "context-injection" : "human-input";
          activityIds.push(
            builder.addActivity({
              kind,
              anchor: line.anchor,
              sourceOrder: sourceBase,
              threadId,
              timestamp,
              actor: role === "assistant" ? "agent" : injected ? "system" : "human",
              text,
              payload: jsonValue(payload)
            })
          );
          if (kind === "human-input") metadata.title ??= text.slice(0, 120);
        } else {
          builder.unclassified(line, `unknown Codex message role: ${role}`);
          continue;
        }
      } else if (payloadType === "agent_message") {
        const text = itemText(payload);
        activityIds.push(
          builder.addActivity({
            kind: "agent-output",
            anchor: line.anchor,
            sourceOrder: sourceBase,
            threadId,
            timestamp,
            actor: "agent",
            text,
            payload: jsonValue(payload)
          })
        );
      } else {
        builder.unclassified(line, `unknown Codex response item: ${payloadType}`);
        continue;
      }
    } else if (recordType === "turn_context") {
      const model = asString(payload.model);
      if (model) builder.models.add(model);
      activityIds.push(
        builder.addActivity({
          kind: "state-transition",
          anchor: line.anchor,
          sourceOrder: sourceBase,
          threadId,
          timestamp,
          actor: "system",
          nativeName: "turn-context",
          payload: jsonValue(payload)
        })
      );
    } else if (recordType === "compacted") {
      activityIds.push(
        builder.addActivity({
          kind: "state-transition",
          anchor: line.anchor,
          sourceOrder: sourceBase,
          threadId,
          timestamp,
          actor: "system",
          nativeName: "compaction",
          payload: jsonValue(record)
        })
      );
    } else if (recordType === "world_state") {
      builder.disposition(line.anchor, "metadata", [], "world state retained in Source Evidence");
      continue;
    } else if (recordType === "inter_agent_communication_metadata") {
      activityIds.push(
        builder.addActivity({
          kind: "state-transition",
          anchor: line.anchor,
          sourceOrder: sourceBase,
          threadId,
          timestamp,
          actor: "system",
          nativeName: "inter-agent-communication",
          payload: jsonValue(record)
        })
      );
    } else {
      builder.unclassified(line, `unknown Codex record type: ${recordType}`);
      continue;
    }

    if (activityIds.length > 0) builder.disposition(line.anchor, "canonical", activityIds);
    else builder.disposition(line.anchor, "transport", [], `${recordType}/${payloadType} contained no renderable content`);
    if (recordType === "event_msg" && ["task_complete", "turn_aborted"].includes(payloadType)) {
      builder.setCurrentTurn(threadId, undefined);
    }
  }
}

async function interpret(candidate: DiscoveredJourney, bundle: SourceBundleView) {
  const builder = new InterpretationBuilder();
  const metadata: Record<string, string | undefined> = {
    nativeSessionId: candidate.nativeSessionId,
    title: candidate.title,
    workspace: candidate.workspace,
    sourceAgentVersion: candidate.sourceAgentVersion,
    startedAt: candidate.startedAt,
    parentNativeSessionId: asString(candidate.locator.parentNativeSessionId)
  };
  const toolCalls = new Map<string, string>();
  const deliveryActivities = new Map<string, string>();
  const mainPath = asString(candidate.locator.mainPath) ?? candidate.relativePaths[0];
  if (!mainPath) throw new Error("Codex candidate has no rollout file");

  for (const [fileIndex, relativePath] of candidate.relativePaths.entries()) {
    const metaLine = parseJsonLines(relativePath, bundle.readText(relativePath)).find(({ value }) => value?.type === "session_meta");
    const childId = asString(asRecord(metaLine?.value?.payload)?.id) ?? asString(asRecord(metaLine?.value?.payload)?.session_id);
    const threadId = relativePath === mainPath ? "main" : `agent:${childId ?? fileIndex}`;
    parseCodexFile(relativePath, fileIndex, threadId, bundle, builder, metadata, toolCalls, deliveryActivities);
  }

  return builder.build({
    adapterId: manifest.id,
    adapterVersion: manifest.version,
    sourceAgent: manifest.sourceAgent,
    nativeSessionId: metadata.nativeSessionId ?? candidate.nativeSessionId,
    ...(metadata.parentNativeSessionId ? { parentNativeSessionId: metadata.parentNativeSessionId } : {}),
    ...(metadata.title ? { title: metadata.title } : {}),
    ...(metadata.workspace ? { workspace: metadata.workspace } : {}),
    ...(metadata.gitBranch ? { gitBranch: metadata.gitBranch } : {}),
    ...(metadata.sourceAgentVersion ? { sourceAgentVersion: metadata.sourceAgentVersion } : {}),
    ...(metadata.modelProvider ? { modelProvider: metadata.modelProvider } : {}),
    ...(metadata.startedAt ? { startedAt: metadata.startedAt } : {})
  });
}

export const codexCliAdapter: SourceAdapterPlugin = { manifest, discover, interpret };
