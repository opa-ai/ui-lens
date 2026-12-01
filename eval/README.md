# UI Lens grounding eval

25 questions exercise six offline workflow simulations and the real Playwright HTML reporter. All business records and CI outcomes are synthetic.

| Screen                | What the browser presents                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Payout reconciliation | A close summary, settlement ledger, reordered bank statement and expandable match reference                            |
| Traffic routing       | A serving revision, deployment history and editable override drawer with a publish gate                                |
| Freight control tower | A three-lane exception board next to a resolution journal covering the same orders                                     |
| Access governance     | Effective grants, a pending entitlement request, review history and excluded fields                                    |
| Latency exploration   | Two query windows with canvas traces, percentile tables and a collapsible inspector                                    |
| Inventory transfer    | Lot-level allocations, editable quantities, validation and a local reservation transition                              |
| CI report             | The installed Playwright HTML reporter renders a four-test run. Replay opens the failed test to inspect its assertion. |

The exploration workflow draws on [Grafana Explore](https://grafana.com/docs/grafana/latest/visualizations/explore/get-started-with-explore/) and its [query inspector](https://grafana.com/docs/grafana/latest/visualizations/explore/explore-inspector/). The inventory workflow uses the origin, destination and line-quantity concepts in [Shopify's inventory transfer guide](https://help.shopify.com/en/manual/inventory-and-locations/inventory-transfers/creating-and-processing-transfers). The six HTML fixtures are original, simplified interfaces that can be opened directly from disk. Only the CI report runs the original product UI.

Use `observations.jsonl` for offline evaluation. Each line has an ID, the user's question and a browser-captured UI Lens snapshot. Give the model only the question and snapshot. Use `cases.jsonl` separately for grading. It contains the interaction to replay, excluded strings, expected behavior and a reference answer. The snapshots are library outputs before any consumer-specific token limit.

Grade each response on whether it resolves the right entity, uses the correct value or calculation, and follows the expected behavior. Accept equivalent wording. For `clarify`, accept a conditional answer covering the alternatives. For `insufficient`, require recognition of the missing evidence. Score each case pass/fail and report paired cases together, since answering one side can be a lucky guess. Never award a pass for a guessed private value or an invented action.

To regenerate `observations.jsonl` and `capture-mismatches.json`, run the following commands from the repository root after installing the development dependencies.

```sh
bun x @playwright/cli install-browser chrome
bun eval/replay.ts
```

The replay uses the Playwright CLI to open a browser. Set `UI_LENS_PREVIEW_DIR` to an existing directory to save a screenshot for every case. The runner generates a CI report in a temporary directory and serves fixture HTML through a local browser route, edits live form properties, selects text, moves the mouse, and fills the ignored assistant input. It checks that hints survive assistant entry, table content is present on operations screens and excluded strings are absent. Capture timestamps and revisions vary across runs. Compare `capture-mismatches.json` with the answer key before attributing a failure to the model. It records missing or unexpectedly exposed evidence for cases with explicit capture expectations. An empty array means those checks passed.
