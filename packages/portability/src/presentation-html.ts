import {
  canAutoPlayReplay,
  deriveReplayFrames,
  type ReplayFrame,
  type ReplayStreamMode
} from "@agentjourney/activity-graph";
import type { StageDocument } from "@agentjourney/contracts";
import type { RendererPlugin } from "@agentjourney/plugin-sdk";
import {
  buildNativeStageCss,
  mountStageSurface,
  projectStageDocument,
  safeStagePackageCss,
  STAGE_FACTORY_SOURCE
} from "./interactive-stage.js";
import { createStageRenderer } from "./stage-renderer.js";

function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeCss(css: string): string {
  return css
    .replace(/@import[^;]+;/giu, "")
    .replace(/url\s*\([^)]*\)/giu, "none")
    .replace(/expression\s*\([^)]*\)/giu, "")
    .replaceAll("</style", "<\\/style");
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

interface ExportReplayPlan {
  frames: ReplayFrame[];
  canAutoPlay: boolean;
}

function replayPlans(stage: StageDocument): Record<string, ExportReplayPlan> {
  const plans: Record<string, ExportReplayPlan> = {};
  for (const streamMode of ["events", "recorded", "simulated"] satisfies ReplayStreamMode[]) {
    for (const simulateHumanInput of [false, true]) {
      const frames = deriveReplayFrames(stage.activities, { streamMode, simulateHumanInput });
      plans[`${streamMode}:${simulateHumanInput ? "typed" : "instant"}`] = {
        frames,
        canAutoPlay: canAutoPlayReplay(frames, streamMode)
      };
    }
  }
  return plans;
}

export interface PresentationData {
  stage: StageDocument;
  rendererName: string;
  stageCss: string;
  packageCss: string;
  replayPlans: Record<string, ExportReplayPlan>;
}

export function createPresentationData(stage: StageDocument, renderer: RendererPlugin, bundled = false): PresentationData {
  return {
    stage,
    rendererName: renderer.manifest.displayName,
    stageCss: buildNativeStageCss(bundled ? renderer.css : ""),
    packageCss: bundled ? "" : safeCss(renderer.css),
    replayPlans: replayPlans(stage)
  };
}

const SHELL_CSS = `
.presentation-shell {
  color-scheme: light;
  --paper: #f6f5ee;
  --panel: #fffef9;
  --line: #d4dbd1;
  --ink: #1a302a;
  --muted: #53675e;
  --accent: #255e4c;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: 100%;
  height: 100%;
  overflow: hidden;
  padding: 8px;
  gap: 6px;
  background: var(--paper);
  color: var(--ink);
  font: 12px/1.4 system-ui, sans-serif;
}
.presentation-shell, .presentation-shell * { box-sizing: border-box; }
.export-head, .transport {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 7px;
  padding: 7px 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel);
}
.export-head { flex-wrap: wrap; min-height: 39px; }
.export-head strong { min-width: 8ch; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.export-head code { color: var(--accent); font-weight: 700; }
.export-head .spacer { flex: 1; }
.badge { padding: 3px 5px; border-radius: 4px; background: #deeee1; color: #245643; font-size: 10px; }
.badge.unsafe { background: #f3dcd5; color: #91392f; }
.stage-wrap { min-height: 0; overflow: hidden; border: 1px solid #444a4d; border-radius: 7px; background: #292c33; }
.stage-wrap > [role=region] { display: block; width: 100%; height: 100%; }
.transport { flex-wrap: wrap; max-height: 40dvh; overflow: auto; }
.transport button, .transport select { flex: none; padding: 4px 6px; min-height: 27px; border: 1px solid var(--line); border-radius: 5px; background: var(--panel); color: var(--ink); font: inherit; font-size: 11px; }
.transport button { cursor: pointer; }
.transport button:hover:not(:disabled), .transport button.active { border-color: #aac5b1; background: #deeee1; color: var(--accent); }
.transport button:disabled, .transport select:disabled { opacity: .5; cursor: default; }
.transport input[type=range] { min-width: 85px; flex: 1 1 110px; accent-color: var(--accent); }
.transport output { min-width: 36px; color: var(--accent); font: 10px ui-monospace, monospace; }
.transport small, .transport label { color: var(--muted); font-size: 10px; }
.transport label { display: flex; align-items: center; gap: 4px; }
.hidden { display: none !important; }
@media (max-width: 530px) {
  .presentation-shell { padding: 5px; }
  .export-head .spacer { display: none; }
  .export-head strong { max-width: 68%; }
}
`;

