import { lazy, Suspense, useState } from "react";
import {
  Link,
  Outlet,
  useMatch,
  createRootRouteWithContext,
  createRoute,
  createRouter
} from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { useArchiveEvents } from "./hooks/useArchiveEvents.js";

const LibraryPage = lazy(async () => ({ default: (await import("./views/LibraryPage.js")).LibraryPage }));
const JourneyPage = lazy(async () => ({ default: (await import("./views/JourneyPage.js")).JourneyPage }));
const SourcesPage = lazy(async () => ({ default: (await import("./views/SourcesPage.js")).SourcesPage }));
const SettingsPage = lazy(async () => ({ default: (await import("./views/SettingsPage.js")).SettingsPage }));

function lazyRoute(element: React.ReactNode): React.ReactNode {
  return <Suspense fallback={<main className="page"><div className="loading">Loading local interface…</div></main>}>{element}</Suspense>;
}

interface RouterContext {
  queryClient: QueryClient;
}

function Shell(): React.ReactNode {
  useArchiveEvents();
  const [sidebarHidden, setSidebarHidden] = useState(false);
  return (
    <div className="app-shell" data-sidebar-hidden={sidebarHidden}>
      <header className="app-header">
        <Link to="/" className="brand">
          <span className="brand-orbit" aria-hidden="true"><i /><i /><i /></span>
          <strong>AgentJourney</strong>
        </Link>
        <nav aria-label="Main navigation">
          <Link to="/" activeOptions={{ exact: true }} activeProps={{ className: "active" }}>Journeys</Link>
          <Link to="/sources" activeProps={{ className: "active" }}>Sources</Link>
          <Link to="/settings" activeProps={{ className: "active" }}>Settings</Link>
        </nav>
        <button type="button" className="secondary-button inbox-toggle"
          aria-controls="session-inbox" aria-expanded={!sidebarHidden}
          onClick={() => setSidebarHidden((hidden) => !hidden)}>
          {sidebarHidden ? "Show sidebar" : "Hide sidebar"}
        </button>
      </header>
      <Outlet />
    </div>
  );
}

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Shell });
function InboxLayout(): React.ReactNode {
  const selected = useMatch({ from: "/_inbox/journeys/$journeyId", shouldThrow: false });
  return <div className="inbox-layout" data-reading={Boolean(selected)}>
    {lazyRoute(<LibraryPage journeyId={selected?.params.journeyId} />)}
    <Outlet />
  </div>;
}

const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "_inbox",
  component: InboxLayout
});
const libraryRoute = createRoute({
  getParentRoute: () => inboxRoute,
  path: "/",
  component: () => null
});
const sourcesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sources",
  component: () => lazyRoute(<SourcesPage />)
});
const journeyRoute = createRoute({
  getParentRoute: () => inboxRoute,
  path: "/journeys/$journeyId",
  validateSearch: (search: Record<string, unknown>): { revisionId?: string; interpretationId?: string; activityId?: string } => ({
    ...(typeof search.revisionId === "string" && search.revisionId ? { revisionId: search.revisionId } : {}),
    ...(typeof search.interpretationId === "string" && search.interpretationId ? { interpretationId: search.interpretationId } : {}),
    ...(typeof search.activityId === "string" && search.activityId ? { activityId: search.activityId } : {})
  }),
  component: () => lazyRoute(<JourneyPage />)
});
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: () => lazyRoute(<SettingsPage />)
});
const routeTree = rootRoute.addChildren([inboxRoute.addChildren([libraryRoute, journeyRoute]), sourcesRoute, settingsRoute]);

export const router = createRouter({ routeTree, context: { queryClient: undefined! } });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
