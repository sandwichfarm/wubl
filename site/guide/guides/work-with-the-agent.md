---
title: "Work with the agent"
description: "Set up the AGENT view with a provider and key, ask it to place modules, write clips and write new modules, and connect an outside agent."
---

# Work with the agent

The AGENT view lets an AI agent work the studio with you. You ask in plain words. The agent reads your song and then acts: it places modules, turns parameters, writes and launches clips, sets sends, tempo changes, automation and follow actions, and can write a new module for you. This page shows how to set it up and what to expect.

## Open the AGENT view

Click **AGENT** on the sidebar's bar. Or press **/**, type "agent" and choose **Sidebar: AGENT**.

![The AGENT view in the sidebar: a New conversation bar, MODE buttons SUGGEST, ASSIST, COLLAB (picked) and AUTO, a short explanation, three example requests, and a note asking you to add a connection to start.](/img/agent.webp)

## Pick a provider and add a key

The first time, the view asks you to add a connection: a provider and its key. Click **+ CONNECTION** to open the form.

1. Under **PROVIDER**, pick one: Claude, OpenRouter, ChatGPT, Gemini, Grok, Groq, Mistral, DeepSeek, Ollama (local), or Custom (OpenAI-compatible).
2. Paste your key for that provider into **API KEY**. The note under the fields says where to get one. Ollama needs no key.
3. Leave **MODEL** as it is, or type another model name. Click **↻** to fetch the provider's list of models.
4. For Claude, you can also pick an **EFFORT**, from LOW to MAX.

![The NEW CONNECTION form: NAME, PROVIDER set to Claude, an empty API KEY field with SHOW, MODEL, EFFORT from LOW to MAX, MEDIA, ENDPOINT, COLOUR, a TEST button, a note on where the key is kept, and CANCEL and SAVE.](/img/agent-connection.webp)

Click **SAVE**. The agent is ready when **CONNECTIONS**, at the foot of the view, shows the connection as on.

- **ENDPOINT** replaces the provider's address. Use it for a gateway or proxy that speaks the same API, and for **Custom**, where it's required.
- For **Ollama**, Ollama must allow the studio's address. Set the OLLAMA_ORIGINS setting on the machine that runs Ollama.

::: warning
Your key is kept in this browser's storage, and is sent only to the provider's endpoint (or the ENDPOINT you set). Requests go straight from the page and are billed to your key.
:::

Each provider keeps its own key and model. Switching provider starts a new conversation.

## Ask for something

Type in the box and press **⏎** to send. **⇧⏎** starts a new line. While the agent works, **SEND** turns into **STOP**.

On an empty conversation, the view offers a few ideas to start with, such as "Make a four-bar bassline in A minor on track 2, slot 1". Click one to send it.

Some things you can ask:

- "Put an acid bass on track 3 and a delay after it."
- "Write a two-bar drum pattern in scene 2 on the drums track, and launch it."
- "Set the tempo to 96 and start playing."
- "Make the pad darker."
- "Send the keys to return A and put a reverb on it."
- "Ramp the tempo up to 128 over the last 8 bars."
- "After 4 bars, have scene 1 move on to scene 2."
- "Write a soft bell instrument and put it on track 6."

Tracks, slots, scenes and chain places count from 1, as on screen.

## Read what it did

Each action the agent takes shows as one line in the conversation, such as "add acid to track 3". A **✓** means it worked. A failed action is marked in its place, and clicking any line shows the details, including why it failed.

You can keep editing while the agent works, even on a track you've locked against agent changes. Open **HISTORY** to see your edits marked **YOU** between the agent's steps. In **COLLAB**, each proposal covers only what the agent changed. Making an edit during **A/B** ends the audition and keeps your edit.

You can play while the agent thinks or edits. When it renders audio using your live modules, the status bar shows **RENDERING** and a percentage. You can keep editing or click **CANCEL** to stop that render. See [Mix and export](/guides/mix-and-export).

Once the preview is rendered, you can play again while the agent measures it. **STOP** cancels the agent’s pending analysis. If you started a render in **EARS**, click **ANALYSING · CANCEL** to stop the measurements and keep the previous readings.

If a call fails, wubl takes back the agent's changes. If you both changed the same value and yours came last, wubl keeps yours and tells the agent which value it kept. See [Undo and the history](/guides/undo-and-history).

## Modules the agent writes

The agent can write a new instrument or effect from scratch. Before it touches a track, wubl checks the new module the same way as **LOAD**, and also plays it once: a held note for an instrument, a tone through an effect. If it fails, or its output is broken or too loud, it's refused and the agent hears why. If it passes, it's placed on the track.

A written module shows in the BROWSER with **✦**, and comes back after a reload. Its code is kept in this browser. To play a project that uses it on another machine, that machine needs the same module. Until then it shows as stopped.

## Connect an outside agent

You can also let an agent that runs outside the studio use the same tools. Open **CONNECT AN AGENT** at the foot of the view.

- **In the browser:** turn **WEBMCP** on. This is experimental, and needs a Chrome with WebMCP turned on, behind its flag or an origin trial. Elsewhere the switch is off. Where the browser supports it, it asks you before the agent writes or loads a module.
- **In the desktop app:** turn **MCP ENDPOINT** on. The studio serves the tools on this computer only, at the **URL** shown, and the agent needs the **TOKEN**. Click **COPY claude mcp add …** to copy the command that connects Claude Code. See [The desktop app](/guides/desktop-app).

## Related

- [Load a module](/guides/load-a-module) explains the checks every module goes through.
- For the agent's tools and how to integrate your own, see the [developer docs on agents](https://docs.wubl.one/dev/agents/).
