---
title: Add widgets
description: Put live numbers, charts and lists on the Dashboard, Tasks and Code pages, and make your own.
order: 7
---

Widgets show live information on the Dashboard, Tasks and Code pages. Commits, Tasks and Automations come with Team Machine, and you can add your own for anything a script can measure, such as a release, a queue or a server.

Hold a widget on a phone, or right-click it on a computer, to edit the page's widgets, change its size or remove it. A widget offers only the sizes it was made with.

## See what runs on a schedule

**Automations** lists the schedules on every machine, when each last ran and whether it worked. On an iPhone, swipe the bottom bar to its second page to open it.

## Ask an agent for one

This is the easiest way. Say what you want to see and where it comes from:

> Add a widget that shows how many support emails are unanswered and how old the oldest one is.

## Make one yourself

A widget is a folder in `~/.team-machine/config/plugins/<name>/`, or in `.team-machine/plugins/<name>/` for one project.

`plugin.ts` collects the values on a schedule:

```ts
import { definePlugin } from 'team-machine'

export default definePlugin({
  title: 'Open Issues',
  symbol: 'exclamationmark.circle',
  place: { dashboard: 'small' },
  collect: {
    every: '15m',
    async run({ sh }) {
      const open = Number(await sh('gh issue list --state open --limit 500 --json number --jq length'))
      return { values: { 'issues.counts': [{ label: 'Open', value: open, unit: 'count' }] } }
    },
  },
})
```

There is one Markdown file for each size, named `tiny.md`, `small.md`, `medium.md` or `large.md`:

```md
<Widget size="small" title="Open Issues" symbol="exclamationmark.circle">
  <MetricGrid data="issues.counts" />
</Widget>
```

`preview.json` holds sample values in the same shape. A layout can use `Metric`, `MetricGrid`, `Chart`, `Trends` and `List`.

Run the collector once to check it, then look at what it stored:

```sh
tm plugin run <name>
tm plugin show <name>
```