function presentationMarkup(data: PresentationData): string {
  const { stage } = data;
  const title = stage.title ?? "Untitled Journey";
  const recordedAvailable = stage.fidelity.deliveryTraces;
  return `<style>${SHELL_CSS}</style><div class="presentation-shell" data-export-ready="true">
<header class="export-head"><code>AgentJourney</code><strong>${escapeHtml(title)}</strong><span class="spacer"></span><span>${escapeHtml(data.rendererName)}</span><span class="badge${stage.presentation.redacted ? "" : " unsafe"}">${stage.presentation.redacted ? "Presentation redaction enabled" : "UNREDACTED EXPORT"}</span></header>
<div class="stage-wrap"><div id="agentjourney-export-stage" role="region" aria-label="${escapeHtml(data.rendererName)} Journey Stage"></div></div>
<footer class="transport">
<button id="review" class="active">Review</button><button id="replay">Replay</button><button id="pause" disabled>Ⅱ</button>
<input id="range" aria-label="Replay playhead" type="range" min="0" max="0" value="0"><output id="count">Review</output>
<label>content <select id="stream"><option value="events">Event steps</option><option value="recorded"${recordedAvailable ? "" : " disabled"}>Recorded stream${recordedAvailable ? "" : " · unavailable"}</option><option value="simulated">Simulated TUI stream</option></select></label>
<label>prompt <select id="prompt"><option value="instant">Instant</option><option value="typed" selected>Simulated typing/paste</option></select></label>
<label>timeline <select id="timeline-speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></label>
<label id="stream-speed-wrap" class="hidden">stream <select id="stream-speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option><option value="16">16×</option></select></label>
<label id="typing-speed-wrap">typing <select id="typing-speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></label>
<small id="fidelity">full Review</small>
</footer>
</div>`;
}

export function mountPresentation(host: HTMLElement, data: PresentationData): () => void {
  const shell = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  // The markup template belongs to AgentJourney. Editable text in it is escaped.
  shell.innerHTML = presentationMarkup(data);
  const stageHost = shell.querySelector<HTMLElement>("#agentjourney-export-stage");
  if (!stageHost) throw new Error("Presentation stage is missing");
  const surface = mountStageSurface(stageHost, data.stageCss, safeStagePackageCss(data.packageCss));
  const stop = wirePresentation(shell, surface, data, createStageRenderer, projectStageDocument);
  return () => {
    stop();
    shell.replaceChildren();
  };
}

export function renderPresentationHtml(stage: StageDocument, renderer: RendererPlugin, bundled = false): string {
  return renderPresentationDocument(createPresentationData(stage, renderer, bundled));
}

