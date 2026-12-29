# groundshift

English | [한국어](README.ko.md)

**When a decision changes, the work you already finished under it comes back to you.** For developers and small teams who work with several coding agents, such as Claude Code.

![A coupon rule changes from one to two, and three finished pieces of work come back for review](docs/images/demo.gif)

## The problem

I split work between AI agents (planning, design, development) and kept the decisions and approvals for people. Agents forget everything when a conversation ends, so we had them write decisions down.

Then one day a screen was showing the same number twice. Nobody had coded it wrong. Two specs, written at different times, both applied, and the screen faithfully followed both. Writing decisions down did not tell us **whether finished work still matched them**.

Say you settle on "one coupon per order" on Tuesday, and the page and API get done. On Thursday it becomes "up to two". The new decision is on record, but Tuesday's work still says "done". groundshift connects the two.

## How it works

![Agents and people add to the records, status is computed from them, and finished work comes back when a decision changes](docs/images/loop.svg)

1. Agents save your request in your own words. When something needs deciding, they propose it.
2. You approve it on your screen. Until then it is not a decision.
3. To finish a piece of work, an agent lists the decisions it followed, or says why there were none.
4. When one of those decisions changes, the finished work comes back. For each piece you choose "Still fine" or "Redo".

If two documents disagree, agents do not pick a side. They show you both, and your ruling becomes the new decision.

## Quick start

You need Node.js 20 or later.

```bash
npm install -g https://github.com/CodingGamePlayer/groundshift/releases/download/v0.1.1/groundshift-0.1.1.tgz

cd your-project
groundshift init
claude mcp add --scope project groundshift -- groundshift mcp
groundshift open
```

Then give Claude Code work as usual. The MCP server tells the agent how to use it. Other agents that speak MCP can run `groundshift mcp` as a stdio server, but Claude Code is the only one I have tried ([what happened](docs/claude-code.md), in Korean).

The screen is in English, or in Korean if your browser is.

To look around first, clone this repo and run `npm install`, then `npm run demo`.

## Choices

**Status is never stored.** Each event is one file that is never edited. How far a request has come and what needs another look are worked out from those files every time. Records made on two git branches do not collide, and if the branches decided differently, you are asked which is right. The wiki file can conflict; `groundshift wiki` rebuilds it.

**Nothing is reopened automatically.** Often the finished work is still fine. Redoing it costs time, so a person decides, and that call is recorded too.

**Edits to the wiki are not overwritten.** `groundshift/WIKI.md` lists the decisions in force and is rebuilt from the records. If someone edits it by hand, you are asked whether the record or the edit is right.

## How is this different?

- [Backlog.md](https://github.com/MrLesk/Backlog.md) is the better choice if you want a task board with a decision log. It warns you about a replaced decision when you open a task. In my test, finished tasks did not go back into the inbox, and there was no place to record "checked, still fine".
- [mnema](https://github.com/mnema-work/mnema) and [edda](https://github.com/fagemx/edda) are strong at tamper-evident decision records. I did not find a step in their docs that brings finished work back to a person.

The full comparison and the options I dropped are in the [design notes](docs/design.md) (in Korean).

## Limits

- If an agent leaves out a decision it followed, that work will not come back.
- Approving is only possible on the screen, not through MCP. This is not a security barrier against an agent with shell access on the same computer.
- Requests are saved word for word, so they may contain sensitive text. Only common secret key formats are blocked. Check `groundshift/` before committing it to a public repo.
- The screen only opens on your own computer. Teams share records through git.

## Development

```bash
npm install
npm test              # the screen tests need Chrome
npm run demo:record   # retake the pictures above
```

[MIT](LICENSE)
