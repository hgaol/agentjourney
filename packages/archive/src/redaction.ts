import type { ActivityDocument, JsonValue } from "@agentjourney/contracts";

export interface SensitiveMatch {
  kind: string;
  start: number;
  length: number;
}

const PATTERNS: Array<{ kind: string; pattern: RegExp }> = [
  { kind: "openai-style-key", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/gu },
  { kind: "github-token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/gu },
  { kind: "aws-access-key", pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/gu },
  { kind: "bearer-token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/giu },
  {
    kind: "assigned-secret",
    pattern: /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password)\b\s*[:=]\s*["']?[^\s"']{12,}/giu
  }
];

export function detectSensitiveFindings(text: string): SensitiveMatch[] {
  const matches: SensitiveMatch[] = [];
  for (const { kind, pattern } of PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined || !match[0]) continue;
      matches.push({ kind, start: match.index, length: match[0].length });
    }
  }
  matches.sort((left, right) => left.start - right.start || right.length - left.length);
  return matches.filter((candidate, index) => {
    const previous = matches[index - 1];
    return !previous || candidate.start >= previous.start + previous.length;
  });
}

function maskValue(value: string): string {
  if (value.length <= 8) return "•".repeat(value.length);
  return `${value.slice(0, 3)}${"•".repeat(Math.min(12, value.length - 6))}${value.slice(-3)}`;
}

export function maskSensitiveText(text: string, findings = detectSensitiveFindings(text)): string {
  if (findings.length === 0) return text;
  let output = "";
  let cursor = 0;
  for (const finding of findings) {
    if (finding.start < cursor) continue;
    output += text.slice(cursor, finding.start);
    output += maskValue(text.slice(finding.start, finding.start + finding.length));
    cursor = finding.start + finding.length;
  }
  return output + text.slice(cursor);
}

function mapChanged<T>(items: T[], transform: (item: T) => T): T[] {
  let result = items;
  for (const [index, item] of items.entries()) {
    const updated = transform(item);
    if (updated === item) continue;
    if (result === items) result = items.slice();
    result[index] = updated;
  }
  return result;
}

function redactObject(object: Record<string, JsonValue>): Record<string, JsonValue> {
  let result = object;
  for (const key of Object.keys(object)) {
    const child = object[key]!;
    const updated = redactJsonValue(child);
    if (updated === child) continue;
    if (result === object) result = { ...object };
    result[key] = updated;
  }
  return result;
}

export function redactJsonValue(value: JsonValue): JsonValue {
  if (typeof value === "string") return maskSensitiveText(value);
  if (Array.isArray(value)) return mapChanged(value, redactJsonValue);
  if (value && typeof value === "object") return redactObject(value);
  return value;
}

export function redactActivities(activities: ActivityDocument[]): ActivityDocument[] {
  return mapChanged(activities, (activity) => {
    const text = activity.text === undefined ? undefined : maskSensitiveText(activity.text);
    const payload = activity.payload === undefined ? undefined : redactJsonValue(activity.payload);
    const sourceExtensions = activity.sourceExtensions && redactObject(activity.sourceExtensions);
    const deliveryTrace = activity.deliveryTrace && mapChanged(activity.deliveryTrace, (chunk) => {
      const masked = maskSensitiveText(chunk.text);
      return masked === chunk.text ? chunk : { ...chunk, text: masked };
    });

    if (text === activity.text && payload === activity.payload &&
        sourceExtensions === activity.sourceExtensions && deliveryTrace === activity.deliveryTrace) {
      return activity;
    }
    return {
      ...activity,
      ...(text !== undefined && { text }),
      ...(payload !== undefined && { payload }),
      ...(sourceExtensions && { sourceExtensions }),
      ...(deliveryTrace && { deliveryTrace })
    };
  });
}
