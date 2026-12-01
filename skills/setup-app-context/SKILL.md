---
name: setup-app-context
description: Create or refresh a reviewed application guide for the host's getAppContext tool. Use when documenting how features or workflows work in an app that uses UI Lens.
---

Write the guide to `ui-leans/app-context.json` inside the application directory.
In a monorepo, use the directory of the app being documented. Start with the
workflows the developer asked to cover.

Trace each workflow from its screen to the UI handlers, relevant services,
tests, or product docs. Use the terms users see in the app. Capture the purpose
of the screen, available steps, prerequisites, and visible success or failure
behavior where the sources support them. Leave credentials, customer data,
live values, and private operational details out of the guide.

Use one entry per task or screen purpose. Write keywords that users are likely
to include in questions. Cite real paths relative to the application root,
optionally followed by a symbol after a hash. Verify each citation and claim.
The `sources` field is for review. The runtime tool response uses `title`,
`route`, and `description`.

```json
{
  "schemaVersion": 1,
  "app": "Example CRM",
  "version": "1",
  "entries": [
    {
      "title": "Move a deal between pipeline stages",
      "route": "/deals",
      "keywords": ["move", "drag", "stage", "pipeline"],
      "description": "Drag the deal card into the destination stage column. The board updates after the save succeeds.",
      "sources": ["src/components/deals-board.tsx#handleDrop"]
    }
  ]
}
```

Keep 1–500 entries. The app name and each title can be up to 120 characters.
The version and each keyword can be up to 80 characters. Routes and citations
can be up to 240 characters, and descriptions up to 800. Use up to 20 keywords
and 1–6 citations per entry.

When refreshing a guide, preserve unrelated verified entries and update
`version` when the documented behavior changes.
