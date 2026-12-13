import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { JourneySummaryDocument, SearchHitDocument } from "@agentjourney/contracts";
import { api } from "../api.js";
import { EmptyState } from "../components/EmptyState.js";
import { shortId, sourceLabel } from "../source-brand.js";

const ACTIVITY_KINDS = ["human-input", "agent-output", "reasoning", "tool-invocation", "tool-result", "context-injection", "diagnostic", "unclassified"];
const CAPABILITIES = ["shell", "file-read", "file-edit", "search", "web", "delegation", "interaction", "custom"];
const sessionDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

type ISODateValue = `${number}${number}${number}${number}-${number}${number}-${number}${number}`;

function JourneyCard(props: {
  journey: JourneySummaryDocument;
  match?: SearchHitDocument;
  selected: boolean;
}): React.ReactNode {
  const { journey, match } = props;
  return (
    <Link
      to="/journeys/$journeyId"
      params={{ journeyId: journey.id }}
      search={match ? {
        revisionId: match.revisionId,
        interpretationId: match.interpretationId,
        activityId: match.activityId
      } : {}}
      aria-current={props.selected ? "page" : undefined}
      className={`journey-card${match ? " search-journey-card" : ""}`}
    >
      <div className="journey-identity">
        <span className={`journey-source-mark source-${journey.sourceAgent}`} aria-hidden="true">
          {sourceLabel(journey.sourceAgent).slice(0, 2)}
        </span>
        <div className="journey-card-copy">
          <h2 title={journey.title}>{journey.title ?? "Untitled journey"}</h2>
          {journey.workspace && <p className="workspace">{journey.workspace}</p>}
          {(journey.projectName || journey.tags.length > 0) && (
            <div className="tag-row">
              {journey.projectName && <span className="card-project">{journey.projectName}</span>}
              {journey.tags.map((tag) => <span key={tag}>{tag}</span>)}
            </div>
          )}
          {match && (
            <div className="search-card-match">
              <div>
                <strong>{match.matchCount} matching {match.matchCount === 1 ? "Activity" : "Activities"}</strong>
                <span>{formatMatchedKinds(match.matchedKinds)}</span>
              </div>
              <p>{match.text || match.evidenceAnchor}</p>
            </div>
          )}
        </div>
      </div>
      <span className="journey-card-agent">{sourceLabel(journey.sourceAgent)}</span>
      <time className="journey-card-date" dateTime={journey.startedAt ?? journey.updatedAt}>
        {sessionDate.format(new Date(journey.startedAt ?? journey.updatedAt))}
      </time>
      <div className="card-stats">
        <span>{journey.activityCount} activities</span>
        {journey.unclassifiedCount > 0 && <span className="warning">{journey.unclassifiedCount} unclassified</span>}
        <code title="Source session ID">{shortId(journey.nativeSessionId)}</code>
      </div>
      <span className="journey-card-arrow" aria-hidden="true">›</span>
    </Link>
  );
}

function SessionPreview({ journey, match }: { journey: JourneySummaryDocument; match?: SearchHitDocument }) {
  const { revisionId, interpretationId, activityId } = match ?? {};
  const detail = useQuery({
    queryKey: ["journey", journey.id, revisionId, interpretationId, false],
    queryFn: () => api.getJourney(journey.id, { revisionId, interpretationId })
  });
  const activities = detail.data?.stage.activities ?? [];
  const excerpt = activityId ? activities.filter((item) => item.id === activityId)
    : activities.filter((item) => item.kind === "human-input" || item.kind === "agent-output").slice(0, 4);
  return <section className="inbox-preview" aria-label="Session preview">
    <header><div className="workspace">{[sourceLabel(journey.sourceAgent), journey.projectName ?? journey.workspace].filter(Boolean).join(" · ")}</div>
      <h2>{journey.title ?? "Untitled journey"}</h2>
      <Link className="secondary-button" to="/journeys/$journeyId" params={{ journeyId: journey.id }}
        search={match ? { revisionId: match.revisionId, interpretationId: match.interpretationId, activityId: match.activityId } : {}}>
        {match ? "Open matching activity" : "Open transcript"} →
      </Link>
    </header>
    {detail.isLoading ? <p>Loading transcript…</p> : detail.error ? <p role="status">{detail.error.message}</p>
      : excerpt.length ? excerpt.map((item) => <section key={item.id}>
        <strong>{item.kind === "human-input" ? "User" : item.kind === "agent-output" ? sourceLabel(journey.sourceAgent) : item.kind}</strong>
        <p>{item.text ? item.text.slice(0, 1200) : item.evidenceAnchor}</p></section>) : <p>No conversation text in this session.</p>}
  </section>;
}

