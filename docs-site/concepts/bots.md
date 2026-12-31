---
title: Bots
description: Keep an agent running with a standing job, its own icon and its own place at the top of your chats.
order: 4.5
---

A bot is an [agent](/concepts/agents-and-skills) that Team Machine keeps running. Give it a job such as watching releases, answering support or keeping disks clear, and message it whenever you want something from it.

Bots have their own section at the top of the chat list. The agents a bot starts are folded underneath it, with a count of how many there are.

## Change a bot

Hold a bot, or right-click it on a computer, and choose **Configure…** to set its name, icon, the models it uses in order and whether it always runs. The bot uses the new settings the next time it starts, and you can switch the running one right away.

## Create a bot

Ask any agent to make one for you, or add the two files yourself:

```ts
// ~/.team-machine/config/agents/release-bot/agent.ts
import { defineAgent } from 'team-machine'

export default defineAgent({
  label: 'Release Bot',
  description: 'Watches releases and reports what needs a decision.',
  icon: 'rocket/orange',
  model: 'opus',
  standing: true,
  scope: 'network',
})
```

```md
<!-- ~/.team-machine/config/agents/release-bot/instructions.md -->
Watch this project's releases. When one fails, find the cause and fix it.
Share a question with me only when I have to decide something.
```

- `standing: true` starts the bot and restarts it if it stops.
- `scope: 'network'` runs one copy across all your machines. Use `machine` for one on each, or `project` for one in each project.
- `model` takes one model or a list to try in order. To let Team Machine choose from a size, leave `model` out and set `size`.
- `parent: 'system-bot'` puts this bot underneath another one.

A repository can carry its own bots in `.team-machine/agents/<id>/`.

## Start, stop and edit a bot

```sh
tm profile list
tm profile restart release-bot
tm profile stop release-bot
tm profile edit release-bot --global
```
