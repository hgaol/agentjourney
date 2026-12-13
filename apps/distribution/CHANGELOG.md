# Changelog

All notable changes to the public AgentJourney package will be documented here.

## 0.2.5 — 2026-12-13

- Preview sessions and search matches from the desktop inbox. Opening a transcript preserves the inbox filters and scroll position. Collapse or expand the inbox at its edge.
- Open Transcript, Navigate, and Inspector together. Panels sit side by side on desktop and stack on smaller screens. Replay opens a full-screen timeline.
- Review consecutive unclassified events as a collapsible group. A direct activity link expands the group containing the selected record.

## 0.2.3 — 2026-12-12

- Snapshot evidence reads skip the reference manifest lookup. Saving a capture also avoids decoding the manifest to check whether a reference exists.
- Simplified how archive search applies filters across snapshot and referenced sessions.

## 0.2.2 — 2026-12-11

- Open local sessions by reference. The Sources page defaults newly approved roots to reference mode. Choose **Keep an independent archive snapshot** to preserve history after source files change. Existing approvals and file imports use snapshots.
- Search referenced activities in memory. The archive stores paths, fingerprints, review metadata and counts. Opening referenced content requires the approved source files to match.
- Journey details return one activity list in `stage.activities`. Use the top-level `coverage` field for evidence coverage. Explicit reveal requests return original activities.
- Mask sensitive activity branches on demand and avoid loading entire journeys or existing compressed objects for metadata checks.

## 0.2.1 — 2026-12-11

- Use `agentjourney update` to upgrade an npm global installation or `agentjourney update --check` to check for a newer release.

## 0.2.0 — 2026-12-11

- Open the archive directly to search, filters, and the journey list. On mobile, filters expand on demand and the replay workspace switches between the transcript, navigation, and inspector.
- Open the exact archived activity from search results, copy a link to it, and navigate matches, bookmarks, and notes from Review.
- Preview and replay exported HTML offline. The app and exported presentations share the inline Stage renderer.
- Classify Codex completed items and token usage records. Reinterpret an existing journey to apply the updated adapter while retaining its original source records.
- Third-party renderer CSS now accepts a restricted set of local selectors and declarations. Update plugins that depend on CSS imports, animations, or pseudo-selectors.

## 0.1.0-alpha.2 — 2026-09-07

- Trusted Publishing validation release; no product behavior changes from `0.1.0-alpha.1`.

## 0.1.0-alpha.1 — 2026-09-07

- Initial local-first AgentJourney CLI and embedded Web platform, licensed under Apache-2.0.
- Passive discovery and capture for Claude Code, Codex CLI, Pi, and GitHub Copilot CLI.
- Source-native Review and Replay, interactive HTML export, and optional local MP4 export using separately installed FFmpeg.
- Checksummed Journey Package import/export, search, redaction, Projects, annotations, plugins, verification, and retention.
