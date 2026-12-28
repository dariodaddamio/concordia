# Text generation models

Choose which model writes chat titles, branch names, commit messages, pull request texts and cleaned-up dictation.

Choose it in **Settings → Chats → Models and names → Text generation model**. Commit messages and dictation have their own choices in **Projects & code** and **Extras → Voice**.

## Where the text goes

| Situation                           | Who writes                                                                                                                                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| You chose a model                   | That model, and no other when it is at its limit                                                                                                                                                         |
| You chose nothing                   | The account of the chat, with a cheaper model of the same company or the chat's own. It never goes to another provider. With OpenCode, `small_model` in its settings is used, even from another company. |
| No chat, such as for a review guide | The default model's account, or your only one. With several accounts and no default model, nobody.                                                                                                       |
| The account cannot do it            | Nobody. The title stays the first words of your message, and you write the commit message yourself.                                                                                                      |

fx and Kiro cannot write these texts. [Review guides](./source-control.md#review-guides-beta) need Claude or Codex.

## Add a text generator

A direct connection to a model is faster and cheaper than an agent. Choose **Settings → Accounts & limits → Tools → Text generators → Add generator**:

- **OpenAI**, **Anthropic** or **OpenRouter** with an API key
- **Custom (OpenAI-compatible)** with an address, for example Ollama at `http://localhost:11434/v1`

**Test** beside the model picker checks the key. A [managed policy](./managed-policy.md) that limits providers turns text generators off.