export function renderPresentationDocument(data: PresentationData): string {
  const title = data.stage.title ?? "Untitled Journey";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none';"><title>${escapeHtml(title)}</title>
<style>html,body,#presentation{margin:0;width:100%;height:100%;overflow:hidden}</style></head>
<body><div id="presentation">${presentationMarkup(data)}</div><script>
${STAGE_FACTORY_SOURCE}
const mountStageSurface = ${mountStageSurface.toString()};
const safeStagePackageCss = ${safeStagePackageCss.toString()};
const projectStageDocument = ${projectStageDocument.toString()};
const wirePresentation = ${wirePresentation.toString()};
const data = ${scriptJson(data)};
const host = document.getElementById("presentation");
const surface = mountStageSurface(host.querySelector("#agentjourney-export-stage"), data.stageCss, safeStagePackageCss(data.packageCss));
wirePresentation(host, surface, data, createStageRenderer, projectStageDocument);
</script></body></html>`;
}

// Also serialized into the offline document. Dependencies are passed explicitly.
function wirePresentation(
  shell: ParentNode,
  surface: ReturnType<typeof mountStageSurface>,
  data: PresentationData,
  createRenderer: typeof createStageRenderer,
  project: typeof projectStageDocument
): () => void {
  function control<T extends HTMLElement>(id: string): T {
    const element = shell.querySelector<T>(`#${id}`);
    if (!element) throw new Error(`Presentation control missing: ${id}`);
    return element;
  }
  const review = control<HTMLButtonElement>("review");
  const replay = control<HTMLButtonElement>("replay");
  const pause = control<HTMLButtonElement>("pause");
  const playhead = control<HTMLInputElement>("range");
  const count = control<HTMLOutputElement>("count");
  const stream = control<HTMLSelectElement>("stream");
  const prompt = control<HTMLSelectElement>("prompt");
  const timelineSpeed = control<HTMLSelectElement>("timeline-speed");
  const streamSpeed = control<HTMLSelectElement>("stream-speed");
  const typingSpeed = control<HTMLSelectElement>("typing-speed");
  const streamSpeedWrap = control("stream-speed-wrap");
  const typingSpeedWrap = control("typing-speed-wrap");
  const fidelity = control("fidelity");
  const activityById = new Map(data.stage.activities.map((activity) => [activity.id, activity]));
  let index = 0;
  let playing = false;
  let reviewing = true;
  let timer: number | undefined;
  let animation: number | undefined;
  let presentedAt = 0;
  let previous: ReplayFrame | undefined;

  const stage = createRenderer({
    root: surface.root,
    onIntent: (intent) => {
      if (intent.type !== "seek-activity") return;
      const target = plan().frames.findIndex(({ activityId }) => activityId === intent.activityId);
      if (target < 0) return;
      stop();
      showFrame(target);
    },
    onRendered: (kind) => {
      if (animation !== undefined) cancelAnimationFrame(animation);
      if (kind !== "review") animation = requestAnimationFrame(() => {
        surface.viewport.scrollTop = surface.viewport.scrollHeight;
      });
    }
  });

  function plan(): ExportReplayPlan {
    return data.replayPlans[`${stream.value}:${prompt.value}`] ?? { frames: [], canAutoPlay: false };
  }

  function frameLabel(frame: ReplayFrame | undefined): string {
    if (!frame) return "manual";
    if (frame.simulatedInputPaste) return "SIMULATED prompt paste";
    if (frame.simulatedInputTextLength !== undefined) return "SIMULATED prompt typing";
    if (frame.streamSource === "simulated") return "SIMULATED cadence";
    if (frame.deliveryChunkIndex !== undefined) return `recorded chunk ${frame.deliveryChunkIndex + 1}`;
    if (frame.timing === "evidenced") return "evidenced timestamp";
    return frame.timing === "source-order" ? "untimed · source-order placement" : "manual step";
  }

  function updateControls(): void {
    const active = plan();
    playhead.max = String(Math.max(0, active.frames.length - 1));
    playhead.value = String(index);
    count.textContent = reviewing ? "Review" : `${active.frames.length ? index + 1 : 0}/${active.frames.length}`;
    fidelity.textContent = reviewing ? "full Review" : frameLabel(active.frames[index]);
    review.classList.toggle("active", reviewing);
    replay.classList.toggle("active", !reviewing);
    replay.disabled = !active.canAutoPlay;
    pause.disabled = reviewing || !active.canAutoPlay;
    pause.textContent = playing ? "Ⅱ" : "▶";
    streamSpeedWrap.classList.toggle("hidden", stream.value === "events");
    typingSpeedWrap.classList.toggle("hidden", prompt.value === "instant");
  }

  function stop(): void {
    playing = false;
    clearTimeout(timer);
    updateControls();
  }

  function showReview(): void {
    stop();
    reviewing = true;
    index = Math.max(0, plan().frames.length - 1);
    previous = undefined;
    surface.viewport.scrollTop = 0;
    stage.render({ ...data.stage, presentation: { ...data.stage.presentation, view: "review" } });
    updateControls();
  }

  function responseFrame(frame: ReplayFrame): boolean {
    return frame.simulatedTextLength !== undefined || frame.deliveryChunkIndex !== undefined;
  }

  function showFrame(nextIndex: number): void {
    const { frames } = plan();
    if (frames.length === 0) return;
    reviewing = false;
    index = Math.max(0, Math.min(nextIndex, frames.length - 1));
    const frame = frames[index];
    if (!frame) return;
    const activity = activityById.get(frame.activityId);
    const draft = frame.simulatedInputTextLength === undefined || activity?.text === undefined
      ? undefined
      : { activityId: frame.activityId, text: [...activity.text].slice(0, frame.simulatedInputTextLength).join("") };
    const projected = project({
      ...data.stage,
      presentation: {
        redacted: data.stage.presentation.redacted,
        view: "replay",
        playheadActivityId: frame.activityId,
        ...(frame.deliveryChunkIndex !== undefined ? { playheadDeliveryChunk: frame.deliveryChunkIndex } : {}),
        ...(frame.simulatedTextLength !== undefined ? { playheadSimulatedTextLength: frame.simulatedTextLength } : {}),
        ...(draft ? { simulatedInputDraft: draft } : {})
      }
    });
    let updated = false;
    if (previous?.activityId === frame.activityId) {
      if (draft && previous.simulatedInputTextLength !== undefined) updated = stage.renderInputDraft(draft);
      if (responseFrame(frame) && responseFrame(previous)) {
        updated = stage.renderActivityUpdate({ activityId: frame.activityId, text: projected.activities.at(-1)?.text ?? "" });
      }
    }
    if (!updated) stage.render(projected);
    previous = frame;
    updateControls();
  }

  function delay(current: ReplayFrame, next: ReplayFrame): number {
    const withinActivity = current.activityId === next.activityId
      && (next.streamSource === "recorded" || next.streamSource === "simulated");
    const typing = withinActivity && (next.simulatedInputTextLength !== undefined || next.inputSubmitted === true);
    const paste = withinActivity && (current.simulatedInputPaste === true || next.simulatedInputPaste === true);
    const speed = paste ? 1 : Number((typing ? typingSpeed : withinActivity ? streamSpeed : timelineSpeed).value);
    const minimum = next.inputSubmitted ? 180 : typing ? 15 : withinActivity ? 4 : next.timing === "source-order" ? 12 : 16;
    return Math.max(minimum, Math.min(5000, (next.displayOffsetMs - current.displayOffsetMs) / (speed > 0 ? speed : 1)));
  }

  function schedule(): void {
    if (!playing) return;
    const { frames } = plan();
    const current = frames[index];
    const next = frames[index + 1];
    if (!current || !next) {
      stop();
      return;
    }
    const base = delay(current, next);
    const target = presentedAt + (index === 0 ? Math.max(400, base) : base);
    timer = window.setTimeout(() => {
      const now = performance.now();
      let nextIndex = index + 1;
      let deadline = target;
      for (;;) {
        const at = frames[nextIndex];
        const after = frames[nextIndex + 1];
        if (!at || !after) break;
        const nextDeadline = deadline + delay(at, after);
        if (now < nextDeadline) break;
        deadline = nextDeadline;
        nextIndex++;
      }
      presentedAt = deadline;
      showFrame(nextIndex);
      schedule();
    }, Math.max(0, target - performance.now()));
  }

  function resume(): void {
    if (!plan().canAutoPlay) return;
    playing = true;
    presentedAt = performance.now();
    updateControls();
    schedule();
  }

  review.onclick = showReview;
  replay.onclick = () => { stop(); previous = undefined; showFrame(0); resume(); };
  pause.onclick = () => { if (playing) stop(); else resume(); };
  playhead.oninput = () => { const target = Number(playhead.value); stop(); showFrame(target); };
  stream.onchange = showReview;
  prompt.onchange = showReview;
  for (const speed of [timelineSpeed, streamSpeed, typingSpeed]) {
    speed.onchange = () => { if (playing) { clearTimeout(timer); resume(); } };
  }
  showReview();
  return () => {
    playing = false;
    clearTimeout(timer);
    if (animation !== undefined) cancelAnimationFrame(animation);
  };
}
