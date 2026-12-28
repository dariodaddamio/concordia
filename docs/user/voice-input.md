# Voice input

Dictate messages and comments, and let Concordia read replies aloud.

## Dictate

1. Press the microphone or `Ctrl+Shift+D` and speak, for up to 5 minutes.
2. Press **Stop** or the shortcut again. The text appears in your draft. **Send** stops and sends at once, and `Escape` throws the recording away.

In a browser, the address of Concordia has to start with `https` or be `localhost`.

The first press downloads a speech model if Concordia runs on the computer you sit at. Otherwise choose in **Settings → Extras → Voice → Transcribe with**:

| Transcribe with                        | Where your voice goes                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| An environment                         | To that computer, which deletes the recording afterwards                                   |
| OpenAI, Grok, OpenRouter or ElevenLabs | Through your environment to that company, with your API key or **Sign in with OpenRouter** |
| **Off**                                | Nowhere                                                                                    |

## Get better results

These are in **Settings → Extras → Voice**, some under **Advanced**:

| Setting                     | What it does                                                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Language**                | Yours, or **Auto**                                                                                                                                   |
| **Your dictionary**         | Names and special words, up to 100                                                                                                                   |
| **Clean up transcripts**    | A model corrects punctuation and slips. It gets the text and your draft, never your voice. Off by default.                                           |
| **Models**                  | Other speech models by language.                                                                                                                     |
| **Streaming transcription** | Writes while you speak. Turn it off if the computer is too slow.                                                                                     |
| **Dictation shortcut**      | Hold the keys while you speak, press them to start and stop, or both                                                                                 |
| **Raw audio**               | Sends the recording itself, for models that can listen: Codex, Antigravity (20 MiB per file) and ACP agents that accept audio (WAV, 10 MiB in total) |

## Read replies aloud

1. Choose a voice in **Settings → Extras → Voice → Read aloud → Speech provider**.
2. Choose **Read aloud** beside a reply. Click a word to go on from there.

| Voice                            | Where the text goes                                            |
| -------------------------------- | -------------------------------------------------------------- |
| System voices                    | Stays on your device                                           |
| **Local model**                  | To your environment                                            |
| Grok TTS, OpenRouter, ElevenLabs | Through your environment to that company, which charges for it |

The default local model is Kokoro (about 220 MB, best in English). Qwen3-TTS (2 to 2.8 GB) sounds more natural and needs a graphics card.
