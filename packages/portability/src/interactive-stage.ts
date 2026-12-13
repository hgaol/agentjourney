import { createStageRenderer } from "./stage-renderer.js";
import type { StageDocument } from "@agentjourney/contracts";
import type { RendererPlugin } from "@agentjourney/plugin-sdk";

const BASE_STAGE_CSS = `
.unclassified-group{margin:6px 8px;color:var(--stage-muted)}.unclassified-group>summary{cursor:pointer;padding:5px;font:11px var(--stage-mono)}
*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:var(--stage-bg);color:var(--stage-text);font-family:var(--stage-font)}body{padding:24px}.stage{max-width:980px;margin:0 auto}.stage-head{display:flex;align-items:center;gap:12px;padding:4px 2px 22px;border-bottom:1px solid var(--stage-border);margin-bottom:20px}.brand-mark::before{display:grid;place-items:center;width:34px;height:34px;border-radius:9px;font-weight:800}.stage-title{font-size:18px;margin:0;letter-spacing:-.02em}.stage-meta{margin-top:4px;color:var(--stage-muted);font:11px var(--stage-mono)}.thread{display:flex;gap:9px;align-items:center;margin:20px 0 8px;color:var(--stage-muted);font:11px var(--stage-mono);text-transform:uppercase;letter-spacing:.08em}.thread::after{content:"";height:1px;background:var(--stage-border);flex:1}.turn-marker{display:flex;align-items:center;gap:8px;margin:24px 0 5px;color:var(--stage-muted);font:9px var(--stage-mono);text-transform:uppercase;letter-spacing:.1em}.turn-marker::before{content:"";width:18px;height:1px;background:var(--stage-accent)}.activity{position:relative;margin:10px 0;padding:14px 15px;border:1px solid var(--stage-border);border-radius:var(--stage-radius);background:var(--stage-panel);box-shadow:0 8px 24px rgba(0,0,0,.08)}.activity[data-thread]:not([data-thread="main"]){margin-left:28px;border-left-width:3px}.activity[data-kind="human-input"]{background:var(--stage-human)}.activity[data-kind="tool-invocation"],.activity[data-kind="tool-result"]{background:var(--stage-tool)}.activity[data-kind="reasoning"],.activity[data-kind="context-injection"]{background:var(--stage-reason)}.activity[data-kind="diagnostic"],.activity[data-status="failed"]{border-color:#b94a55}.activity-head{display:flex;align-items:center;gap:8px;color:var(--stage-muted);font:10px var(--stage-mono);text-transform:uppercase;letter-spacing:.06em}.activity-kind{color:var(--stage-accent);font-weight:700}.activity-time{margin-left:auto}.activity-time-clock,.reasoning-native-title{display:none}.activity-text{overflow-wrap:anywhere;line-height:1.58;font-size:13px;margin:10px 0 0}.markdown-line:empty{height:.7em}.markdown-heading{margin:12px 0 5px;font-size:1.05em}.markdown-bullet{display:flex;gap:8px;padding-left:12px}.markdown-list-marker{flex:none}.markdown-code{overflow:auto;padding:10px;border-radius:6px;background:rgba(0,0,0,.28);white-space:pre;font:11px/1.5 var(--stage-mono)}.activity details,.activity-payload{margin-top:10px}.activity summary{cursor:pointer;color:var(--stage-muted);font-size:11px}.activity-payload pre{max-height:320px;overflow:auto;margin:8px 0 0;padding:10px;border-radius:6px;background:rgba(0,0,0,.22);font:11px/1.5 var(--stage-mono);white-space:pre-wrap}.evidence,.annotate{border:0;background:transparent;color:var(--stage-muted);padding:0;cursor:pointer;font:10px var(--stage-mono)}.evidence{margin-top:10px}.evidence:hover,.annotate:hover{color:var(--stage-accent)}.annotate{font-size:13px;margin-left:2px}.annotate.has-note{color:#fbbf24}.capability{border:1px solid var(--stage-border);padding:2px 5px;border-radius:999px;text-transform:none;letter-spacing:0}.tool-timeout,.tool-duration,.tool-native-summary,.stage-native-footer-separator,.stage-native-footer-effort,.stage-native-footer-permission{display:none}.review-note{margin-top:10px;padding:8px 10px;border-left:2px solid #fbbf24;background:rgba(251,191,36,.06);color:var(--stage-muted);font-size:11px;white-space:pre-wrap}mark{background:#facc15;color:#17120a;border-radius:2px;padding:0 1px}.empty{padding:60px 10px;text-align:center;color:var(--stage-muted)}
`;

