# Render Journey Stages inline

The Platform Shell renders Review and Replay in a Shadow DOM scroll region. One trusted DOM renderer serves the built-in Style Packs, third-party render trees, HTML export preview, offline HTML, and MP4 capture. The renderer takes a projected Stage Document and sends typed intents to its caller.

Renderer JavaScript still executes in QuickJS and receives only the selected presentation projection. The Stage renders only schema-approved elements, text, intents, and package-local raster assets. Shadow DOM scopes the styles. AgentJourney rebuilds third-party CSS from approved selectors and resource-free declarations before mounting it. This preserves basic existing styles and drops unsupported rules, including resource references and at-rules.

The export preview and file use the same presentation data and controls. Standalone documents also use a content security policy that blocks network access.
