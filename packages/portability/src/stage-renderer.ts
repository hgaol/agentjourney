import type {
  ActivityDocument,
  RendererIntentDocument,
  RendererTreeDocument,
  RendererTreeNodeDocument,
  ReviewAnnotationDocument,
  StageDocument,
} from "@agentjourney/contracts";

type StageRenderKind = "review" | "replay" | "incremental" | "render-tree";

type StageRendererOptions = {
  root: HTMLElement;
  assets?: Readonly<Record<string, string>>;
  onIntent: (intent: RendererIntentDocument) => void;
  onRendered: (kind: StageRenderKind) => void;
};

/** This factory is also serialized into standalone HTML. Keep runtime dependencies inside it. */
export function createStageRenderer({
  root,
  assets = {},
  onIntent,
  onRendered,
}: StageRendererOptions) {
  const document = root.ownerDocument;
  let renderedActivities = new Map<string, ActivityDocument>();
  let renderedAnnotations = new Map<string, ReviewAnnotationDocument>();
  let renderedQuery = "";
  let renderedSelectedActivityId: string | undefined;
  const labels: Record<string, string> = {
    "human-input": "You",
    "context-injection": "Context",
    "agent-output": "Agent",
    reasoning: "Reasoning",
    "tool-invocation": "Tool call",
    "tool-result": "Tool result",
    "approval-request": "Approval requested",
    "approval-decision": "Approval decision",
    "state-transition": "State",
    "usage-observation": "Usage",
    artifact: "Artifact",
    diagnostic: "Diagnostic",
    unclassified: "Unclassified",
  };
  const productNames: Record<string, string> = {
    "claude-code": "Claude Code",
    "codex-cli": "OpenAI Codex",
    pi: "Pi",
    "github-copilot-cli": "GitHub Copilot CLI",
  };
  function node<Tag extends keyof HTMLElementTagNameMap>(
    tag: Tag,
    className?: string | null,
    text?: string,
  ) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function bindIntent(
    element: HTMLElement,
    intent: RendererIntentDocument,
  ): void {
    const nativeButton = element instanceof HTMLButtonElement;
    if (nativeButton) element.type = "button";
    else element.tabIndex = 0;
    element.onclick = (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest("button,a,input,summary") &&
        !nativeButton
      )
        return;
      if (!nativeButton && event.detail > 0 && document.getSelection()?.toString()) return;
      onIntent(intent);
    };
    if (!nativeButton) {
      element.onkeydown = (event) => {
        if (
          event.target !== element ||
          (event.key !== "Enter" && event.key !== " ")
        )
          return;
        event.preventDefault();
        onIntent(intent);
      };
    }
  }

  function readableTime(value: string) {
    if (!value) return "";
    try {
      return new Date(value).toLocaleString();
    } catch {
      return value;
    }
  }
  function readableClock(value: string) {
    if (!value) return "";
    try {
      return new Date(value).toLocaleTimeString(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    } catch {
      return value;
    }
  }
  function compactWorkspace(value: string | undefined) {
    return String(value || "workspace unknown").replace(
      /^\/home\/[^/]+(?=\/|$)/u,
      "~",
    );
  }
  function reasoningLevel(payload: ActivityDocument["payload"]) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      return undefined;
    const collaboration =
      payload.collaboration_mode &&
      typeof payload.collaboration_mode === "object" &&
      !Array.isArray(payload.collaboration_mode)
        ? payload.collaboration_mode
        : {};
    const settings =
      collaboration.settings &&
      typeof collaboration.settings === "object" &&
      !Array.isArray(collaboration.settings)
        ? collaboration.settings
        : {};
    return (
      payload.reasoningEffort ??
      payload.thinkingLevel ??
      payload.model_reasoning_effort ??
      settings.reasoning_effort
    );
  }
  function appendHighlighted(parent: HTMLElement, text: string, query: string) {
    if (!query) {
      parent.append(document.createTextNode(text));
      return;
    }
    const lower = text.toLocaleLowerCase(),
      needle = query.toLocaleLowerCase();
    let cursor = 0,
      index = lower.indexOf(needle);
    while (index >= 0) {
      parent.append(document.createTextNode(text.slice(cursor, index)));
      parent.append(
        node("mark", null, text.slice(index, index + query.length)),
      );
      cursor = index + query.length;
      index = lower.indexOf(needle, cursor);
    }
    parent.append(document.createTextNode(text.slice(cursor)));
  }
  function appendInline(parent: HTMLElement, text: string, query: string) {
    const pattern =
      /(\x60[^\x60]+\x60|\*\*[^*]+\*\*|https?:\/\/[^\s)]+|\[[^\]]+\]\([^)]+\)|(?:\/[A-Za-z0-9_.@~+:-]+)+(?:[A-Za-z0-9_.@~+:-]+)?|(?:[A-Za-z0-9_.@+-]+\/)+[A-Za-z0-9_.@+:-]*)/g;
    let cursor = 0;
    for (const match of String(text).matchAll(pattern)) {
      const index = match.index ?? 0;
      if (index > cursor)
        appendHighlighted(parent, String(text).slice(cursor, index), query);
      const raw = match[0];
      let shown = raw,
        className = "path-token",
        tag: "code" | "span" | "strong" = "span";
      if (raw.charCodeAt(0) === 96) {
        shown = raw.slice(1, -1);
        className = "inline-code";
        tag = "code";
      } else if (raw.startsWith("**")) {
        shown = raw.slice(2, -2);
        className = "markdown-strong";
        tag = "strong";
      } else if (raw.startsWith("http://") || raw.startsWith("https://")) {
        className = "link-token";
      } else if (raw.startsWith("[")) {
        shown = raw.slice(1, raw.indexOf("]"));
        className = "link-token";
      }
      const token = node(tag, className);
      appendHighlighted(token, shown, query);
      parent.append(token);
      cursor = index + raw.length;
    }
    if (cursor < String(text).length)
      appendHighlighted(parent, String(text).slice(cursor), query);
  }
  function appendMarkdown(parent: HTMLElement, text: string, query: string) {
    const lines = String(text).split(/\r?\n/);
    let codeLines: string[] | null = null;
    for (const line of lines) {
      if (line.startsWith(String.fromCharCode(96, 96, 96))) {
        if (codeLines === null) codeLines = [];
        else {
          const pre = node("pre", "markdown-code");
          const code = node("code");
          appendHighlighted(code, codeLines.join("\n"), query);
          pre.append(code);
          parent.append(pre);
          codeLines = null;
        }
        continue;
      }
      if (codeLines !== null) {
        codeLines.push(line);
        continue;
      }
      const heading = /^(#{1,4})\s+(.*)$/.exec(line);
      const bullet = /^([-*]|\d+[.)])\s+(.*)$/.exec(line);
      const element = heading
        ? node(
            heading[1]?.length === 1
              ? "h3"
              : heading[1]?.length === 2
                ? "h4"
                : heading[1]?.length === 3
                  ? "h5"
                  : "h6",
            "markdown-heading",
          )
        : bullet
          ? node("div", "markdown-bullet")
          : node("div", "markdown-line");
      if (bullet) {
        element.append(
          node(
            "span",
            "markdown-list-marker",
            bullet[1] === "-" || bullet[1] === "*" ? "•" : bullet[1],
          ),
        );
        const content = node("span", "markdown-list-content");
        appendInline(content, bullet[2] ?? "", query);
        element.append(content);
      } else appendInline(element, heading?.[2] ?? line, query);
      parent.append(element);
    }
    if (codeLines !== null) {
      const pre = node("pre", "markdown-code");
      pre.textContent = codeLines.join("\n");
      parent.append(pre);
    }
  }
  const allowedTreeTags = new Set([
    "div",
    "main",
    "section",
    "article",
    "header",
    "footer",
    "h1",
    "h2",
    "h3",
    "h4",
    "p",
    "span",
    "pre",
    "code",
    "details",
    "summary",
    "ul",
    "ol",
    "li",
    "button",
    "img",
  ]);
  function renderTreeNode(value: RendererTreeNodeDocument): HTMLElement {
    if (!value || !allowedTreeTags.has(value.tag))
      return node("div", "empty", "Invalid renderer node");
    const element = node(value.tag, value.className, value.text);
    if (value.title) element.title = value.title;
    if (value.tag === "img") {
      const asset = value.assetPath && Object.hasOwn(assets, value.assetPath) ? assets[value.assetPath] : undefined;
      if (element instanceof HTMLImageElement) {
        if (asset) element.src = asset;
        element.alt = value.title ?? "";
      }
    }
    if (value.intent) {
      element.dataset.activityId = value.intent.activityId;
      bindIntent(element, value.intent);
    }
    for (const child of value.children || [])
      element.append(renderTreeNode(child));
    return element;
  }
  function conciseToolArgument(payload: ActivityDocument["payload"]) {
    if (payload === undefined || payload === null) return "";
    if (typeof payload === "string") return payload.slice(0, 260);
    if (typeof payload !== "object" || Array.isArray(payload))
      return String(payload).slice(0, 260);
    for (const key of [
      "command",
      "cmd",
      "file_path",
      "path",
      "pattern",
      "query",
      "url",
    ]) {
      if (typeof payload[key] === "string") return payload[key].slice(0, 260);
    }
    const text = JSON.stringify(payload);
    return text === "{}" ? "" : text.slice(0, 260);
  }
  function toolTimeout(payload: ActivityDocument["payload"]) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      return "";
    const value = payload.timeout;
    if (typeof value !== "number" && typeof value !== "string") return "";
    const shown = String(value).trim();
    return shown
      ? "(timeout " + shown + (String(Number(shown)) === shown ? "s" : "") + ")"
      : "";
  }
  function evidencedDuration(start?: string, end?: string) {
    if (!start || !end) return "";
    const elapsed = Date.parse(end) - Date.parse(start);
    return Number.isFinite(elapsed) && elapsed >= 0
      ? "Took " + (elapsed / 1000).toFixed(1) + "s"
      : "";
  }
  function nativeToolElapsed(start?: string, end?: string) {
    if (!start || !end) return "";
    const elapsed = Date.parse(end) - Date.parse(start);
    return Number.isFinite(elapsed) && elapsed >= 10000
      ? Math.floor(elapsed / 1000) + "s"
      : "";
  }
  function nativeToolSummary(
    activity: ActivityDocument,
    result: ActivityDocument | undefined,
    query: string,
  ) {
    const summary = node("div", "tool-native-summary");
    const payload =
      activity.payload &&
      typeof activity.payload === "object" &&
      !Array.isArray(activity.payload)
        ? activity.payload
        : {};
    if (
      String(activity.nativeName || "").toLocaleLowerCase() ===
        "report_intent" &&
      typeof payload.intent === "string"
    ) {
      appendHighlighted(summary, 'intent: "' + payload.intent + '"', query);
      if (result) {
        appendHighlighted(
          summary,
          " " +
            (String(result.text || "").split(/\r?\n/)[0] || "Intent logged"),
          query,
        );
      }
      return summary;
    }
    if (typeof payload.description === "string") {
      const description = node("span", "tool-description");
      appendHighlighted(description, payload.description, query);
      summary.append(description);
    }
    if (result?.text) {
      const normalized = String(result.text).replace(/\r?\n$/u, "");
      const count = normalized ? normalized.split(/\r?\n/u).length : 0;
      if (count) {
        summary.append(
          node(
            "span",
            "tool-line-count",
            count + " " + (count === 1 ? "line" : "lines") + "…",
          ),
        );
      }
    }
    const elapsed = nativeToolElapsed(activity.timestamp, result?.timestamp);
    if (elapsed) summary.append(node("span", "tool-native-elapsed", elapsed));
    return summary.childNodes.length ? summary : null;
  }
  function renderActivity(
    activity: ActivityDocument,
    annotation: ReviewAnnotationDocument | undefined,
    query: string,
    selectedActivityId?: string,
    duration?: string,
    linkedToolResult?: ActivityDocument,
  ) {
    const container = node("article", "activity");
    container.dataset.kind = activity.kind;
    container.dataset.thread = activity.threadId;
    container.dataset.activityId = activity.id;
    if (activity.nativeName)
      container.dataset.nativeName = activity.nativeName.toLocaleLowerCase();
    if (activity.toolCapabilities?.length)
      container.dataset.capabilities = activity.toolCapabilities.join(" ");
    if (activity.status) container.dataset.status = activity.status;
    if (activity.id === selectedActivityId) container.classList.add("selected");
    const markers: Record<string, string> = {
      "human-input": "❯",
      "agent-output": "◆",
      reasoning: "∟",
      "context-injection": "∟",
      "tool-invocation": "●",
      "tool-result": "└",
      "approval-request": "?",
      "approval-decision": "✓",
      "state-transition": "·",
      "usage-observation": "·",
      artifact: "◇",
      diagnostic: "!",
      unclassified: "?",
    };
    container.append(
      node("span", "activity-marker", markers[activity.kind] || "·"),
    );
    bindIntent(container, { type: "seek-activity", activityId: activity.id });
    const head = node("div", "activity-head");
    head.append(
      node("span", "activity-kind", labels[activity.kind] || activity.kind),
    );
    if (activity.nativeName)
      head.append(node("span", "native-name", activity.nativeName));
    for (const capability of activity.toolCapabilities || [])
      head.append(node("span", "capability", capability));
    if (activity.status) head.append(node("span", "status", activity.status));
    const annotate = node(
      "button",
      "annotate" + (annotation?.note ? " has-note" : ""),
      annotation?.bookmarked ? "★" : "☆",
    );
    annotate.type = "button";
    annotate.title = "Bookmark or annotate";
    annotate.onclick = (event) => {
      event.stopPropagation();
      onIntent({ type: "annotate-activity", activityId: activity.id });
    };
    head.append(annotate);
    if (activity.timestamp) {
      const time = node("time", "activity-time");
      time.append(
        node("span", "activity-time-full", readableTime(activity.timestamp)),
        node("span", "activity-time-clock", readableClock(activity.timestamp)),
      );
      head.append(time);
    }
    container.append(head);
    if (activity.text) {
      const collapsible =
        activity.kind === "reasoning" || activity.kind === "context-injection";
      let renderedText = activity.text,
        nativeReasoningTitle = "";
      if (activity.kind === "reasoning") {
        const lines = String(activity.text).split(/\r?\n/);
        const firstIndex = lines.findIndex((line) => line.trim());
        const firstLine =
          firstIndex >= 0 ? (lines[firstIndex] ?? "").trim() : "";
        if (firstLine && firstLine.length <= 120) {
          nativeReasoningTitle = firstLine
            .replace(/^#{1,4}\s+/, "")
            .replace(/^\*\*(.*)\*\*$/, "$1");
          renderedText = lines
            .slice(firstIndex + 1)
            .join("\n")
            .replace(/^\s*\n/, "");
        }
      }
      const text = node("div", "activity-text");
      if (renderedText) appendMarkdown(text, renderedText, query);
      if (collapsible) {
        const details = node("details", "collapsed-activity");
        const summary = node("summary");
        summary.append(
          node(
            "span",
            "reasoning-generic-label",
            activity.kind === "reasoning"
              ? "Show reasoning"
              : "Show injected context",
          ),
        );
        const nativeTitle = node("span", "reasoning-native-title");
        appendHighlighted(
          nativeTitle,
          nativeReasoningTitle || "Thinking",
          query,
        );
        summary.append(nativeTitle);
        details.append(summary);
        if (renderedText) details.append(text);
        if (
          (query &&
            activity.text
              .toLocaleLowerCase()
              .includes(query.toLocaleLowerCase())) ||
          getComputedStyle(root)
            .getPropertyValue("--stage-expand-reasoning")
            .trim() === "1"
        )
          details.open = true;
        container.append(details);
      } else container.append(text);
    }
    if (activity.kind === "tool-invocation") {
      const nativeSummary = nativeToolSummary(
        activity,
        linkedToolResult,
        query,
      );
      if (nativeSummary) container.append(nativeSummary);
      const argument = conciseToolArgument(activity.payload);
      if (argument) {
        const detail = node("div", "tool-argument");
        appendInline(detail, argument, query);
        const timeout = toolTimeout(activity.payload);
        if (timeout) detail.append(node("span", "tool-timeout", timeout));
        container.append(detail);
      }
    }
    if (duration) container.append(node("div", "tool-duration", duration));
    if (annotation?.note)
      container.append(node("div", "review-note", annotation.note));
    if (activity.payload !== undefined) {
      const details = node("details", "activity-payload");
      const summary = node("summary", null, "Source detail");
      const pre = node("pre", null, JSON.stringify(activity.payload, null, 2));
      details.append(summary, pre);
      container.append(details);
    }
    const evidence = node("button", "evidence", activity.evidenceAnchor);
    evidence.type = "button";
    evidence.onclick = (event) => {
      event.stopPropagation();
      onIntent({ type: "open-evidence", activityId: activity.id });
    };
    container.append(evidence);
    return container;
  }
  function render(
    documentValue: StageDocument,
    rendererTree?: RendererTreeDocument,
  ) {
    root.replaceChildren();
    if (rendererTree?.root) {
      root.append(renderTreeNode(rendererTree.root));
      onRendered("render-tree");
      return;
    }
    const stage = node("main", "stage");
    const nativeTabs = node("nav", "stage-native-tabs");
    for (const [index, label] of [
      "Current",
      "Sessions",
      "Issues",
      "Pull requests",
      "Gists",
    ].entries()) {
      nativeTabs.append(node("span", index === 0 ? "active" : "", label));
    }
    stage.append(nativeTabs);
    const heading = node("header", "stage-head");
    heading.append(node("span", "brand-mark"));
    const titleWrap = node("div", "stage-heading-copy");
    const productLine = node("div", "stage-product-line");
    productLine.append(
      node(
        "h1",
        "stage-title",
        productNames[documentValue.sourceAgent] || documentValue.sourceAgent,
      ),
    );
    if (documentValue.sourceAgentVersion)
      productLine.append(
        node(
          "span",
          "stage-version",
          "v" + documentValue.sourceAgentVersion.replace(/^v/, ""),
        ),
      );
    titleWrap.append(productLine);
    const runtime =
      documentValue.models?.[0] || documentValue.modelProvider || "";
    if (runtime) titleWrap.append(node("div", "stage-runtime", runtime));
    if (documentValue.workspace)
      titleWrap.append(
        node(
          "div",
          "stage-workspace",
          compactWorkspace(documentValue.workspace),
        ),
      );
    if (documentValue.title)
      titleWrap.append(node("div", "stage-session-title", documentValue.title));
    const piHelp = node("div", "stage-native-pi-help");
    const piHelpLine = node("div", "stage-native-pi-help-line");
    for (const [key, detail] of [
      ["escape", " interrupt · "],
      ["ctrl+c/ctrl+d", " clear/exit · "],
      ["/", " commands · "],
      ["!", " bash · "],
      ["ctrl+o", " more"],
    ]) {
      piHelpLine.append(
        node("span", "stage-native-pi-key", key),
        document.createTextNode(detail ?? ""),
      );
    }
    piHelp.append(
      piHelpLine,
      node(
        "div",
        "stage-native-pi-help-more",
        "Press ctrl+o to show full startup help and loaded resources.",
      ),
    );
    titleWrap.append(piHelp);
    heading.append(titleWrap);
    heading.append(
      node(
        "span",
        "stage-redaction",
        documentValue.presentation.redacted ? "masked" : "unredacted",
      ),
    );
    stage.append(heading);
    const { activities } = documentValue;
    const effortValue = [...activities]
      .reverse()
      .map((activity) => reasoningLevel(activity.payload))
      .find((value) => typeof value === "string");
    if (effortValue)
      stage.dataset.thinkingLevel = String(effortValue).toLocaleLowerCase();
    const permissionValue = [...activities]
      .reverse()
      .map((activity) =>
        activity.payload &&
        typeof activity.payload === "object" &&
        !Array.isArray(activity.payload)
          ? (activity.payload.permissionMode ??
            activity.payload.approval_policy)
          : undefined,
      )
      .find((value) => typeof value === "string");
    if (
      activities.length === 0 &&
      !documentValue.presentation.simulatedInputDraft
    )
      stage.append(
        node("div", "empty", "No canonical activity in this interpretation."),
      );
    const annotations = new Map(
      (documentValue.annotations || []).map((item) => [
        item.evidenceAnchor,
        item,
      ]),
    );
    renderedAnnotations = annotations;
    renderedQuery = documentValue.presentation.searchQuery || "";
    renderedSelectedActivityId = documentValue.presentation.selectedActivityId;
    const turns = new Map<string, StageDocument["turns"][number]>();
    for (const turn of documentValue.turns || []) {
      if (turn.activityIds[0]) turns.set(turn.activityIds[0], turn);
    }
    const activitiesById = new Map(
      activities.map((activity) => [activity.id, activity]),
    );
    renderedActivities = activitiesById;
    const toolResultsByInvocation = new Map<string, ActivityDocument>();
    for (const result of activities) {
      if (result.kind !== "tool-result") continue;
      const invocationId = result.links?.find(
        (link) => link.relation === "result-of",
      )?.targetActivityId;
      if (invocationId && !toolResultsByInvocation.has(invocationId))
        toolResultsByInvocation.set(invocationId, result);
    }
    let lastThread;
    let group: HTMLDetailsElement | undefined;
    let groupSize = 0;
    for (const activity of activities) {
      const turn = turns.get(activity.id);
      if (turn || activity.threadId !== lastThread || activity.kind !== "unclassified") group = undefined;
      if (turn)
        stage.append(
          node(
            "div",
            "turn-marker",
            (turn.boundaryProvenance === "evidenced"
              ? "Evidenced"
              : "Inferred") + " turn",
          ),
        );
      if (activity.threadId !== lastThread) {
        stage.append(
          node(
            "div",
            "thread",
            activity.threadId === "main" ? "Main journey" : activity.threadId,
          ),
        );
        lastThread = activity.threadId;
      }
      const invocationId =
        activity.kind === "tool-result"
          ? activity.links?.find((link) => link.relation === "result-of")
              ?.targetActivityId
          : undefined;
      const invocation = invocationId
        ? activitiesById.get(invocationId)
        : undefined;
      const duration = evidencedDuration(
        invocation?.timestamp,
        activity.timestamp,
      );
      if (activity.kind === "unclassified" && documentValue.presentation.view === "review") {
        if (!group) {
          group = node("details", "unclassified-group");
          group.append(node("summary"));
          stage.append(group);
          groupSize = 0;
        }
        groupSize++;
        group.firstElementChild!.textContent = groupSize + " unclassified " + (groupSize === 1 ? "event" : "events");
        if (renderedQuery && activity.text?.toLowerCase().includes(renderedQuery.toLowerCase())) group.open = true;
      }
      (group ?? stage).append(
        renderActivity(
          activity,
          annotations.get(activity.evidenceAnchor),
          documentValue.presentation.searchQuery || "",
          documentValue.presentation.selectedActivityId,
          duration,
          toolResultsByInvocation.get(activity.id),
        ),
      );
    }
    stage.append(
      node(
        "div",
        "stage-native-workspace",
        compactWorkspace(documentValue.workspace),
      ),
    );
    const nativeComposer = node("div", "stage-native-composer");
    const nativeEntry = node("span", "stage-native-composer-entry");
    nativeEntry.append(
      node(
        "span",
        "stage-native-composer-draft",
        documentValue.presentation.simulatedInputDraft?.text || "",
      ),
      node("i"),
    );
    nativeComposer.dataset.typing = documentValue.presentation
      .simulatedInputDraft
      ? "true"
      : "false";
    nativeComposer.dataset.draftActivityId =
      documentValue.presentation.simulatedInputDraft?.activityId || "";
    nativeComposer.append(
      node("span", "stage-native-composer-marker", "❯"),
      nativeEntry,
    );
    stage.append(nativeComposer);
    const nativeFooter = node("footer", "stage-native-footer");
    const nativeHelp = node("span", "stage-native-footer-help");
    nativeHelp.append(
      node("strong", "stage-native-footer-key", "←"),
      document.createTextNode(" open sidebar · "),
      node("strong", "stage-native-footer-key", "/"),
      document.createTextNode(" commands · "),
      node("strong", "stage-native-footer-key", "?"),
      document.createTextNode(" help · "),
      node("strong", "stage-native-footer-key", "tab"),
      document.createTextNode(" next tab"),
    );
    const nativeModel = node("span", "stage-native-footer-model");
    nativeModel.append(
      node(
        "span",
        "stage-native-footer-model-name",
        documentValue.models?.[0] || "model unknown",
      ),
    );
    if (effortValue) {
      const effortLabels: Record<string, string> = {
        xhigh: "Extra High",
        high: "High",
        medium: "Medium",
        low: "Low",
        minimal: "Minimal",
        none: "None",
        max: "Max",
      };
      nativeModel.append(
        node("span", "stage-native-footer-separator", " · "),
        node(
          "span",
          "stage-native-footer-effort",
          effortLabels[effortValue] || effortValue,
        ),
      );
    }
    if (documentValue.gitBranch)
      nativeModel.append(
        node(
          "span",
          "stage-native-footer-branch",
          " · " + documentValue.gitBranch,
        ),
      );
    const permissionLabels: Record<string, string> = {
      "on-request": "Ask for approval",
      never: "Never ask for approval",
      untrusted: "Ask for untrusted commands",
    };
    const nativePermission = node("span", "stage-native-footer-permission");
    if (permissionValue === "bypassPermissions")
      nativePermission.append(
        node(
          "strong",
          "stage-native-footer-permission-mode",
          "›› bypass permissions on",
        ),
        node(
          "span",
          "stage-native-footer-permission-help",
          " (shift+tab to cycle) · ← for agents",
        ),
      );
    else
      nativePermission.textContent = permissionValue
        ? (permissionLabels[permissionValue] ?? permissionValue)
        : "";
    nativeFooter.append(
      nativeHelp,
      node(
        "span",
        "stage-native-footer-workspace",
        compactWorkspace(documentValue.workspace),
      ),
      nativeModel,
      nativePermission,
    );
    stage.append(nativeFooter);
    root.append(stage);
    onRendered(documentValue.presentation.view);
  }

  function renderInputDraft(value: { activityId: string; text: string }) {
    const composer = root.querySelector<HTMLElement>(".stage-native-composer"),
      draft = root.querySelector(".stage-native-composer-draft");
    if (
      !composer ||
      !draft ||
      composer.dataset.draftActivityId !== value.activityId
    )
      return false;
    draft.textContent = value.text || "";
    composer.dataset.typing = "true";
    onRendered("incremental");
    return true;
  }
  function renderActivityUpdate(value: { activityId: string; text: string }) {
    const activity = renderedActivities.get(value.activityId),
      current = [...root.querySelectorAll<HTMLElement>(".activity")].find(
        (element) => element.dataset.activityId === value.activityId,
      );
    if (!activity || !current) return false;
    const updated = { ...activity, text: value.text || "" };
    const replacement = renderActivity(
      updated,
      renderedAnnotations.get(updated.evidenceAnchor),
      renderedQuery,
      renderedSelectedActivityId,
      undefined,
      undefined,
    );
    current.replaceWith(replacement);
    renderedActivities.set(updated.id, updated);
    onRendered("incremental");
    return true;
  }

  function revealActivity(id: string | undefined): boolean {
    if (id === undefined) return false;
    const next = root.querySelector<HTMLElement>(`[data-activity-id="${CSS.escape(id)}"]`);
    const group = next?.closest<HTMLDetailsElement>("details.unclassified-group");
    if (group) group.open = true;
    if (!next?.getClientRects().length) return false;
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
    return true;
  }

  function selectActivity(id: string | undefined): void {
    root.querySelector(".activity.selected")?.classList.remove("selected");
    renderedSelectedActivityId = id;
    if (id === undefined) return;
    root.querySelector(`.activity[data-activity-id="${CSS.escape(id)}"]`)?.classList.add("selected");
    revealActivity(id);
  }

  return { render, renderInputDraft, renderActivityUpdate, selectActivity, revealActivity };
}
