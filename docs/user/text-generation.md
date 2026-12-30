# Text generation models

Choose which model writes chat titles, branch names, commit messages, pull request texts and cleaned-up dictation.

Choose it in **Settings → Chats → Models and names → Text generation model**. Commit messages and dictation have their own choices in **Projects & code** and **Extras → Voice**.

## Where the text goes

| Situation                           | Who writes                                                                                                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| You chose a model                   | That model, and no other when it is at its limit                                                                                                                  |
| You chose nothing                   | The chat's account uses a cheaper model from the same company or the chat's own. OpenCode uses its configured `small_model`, which can come from another company. |
| No chat, such as for a review guide | The default model's account, or your only one. With several accounts and no default model, nobody.                                                                |
| The account cannot do it            | Nobody. The title stays the first words of your message, and you write the commit message yourself.                                                               |

fx and Kiro cannot write these texts. [Review guides](./source-control.md#review-guides-beta) need Claude or Codex.

The [brief for a fresh session](./portable-handoffs.md#the-brief) uses the model you chose on an eligible account. With no choice, the chat's account uses a small model such as Claude Haiku. A brief is written only when the account's plan covers it.

## Add a text generator

A direct connection to a model is faster and cheaper than an agent. Choose **Settings → Accounts & limits → Tools → Text generators → Add generator**:

- **OpenAI**, **Anthropic** or **OpenRouter** with an API key
- **Custom (OpenAI-compatible)** with an address, for example Ollama at `http://localhost:11434/v1`

**Test** beside the model picker checks the key. A [managed policy](./managed-policy.md) that limits providers turns text generators off.
