# How page and app context reach the model

UI Lens captures the current browser page. An optional app guide gives the
assistant a way to look up what a screen is for or how a workflow works.

## Live page context

The packaged `getPageContext` tool takes no arguments and reads the current
tab on each call. The [browser connector](../examples/harness/README.md)
pairs the tab with the harness and keeps the capture revision for later calls.
To answer questions about what the user had selected when they sent a message,
call `lens.captureForModel()` in your message handler and attach its content
to that turn. After the page changes, call the live tool for fresh references.

The lens retains recent interaction hints in browser memory. The debug
inspector's capture history also lives in memory. Capture produces a value
that your integration can keep for the turn. Storage, transport, and retention
beyond that turn are decisions for your host.

## Set up the app guide

1. Give your coding assistant the [setup skill](../skills/setup-app-context/SKILL.md)
   and ask it to document a specific screen or workflow from the application
   checkout.
2. Review the generated `ui-leans/app-context.json` in the application
   directory. In a monorepo it belongs under the app, such as
   `apps/<app>/ui-leans/app-context.json`.
3. Provide the reviewed JSON to the host that serves the assistant. The
   checked-in file is the source for deployment. A file-based host can mount a
   copy at `<guide-root>/<organization-id>/<agent-id>/app-context.json` and
   select it from the active session. Refresh it when the workflow changes.

The guide contains entries with a title, route, search keywords, description,
and review citations. Reviewers can trace each claim back to the app. The
guide describes expected behavior and stays separate from live user data.

## Consult the guide at runtime

Your host registers `getAppContext({ query })` and associates it with the
reviewed guide for that application. For example, when a user asks how to move
a deal, the assistant can call this tool with the query
`move a deal between pipeline stages`. The host searches the guide's titles,
routes, keywords, and descriptions and returns relevant entries. The browser
package supplies the live DOM capture API. The host supplies guide lookup.

Here is an example tool result for a pipeline board.

```json
{
  "app": "Example CRM",
  "version": "1",
  "matches": [
    {
      "title": "Move a deal between pipeline stages",
      "route": "/deals",
      "description": "Drag the deal card into the destination stage column. The board updates the card's stage after the server confirms the move. Dropping it in its current stage makes no change. If the move cannot be confirmed, refresh before trying again."
    }
  ]
}
```

The host returns the matching title, route, and description. Search keywords
and source citations stay in the guide. An empty `matches` list means the
guide has no relevant entry.

For **“What stage is this deal in?”**, the assistant reads the live page.
For **“How do I move a deal?”**, it consults the guide. For
**“Move this deal to Qualified”**, it reads the current page for fresh refs,
uses the enabled action tool, then reads the page again to verify the change.