export function LibraryPage({ journeyId }: { journeyId: string | undefined }): React.ReactNode {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 841px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 841px)");
    const resize = () => setWide(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [sourceAgent, setSourceAgent] = useState("");
  const [kind, setKind] = useState("");
  const [projectId, setProjectId] = useState("");
  const [capability, setCapability] = useState("");
  const [from, setFrom] = useState<ISODateValue | "">("");
  const [until, setUntil] = useState<ISODateValue | "">("");
  const journeys = useQuery({ queryKey: ["journeys"], queryFn: api.listJourneys });
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.listProjects });
  const filterCount = [sourceAgent, kind, projectId, capability, from, until].filter(Boolean).length;
  const searching = query.trim().length > 1 || filterCount > 0;
  const search = useQuery({
    queryKey: ["search", query, sourceAgent, kind, projectId, capability, from, until],
    queryFn: () => api.search({
      query: query.trim() || undefined,
      sourceAgent: sourceAgent || undefined,
      kind: kind || undefined,
      projectId: projectId || undefined,
      capability: capability || undefined,
      from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
      until: until ? new Date(`${until}T23:59:59`).toISOString() : undefined
    }),
    enabled: searching
  });
  const journeyById = useMemo(
    () => new Map((journeys.data ?? []).map((journey) => [journey.id, journey])),
    [journeys.data]
  );
  const matchingJourneys = useMemo(
    () => (search.data ?? []).flatMap((match) => {
      const journey = journeyById.get(match.journeyId);
      return journey ? [{ journey, match }] : [];
    }),
    [journeyById, search.data]
  );
  const entries: { journey: JourneySummaryDocument; match?: SearchHitDocument }[] = searching
    ? matchingJourneys
    : (journeys.data ?? []).map((journey) => ({ journey }));
  const loading = journeys.isLoading || (searching && search.isLoading);
  const error = journeys.error ?? (searching ? search.error : null);
  const clearFilters = (): void => {
    setQuery("");
    setSourceAgent("");
    setKind("");
    setProjectId("");
    setCapability("");
    setFrom("");
    setUntil("");
  };

  return (
    <>
    <section id="session-inbox" aria-label="Session inbox" className="page library-page">
      <header className="archive-heading">
        <h1>Journeys</h1>
        <Link to="/sources" className="primary-button archive-add"><span aria-hidden="true">+</span> Add sessions</Link>
      </header>
      <div className="archive-workspace">
        <section className="archive-toolbar" aria-label="Search the archive">
          <div className="archive-query">
            <TextInput
              label="Search canonical activity"
              isLabelHidden
              value={query}
              onChange={setQuery}
              hasClear
              placeholder="Search archived activity…"
              width="100%"
            />
          </div>
          <button type="button" className="secondary-button archive-filter-toggle"
            aria-controls="archive-filters" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}
          >
            Filters{filterCount > 0 && <span className="archive-filter-count">{filterCount}</span>}
          </button>
        </section>
        <aside className="archive-filters" id="archive-filters" aria-label="Archive filters" data-expanded={showFilters}>
          <div className="archive-filter-heading">
            <h2>Filters</h2>
            {searching && <Button label="Clear filters" variant="ghost" size="sm" onClick={clearFilters} />}
          </div>
          <div className="archive-filter-fields">
            <Selector label="Source" value={sourceAgent} onChange={(value) => setSourceAgent(value ?? "")} placeholder="All agents" hasClear options={[
              { value: "claude-code", label: "Claude Code" },
              { value: "codex-cli", label: "Codex CLI" },
              { value: "pi", label: "Pi" },
              { value: "github-copilot-cli", label: "Copilot CLI" }
            ]} size="sm" />
            <Selector label="Activity" value={kind} onChange={(value) => setKind(value ?? "")} placeholder="All kinds" hasClear options={ACTIVITY_KINDS.map((value) => ({ value, label: value }))} size="sm" />
            <Selector label="Capability" value={capability} onChange={(value) => setCapability(value ?? "")} placeholder="All capabilities" hasClear options={CAPABILITIES.map((value) => ({ value, label: value }))} size="sm" />
            <Selector label="Project" value={projectId} onChange={(value) => setProjectId(value ?? "")} placeholder="All projects" hasClear options={(projects.data ?? []).map((project) => ({ value: project.id, label: project.name }))} size="sm" />
            <DateInput label="From" {...(from ? { value: from } : {})} onChange={(value) => setFrom(value ?? "")} hasClear format="system_date" size="sm" />
            <DateInput label="Until" {...(until ? { value: until } : {})} onChange={(value) => setUntil(value ?? "")} hasClear format="system_date" size="sm" />
          </div>
        </aside>

        <section className="archive-results" aria-busy={loading} aria-labelledby="archive-results-heading">
          <div className="section-title">
            <h2 id="archive-results-heading">{searching ? "Search results" : "Captured journeys"}</h2>
            <span aria-live="polite">{!loading && (searching
              ? `${entries.length} ${entries.length === 1 ? "Journey" : "Journeys"}`
              : `${entries.length} archived`)}</span>
          </div>
          {loading ? <div className="loading">{searching ? "Searching the archive…" : "Loading archive…"}</div>
            : error ? <EmptyState title={searching ? "Search unavailable" : "Archive unavailable"} detail={error.message} />
            : entries.length > 0 ? (
              <div className="archive-table">
                <ul className="journey-grid" aria-label="Journeys">
                  {entries.map(({ journey, match }) => (
                    <li key={journey.id}><JourneyCard selected={journey.id === (journeyId ?? (wide ? entries[0]?.journey.id : undefined))} journey={journey} {...(match ? { match } : {})} /></li>
                  ))}
                </ul>
              </div>
            ) : searching ? (
              <EmptyState title="No matching Journey" detail="Try fewer filters or a different phrase." />
            ) : (
              <EmptyState title="No Journeys captured yet" detail="Approve a Source Root or import native session files to begin." />
            )}
        </section>
      </div>
    </section>
    {wide && !journeyId && entries[0] && <SessionPreview {...entries[0]} />}
    </>
  );
}

function formatMatchedKinds(kinds: readonly string[]): string {
  const shown = kinds.slice(0, 3).map((kind) => kind.replaceAll("-", " "));
  const remaining = kinds.length - shown.length;
  return `${shown.join(", ")}${remaining > 0 ? ` +${remaining}` : ""}` || "matching content";
}