const TERMINAL_STAGE_CSS = `
html,body{background:var(--stage-bg);font-family:var(--stage-mono);scrollbar-color:var(--stage-border) var(--stage-bg)}body{padding:0}.stage{max-width:980px;margin:0 auto;padding:18px 12px 100px}.stage-native-tabs,.stage-native-pi-help,.stage-native-workspace,.stage-native-composer,.stage-native-footer{display:none}.stage-head{padding:4px 8px 16px;margin-bottom:12px;border-bottom:1px solid var(--stage-border)}.brand-mark::before{width:28px;height:28px;border-radius:2px}.stage-heading-copy{display:grid;gap:2px;min-width:0;flex:1}.stage-product-line{display:flex;align-items:baseline;gap:7px}.stage-title{font-size:13px}.stage-version,.stage-runtime,.stage-workspace,.stage-session-title,.stage-redaction{color:var(--stage-muted);font-size:9px}.stage-workspace,.stage-session-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.stage-session-title{opacity:.75}.stage-redaction{margin-left:auto}.thread{margin:17px 8px 7px;font-size:8px}.turn-marker{margin:18px 8px 3px;font-size:8px}.activity{display:grid;grid-template-columns:20px minmax(0,1fr);column-gap:4px;margin:0;padding:6px 9px;border:0;border-radius:0;background:transparent!important;box-shadow:none;cursor:default}.activity:hover,.activity.selected{background:color-mix(in srgb,var(--stage-accent) 7%,transparent)!important}.activity[data-thread]:not([data-thread="main"]){margin-left:22px;border-left:1px solid var(--stage-border)}.activity[data-kind="human-input"]{grid-template-columns:20px minmax(0,1fr);margin:12px 7px 10px;padding:11px 12px;border-left:2px solid var(--stage-accent);background:var(--stage-human)!important}.activity[data-kind="agent-output"]{padding-top:9px;padding-bottom:12px}.activity[data-kind="tool-result"]{color:var(--stage-muted);padding-top:2px;padding-bottom:5px}.activity[data-kind="state-transition"],.activity[data-kind="usage-observation"]{opacity:.72;font-size:10px}.activity[data-kind="diagnostic"],.activity[data-status="failed"]{color:#fca5a5}.activity-marker{grid-row:1 / span 5;color:var(--stage-accent);font-weight:800;line-height:17px}.activity-head{grid-column:2;min-height:16px;font-size:8px;letter-spacing:.05em}.activity[data-kind="agent-output"] .activity-head{display:none}.activity-time{opacity:.65}.activity-text,.collapsed-activity,.activity-payload,.review-note,.evidence,.tool-argument{grid-column:2}.activity-text{margin:2px 0 0;font-family:var(--stage-font);font-size:12px;line-height:1.55}.activity[data-kind="human-input"] .activity-text{font-family:var(--stage-mono);font-size:11px}.activity[data-kind="tool-result"] .activity-text{font-family:var(--stage-mono);font-size:10px;max-height:150px;overflow:hidden}.markdown-heading{font-family:var(--stage-font)}.markdown-code{border-left:1px solid var(--stage-border);border-radius:0;background:rgba(0,0,0,.18)}.tool-argument{margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--stage-muted);font:10px/1.45 var(--stage-mono)}.activity details,.activity-payload{margin-top:3px}.activity summary{font-size:9px}.activity-payload pre{max-height:220px;border-left:1px solid var(--stage-border);border-radius:0;font-size:9px}.capability{padding:1px 4px}.annotate{font-size:10px}.evidence{margin-top:4px;font-size:8px;opacity:0}.activity:hover>.evidence,.evidence:focus{opacity:.8}.review-note{font-size:9px}mark{background:#fde047;color:#111}
`;

export const STAGE_FACTORY_SOURCE = `
// esbuild can wrap nested functions with its name-preserving helper.
const __name = target => target;
const createStageRenderer = ${createStageRenderer.toString()};
`;

