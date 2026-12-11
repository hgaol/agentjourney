import { useEffect, useMemo, useRef } from "react";
import type { RendererTreeDocument, StageDocument } from "@agentjourney/contracts";
import { rendererById } from "@agentjourney/builtin-renderers";
import type { RendererIntent, RendererPlugin } from "@agentjourney/plugin-sdk";
import { buildNativeStageCss, createStageRenderer, mountStageSurface, projectStageDocument, safeStagePackageCss } from "@agentjourney/portability";

function inputDraftProjectionKey(documentValue: StageDocument): string | undefined {
  const draft = documentValue.presentation.simulatedInputDraft;
  if (!draft) return undefined;
  return [
    documentValue.revisionId,
    documentValue.interpretationId,
    documentValue.presentation.view,
    documentValue.presentation.playheadActivityId,
    draft.activityId,
    documentValue.activities.length,
    documentValue.activities.at(-1)?.id ?? "",
    documentValue.presentation.redacted,
    documentValue.presentation.searchQuery ?? "",
    documentValue.presentation.selectedActivityId ?? "",
    documentValue.annotations.length
  ].join("\u0000");
}

function streamedActivityProjectionKey(documentValue: StageDocument): string | undefined {
  const presentation = documentValue.presentation;
  if (
    presentation.playheadSimulatedTextLength === undefined
    && presentation.playheadDeliveryChunk === undefined
  ) return undefined;
  const activity = documentValue.activities.at(-1);
  if (!activity || activity.id !== presentation.playheadActivityId) return undefined;
  return [
    documentValue.revisionId,
    documentValue.interpretationId,
    presentation.view,
    activity.id,
    activity.kind,
    documentValue.activities.length,
    presentation.redacted,
    presentation.searchQuery ?? "",
    presentation.selectedActivityId ?? "",
    documentValue.annotations.length
  ].join("\u0000");
}

type StageProps = {
  document: StageDocument;
  renderer: RendererPlugin;
  rendererTree?: RendererTreeDocument | undefined;
  activityJump: number;
  onIntent: (intent: RendererIntent) => void;
};

type StageUpdate =
  | { type: "input-draft"; activityId: string; text: string }
  | { type: "activity-text"; activityId: string; text: string }
  | { type: "render"; document: StageDocument; rendererTree?: RendererTreeDocument };

function nextStageUpdate(
  document: StageDocument,
  previous: StageDocument | undefined,
  rendererTree?: RendererTreeDocument
): StageUpdate {
  if (!rendererTree && previous?.annotations === document.annotations) {
    const draft = document.presentation.simulatedInputDraft;
    if (draft && inputDraftProjectionKey(document) === inputDraftProjectionKey(previous)) {
      return { type: "input-draft", activityId: draft.activityId, text: draft.text };
    }
    const activity = document.activities.at(-1);
    const streaming = streamedActivityProjectionKey(document);
    if (activity && streaming && streaming === streamedActivityProjectionKey(previous)) {
      return { type: "activity-text", activityId: activity.id, text: activity.text ?? "" };
    }
  }
  return { type: "render", document, ...(rendererTree ? { rendererTree } : {}) };
}

export function JourneyStage(props: StageProps): React.ReactNode {
  const document = useMemo(() => projectStageDocument(props.document), [props.document]);
  const key = `${props.renderer.manifest.id}:${document.journeyId}:${document.interpretationId}:${document.presentation.view}`;
  return <NativeStage key={key} {...props} document={document} />;
}

function NativeStage({ document: stageDocument, renderer, rendererTree, activityJump, onIntent }: StageProps): React.ReactNode {
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<ReturnType<typeof createStageRenderer> | null>(null);
  const previousRef = useRef<StageDocument | undefined>(undefined);
  const intentRef = useRef(onIntent);
  useEffect(() => { intentRef.current = onIntent; }, [onIntent]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const bundled = rendererById(renderer.manifest.id) === renderer;
    const { shadow, root, viewport } = mountStageSurface(
      host,
      buildNativeStageCss(bundled ? renderer.css : ""),
      bundled ? "" : safeStagePackageCss(renderer.css)
    );
    const assets = Object.fromEntries((renderer.assets ?? []).map(({ path, mediaType, base64 }) => [
      path,
      `data:${mediaType};base64,${base64}`
    ]));
    let frame = 0;
    runtimeRef.current = createStageRenderer({
      root,
      assets,
      onIntent: (intent) => intentRef.current(intent),
      onRendered: (kind) => {
        cancelAnimationFrame(frame);
        if (kind === "replay" || kind === "incremental") {
          frame = requestAnimationFrame(() => { viewport.scrollTop = viewport.scrollHeight; });
        }
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      runtimeRef.current = null;
      previousRef.current = undefined;
      shadow.replaceChildren();
    };
  }, [renderer]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const previous = previousRef.current;
    const update = nextStageUpdate(stageDocument, previous, rendererTree);
    previousRef.current = rendererTree ? undefined : stageDocument;
    if (!rendererTree && previous === stageDocument) {
      runtime.revealActivity(stageDocument.presentation.selectedActivityId);
      return;
    }
    if (!rendererTree && stageDocument.presentation.view === "review"
      && previous?.activities === stageDocument.activities
      && previous.annotations === stageDocument.annotations
      && previous.presentation.redacted === stageDocument.presentation.redacted
      && previous.presentation.searchQuery === stageDocument.presentation.searchQuery
      && previous.presentation.selectedActivityId !== stageDocument.presentation.selectedActivityId) {
      runtime.selectActivity(stageDocument.presentation.selectedActivityId);
      return;
    }
    if (update.type === "input-draft" && runtime.renderInputDraft(update)) return;
    if (update.type === "activity-text" && runtime.renderActivityUpdate(update)) return;
    runtime.render(stageDocument, rendererTree);
    const { selectedActivityId, view } = stageDocument.presentation;
    if (view === "review" && selectedActivityId && !runtime.revealActivity(selectedActivityId) && rendererTree) {
      runtime.render(stageDocument);
      runtime.revealActivity(selectedActivityId);
    }
  }, [renderer, rendererTree, stageDocument, activityJump]);

  return (
    <div
      ref={hostRef}
      role="region"
      aria-label={`${renderer.manifest.displayName} Journey Stage`}
      className="journey-stage journey-stage-fixed"
    />
  );
}
