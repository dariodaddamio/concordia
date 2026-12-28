# Antigravity

Google's agent, with a sign-in separate from your terminal and editor.

1. Click **Set up** next to Antigravity on the Welcome page. Concordia installs Google's command line tool, or its own copy of it (1.25 GiB of free disk space).
2. Sign in with Google. On another device, paste the code from Google's page into Concordia.

It needs version 1.5.1, better 1.5.22. To use a certain program, set **Binary path**.

| **Sign-in method**             | What you need                                                       |
| ------------------------------ | ------------------------------------------------------------------- |
| **Google account**             | A personal account                                                  |
| **Gemini Enterprise**          | A Google Cloud project and its location                             |
| **Gemini API key**             | The key                                                             |
| **Agent Platform (Vertex AI)** | A key, or project and location with Application Default Credentials |

For another account, add a second Antigravity entry. **Disable** keeps the sign-in, **Sign out** removes it.

## Good to know

| Topic                         | What applies                                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Models                        | Those of your Google account, also Claude and GPT if your plan has them                                         |
| Skills                        | From `.gemini/skills`, `.agents/skills` and `.agent/skills` in the project, and `~/.gemini/config/skills`       |
| Rules                         | `~/.gemini/AGENTS.md`, `~/.gemini/GEMINI.md` and `~/.gemini/config/rules`                                       |
| MCP servers                   | `~/.gemini/config/mcp_config.json`. While it lists servers, another provider writes titles and commit messages. |
| `/goal`                       | Sets a goal. To end it, press **Stop** and tell the agent.                                                      |
| Empty folders                 | Antigravity creates `.gemini/skills` and `.agents/skills` in your project                                       |
| Error `SUBSCRIPTION_REQUIRED` | See [Google's plans](https://antigravity.google/docs/plans)                                                     |

### Skills and attachments

Images, PDFs and text files go to the model, and videos to Gemini models. Audio (AAC, FLAC, MP3, M4A, MP4, OGG, WAV, WebM) can have 20 MiB per file, and images and audio together 30 MiB in a message. Of anything larger or of another type, the agent gets the path.