export function buildNativeStageCss(css: string): string {
  // Only application-owned styles are translated. Legacy plugins retain their document and CSP.
  return `${BASE_STAGE_CSS}\n${TERMINAL_STAGE_CSS}\n${css}`
    .replaceAll(":root", ".stage-viewport")
    .replace(/\b(?:html|body)(?=[\s,{:])/gu, ".stage-viewport")
    .replaceAll("min-height:100vh", "min-height:100%")
    + `\n.stage-viewport{height:100%;overflow:auto;overscroll-behavior:contain;color-scheme:dark}
    #root{height:100%}.stage-viewport .activity.selected{display:grid!important}.activity:focus-visible{outline:2px solid var(--stage-accent);outline-offset:-2px}`;
}

/** Rebuild only local selectors and resource-free declarations from detached package CSS. */
export function safeStagePackageCss(css: string): string {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const result: string[] = [];
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule)) continue;
    const selector = rule.selectorText.replace(/^(?::root|html|body)$/u, ".stage-viewport");
    if (!/^[a-z0-9.#* ,>+~-]+$/iu.test(selector)) continue;
    const declarations: string[] = [];
    for (const property of Array.from(rule.style)) {
      if (!/^(?:--stage-[a-z-]+|(?:background(?:-color)?|color|opacity|display|gap|row-gap|column-gap|width|height|max-width|min-width|min-height|max-height|white-space|overflow-wrap|overflow(?:-[xy])?|line-height|letter-spacing|flex(?:-[a-z-]+)?|align-items|justify-content|text-[a-z-]+|font(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|padding(?:-[a-z-]+)?|border(?:-[a-z-]+)?))$/u.test(property)) continue;
      const value = rule.style.getPropertyValue(property).trim();
      if (!/^[a-z0-9#.,%+ "'/-]+$/iu.test(value) && !/^var\(--stage-[a-z-]+\)$/u.test(value)) continue;
      declarations.push(`${property}:${value}`);
    }
    if (declarations.length) result.push(`${selector}{${declarations.join(";")}}`);
  }
  return result.join("\n");
}

export function mountStageSurface(host: HTMLElement, stageCss: string, packageCss = "") {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const document = host.ownerDocument;
  const style = document.createElement("style");
  const viewport = document.createElement("div");
  const root = document.createElement("div");
  style.textContent = `${stageCss}\n${packageCss}`;
  viewport.className = "stage-viewport";
  root.id = "root";
  viewport.append(root);
  shadow.replaceChildren(style, viewport);
  return { shadow, root, viewport };
}

export function buildVideoStageDocument(renderer: RendererPlugin, bundled: boolean): string {
  const assets = Object.fromEntries((renderer.assets ?? []).map((asset) => [
    asset.path,
    `data:${asset.mediaType};base64,${asset.base64}`
  ]));
  const options = JSON.stringify({
    css: buildNativeStageCss(bundled ? renderer.css : ""),
    packageCss: bundled ? "" : renderer.css,
    assets
  }).replaceAll("<", "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; object-src 'none'; form-action 'none'; base-uri 'none';"><style>html,body,#video-stage{width:100%;height:100%;margin:0;overflow:hidden}</style></head>
<body><div id="video-stage"></div><script>
${STAGE_FACTORY_SOURCE}
const mountStageSurface = ${mountStageSurface.toString()};
const safeStagePackageCss = ${safeStagePackageCss.toString()};
const options = ${options};
const surface = mountStageSurface(document.getElementById("video-stage"), options.css + "\\n*{animation:none!important;transition:none!important;scroll-behavior:auto!important}", safeStagePackageCss(options.packageCss));
const stage = createStageRenderer({
  root: surface.root,
  assets: options.assets,
  onIntent: () => {},
  onRendered: () => { surface.viewport.scrollTop = surface.viewport.scrollHeight; }
});
globalThis.agentJourneyVideoStage = stage.render;
</script></body></html>`;
}

export function projectStageDocument(documentValue: StageDocument): StageDocument {
  if (documentValue.presentation.view !== "replay") return documentValue;
  const index = documentValue.activities.findIndex(({ id }) => id === documentValue.presentation.playheadActivityId);
  let activities = documentValue.activities.slice(0, index < 0 ? 1 : index + 1);
  const inputDraft = documentValue.presentation.simulatedInputDraft;
  if (inputDraft && activities.at(-1)?.id === inputDraft.activityId) activities = activities.slice(0, -1);
  const current = activities.at(-1);
  const chunkIndex = documentValue.presentation.playheadDeliveryChunk;
  const simulatedTextLength = documentValue.presentation.playheadSimulatedTextLength;
  let projectedActivities = activities;
  if (current && simulatedTextLength !== undefined && current.text !== undefined) {
    projectedActivities = [
      ...activities.slice(0, -1),
      { ...current, text: [...current.text].slice(0, simulatedTextLength).join("") }
    ];
  } else if (current && chunkIndex !== undefined && current.deliveryTrace) {
    projectedActivities = [
      ...activities.slice(0, -1),
      {
        ...current,
        text: current.deliveryTrace.slice(0, chunkIndex + 1).map(({ text }) => text).join("")
      }
    ];
  }
  const visibleIds = new Set(projectedActivities.map(({ id }) => id));
  return {
    ...documentValue,
    activities: projectedActivities,
    turns: documentValue.turns
      .map((turn) => ({ ...turn, activityIds: turn.activityIds.filter((id) => visibleIds.has(id)) }))
      .filter(({ activityIds }) => activityIds.length > 0),
    threads: documentValue.threads.filter((thread) =>
      thread.id === "main" || projectedActivities.some(({ threadId }) => threadId === thread.id)
    )
  };
}
