# Text generation models

Concordia uses an LLM for lightweight background text tasks: chat titles, branch names, commit messages, PR titles/descriptions, and voice transcript cleanup.

## Where the text goes

Until you choose a model, **the chat's own account** writes these texts. They never go to another provider.

- **Which model**: The account's cheap default, if it belongs to the company the chat already talks to. Otherwise the chat's own model, at low effort where it offers that. Texts from a chat on a large model can therefore cost more than with a model you choose for them.
- **OpenCode**: One account can reach many companies. The part of the model name before the slash is the company, so a chat on `ollama/…` stays on `ollama/…`. If your OpenCode config sets `small_model`, Concordia uses that model, even if it belongs to another company. In OpenCode 2, this is the model of the `title` agent. See [where OpenCode sends your messages](./providers-opencode.md#where-your-messages-go).
- **Without a chat**, such as a review guide: The default model of the project or environment decides in the same way. Without a default model, Concordia uses your only signed-in account. With several accounts, or with OpenCode or Pi alone, it writes nothing until you choose a model.
- **When the account cannot do it**, for example at its usage limit: Nothing is sent. A chat title stays the first words of your message, a dictated text stays as you said it, and a commit message or pull request asks you to choose a model or write it yourself.

To send all of these texts to one model instead, choose it in **Settings → Chats → Models and names → Text generation model**. **Settings → Projects & code** and **Settings → Extras → Voice** have their own choices for source control and transcripts. Concordia keeps to your choice too: at its limit, it does not switch to another account. If you turn that account off, the chat's own account writes again.

A coding agent starts a session per request. Adding a dedicated **text generator** API is usually much faster and cheaper.

## Add a text generator

Open **Settings → Accounts & limits → Tools → Text generators → Add generator** (stored per environment; API keys support [Secrets](./secrets.md)):

- **OpenAI** or **Anthropic**: Enter an API key.
- **OpenRouter**: Enter an OpenRouter API key to use any model it serves.
- **Custom (OpenAI-compatible)**: Enter a base URL (e.g. Ollama at `http://localhost:11434/v1` or LM Studio—`localhost` resolves on the environment's server).

Click **Test** beside a model picker to verify the key works, or **Show models** to refresh the catalog. After you turn off or remove a generator, the chat's own account writes these texts again.

## Limitations

- **fx and Kiro** cannot write these texts. Chats on them keep the first words as their title, unless you choose a text generation model.
- **Review guides** always require a coding agent (Codex or Claude), not a text generator. If your default model is on neither, choose one under **Settings → Projects & code → Issues and reviews → Review guide model**.
- A [managed policy](./managed-policy.md) that restricts providers also disables text generators.
