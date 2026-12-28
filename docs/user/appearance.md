# Appearance and themes

Change colors, light and dark, fonts and motion. These settings belong to your device.

Open **Settings → Look**, or press `Ctrl+Alt+A` for the themes. `Ctrl+Alt+Shift+A` goes through system, light and dark. A theme can have different versions for light and dark.

| Setting in **Look**                       | What it does                                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------- |
| **Panels and windows → Panel animations** | Lets panels slide open, for up to 400 ms. Off by default.                        |
| **Chat details → Render math**            | Shows LaTeX such as `$…$` and `$$…$$` as formulas. Write `\$` for a dollar sign. |
| **Chat details → Composer context**       | Keeps the branch and worktree below the message box                              |

## Make a theme

Choose **Create theme** in **Settings → Look**. You can change the colors, import a Concordia or VS Code theme, and export yours. Or ask an agent in Full access, for example "give Concordia a solarized theme".

### Custom CSS

**Custom CSS** in the theme editor changes more than colors. Use attributes such as `[data-slot="button"]`, because class names change between versions. `.dark` limits a rule to dark mode. Files from outside are blocked.

If the CSS hides something you need, press `Ctrl+Alt+A` and choose another theme.

## Environment themes

A server can offer themes to everyone who uses it. Save an exported theme as `~/.concordia/userdata/themes/nightfall.json` on it, or write a short one:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": { "error": "#f7768e" }
}
```

| Command                         | What it does                                |
| ------------------------------- | ------------------------------------------- |
| `concordia theme set nightfall` | Makes it the default and switches all to it |
| `concordia theme clear`         | Removes the default                         |
| `concordia theme show`          | Lists the themes                            |

For a background image, put a JPEG, PNG or WebP of up to 16 MB beside the file, such as `nightfall.jpg`, and add this CSS to the theme:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```
