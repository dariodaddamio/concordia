# Voice input

This page explains how to dictate instead of type, where your voice is turned into text, and how to get better results. You can dictate into messages, into comments on replies, files, diffs and pull requests, and in the desktop app into notes on web pages. Nothing goes to an agent until you send it.

## Dictate and shortcuts

1. Press the microphone button or `mod+Shift+D`. `mod` is `Ctrl`, or `Cmd` on a Mac.
2. Speak, for up to 5 minutes. You can go on typing, paste text or mention files at the same time.
3. Press **Stop** or the shortcut again. The text appears in your draft.

**Send** while you record finishes the text and sends it at once. In a comment, its own button does the same. `Escape` throws the recording away and keeps what you typed.

In **Settings → Extras → Voice → Advanced → Dictation shortcut**, you choose whether you hold the keys while you speak (**Hold**), press them to start and stop (**Toggle**), or can do both (**Auto**). You change the keys in [Keybindings](./keybindings.md).

In a web browser, recording works only if the address of Concordia starts with `https` or is `localhost`. For a server with a plain `http` address, use the desktop app.

## Choose where audio goes

If Concordia runs on the computer you sit at, the first press of the microphone chooses this computer. It downloads a speech model once, and your voice stays there. Everywhere else, you first choose a place in **Settings → Extras → Voice → Transcribe with**. You can change it there at any time:

| Transcribe with                                               | Where your voice goes                                                                                                                                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An environment                                                | To that computer, which turns it into text and then deletes the recording. If it cannot be reached, Concordia does not use another one in secret.                                                            |
| OpenAI, Grok, OpenRouter or ElevenLabs                        | Through an environment to that company. Save its API key or a [secret reference](./secrets.md#use-secret-references) on the environment. For OpenRouter, you can choose **Sign in with OpenRouter** instead. |
| **On this Mac**, Apple Speech, in the desktop app on macOS 26 | Nowhere. Silence filtering and the removal of filler words do not work with it, and your dictionary works only with cleanup.                                                                                 |
| **Off**                                                       | Nowhere. If **Raw audio** is off too, the microphone button and the shortcut are gone.                                                                                                                       |

OpenRouter begins with a default model. Each person can choose another one in the same settings. Concordia asks OpenRouter to keep no data.

## Set up a local transcription model

If an environment turns your voice into text, it needs a speech model. The line **Model** in **Settings → Extras → Voice** shows which one is used and has the **Download** button.

To choose another, open **Advanced → Models**, filter by language, download one and choose **Use model**. Concordia finds files that the app Handy or Hugging Face already saved. With **Use existing** you can name a file yourself. Files for Core ML, ONNX and MLX do not work.

Under **Advanced → Recognition** you can set how the model runs:

- **Hardware**: **Auto** uses the graphics card, and changes to the processor after an error.
- **Streaming transcription** works while you speak, so the text is ready sooner. Turn it off if your computer is too slow for it.
- **Unload model** says after which time without use the model leaves the memory. With **Immediately**, it is also not loaded in advance. Otherwise, it is loaded as soon as you point at the microphone.
- **Unload now** frees the memory at once. The model stays downloaded and chosen.

## Improve recognition and cleanup

These are in **Settings → Extras → Voice**, some of them under **Advanced**. The search in Settings opens the right place.

- **Language**: Choose yours or **Auto**. Some models can also **Translate to English**.
- **Your dictionary**: Add names and special words, and how they are often misheard. This list belongs to your device. **Advanced → Dictionary** has lists for one project or environment. Together they can hold 100 entries, and those of the project count first.
- **Silence filtering** leaves out silence and is on by default. **Remove filler words** leaves out words such as "um".
- **Clean up transcripts** lets a model correct punctuation, numbers and places where you corrected yourself. It is off by default. The model gets the text and the draft around it, never your voice. It is your [text generation model](./text-generation.md), or the **Cleanup model** if you choose one. **Correction cue** is a phrase of your own, such as "scratch that". **Skip** inserts the text without cleanup.

## Microphones and testing

Under **Advanced → Microphone**, put your microphones in order. Concordia uses the first one that is connected. **Test microphone** records 10 seconds and plays them back, on your device only. **Test model** shows the text of the model without cleanup.

## Send a recording

Some models can listen to a recording themselves. Turn on **Settings → Extras → Voice → Raw audio** on this device, and the microphone records a message for such a model instead of writing text. Press **Send** to stop and send in one step, or **Stop** to hear it first, remove it or add text. The recording goes to the environment of the chat as soon as it is attached, and to the agent when you send. It stays in the chat, where you can play it.

| Agent                                                            | What it can hear                                               |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| Codex                                                            | Recordings, with models that say they accept audio             |
| [Antigravity](./providers-antigravity.md#skills-and-attachments) | WAV and other formats, up to 20 MiB per file                   |
| [ACP agents](./providers-acp.md) that say they accept audio      | WAV, up to 10 MiB per message. Other files they get as a path. |

With other models, and in fields other than the message, the microphone still writes text. You can also attach a `.wav` file that you already have.

If you want no microphone at all, set **Transcribe with** to **Off** and turn off **Raw audio**. [Reading replies aloud](./composer.md#read-replies-aloud) still works.
