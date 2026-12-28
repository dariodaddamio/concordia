import { EnvironmentId } from "@concordia/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { CommitFileButton } from "./CommitFileButton";
import { Dialog, DialogPopup, DialogTitle } from "./ui/dialog";
import { SharedTooltipProvider } from "./ui/shared-tooltip";

async function renderCommitFile({ path = "src/index.ts", root = "/repo", disabled = false } = {}) {
  const onClick = vi.fn();
  const onOpenChange = vi.fn();
  const screen = await render(
    <SharedTooltipProvider>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogPopup>
          <DialogTitle>Commit changes</DialogTitle>
          <button type="button">Before</button>
          <CommitFileButton
            linesUncounted={false}
            file={{ path, insertions: 3, deletions: 1 }}
            root={root}
            environmentId={EnvironmentId.make("commit-files")}
            isEditing={false}
            isExcluded={false}
            disabled={disabled}
            onClick={onClick}
          />
        </DialogPopup>
      </Dialog>
    </SharedTooltipProvider>,
  );
  return { screen, onClick, onOpenChange };
}

const copyButton = page.getByRole("button", { name: "Copy path" });

it.each([
  { root: "/repo", path: "C:/notes.md", expected: "/repo/C:/notes.md" },
  { root: "/repo", path: "~/notes.md", expected: "/repo/~/notes.md" },
  { root: "C:/repo", path: "docs/notes.md", expected: String.raw`C:\repo\docs\notes.md` },
])("copies $path in $root as $expected", async ({ root, path, expected }) => {
  using writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const { screen: _screen } = await renderCommitFile({ root, path });
  await using _ = _screen;
  await userEvent.hover(page.getByText(path, { exact: true }));
  await copyButton.click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(expected));
});

it.each([{ disabled: false }, { disabled: true }])(
  "reaches Copy with the keyboard inside the dialog (cannot open the file: $disabled)",
  async ({ disabled }) => {
    using writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const { screen: _screen, onClick, onOpenChange } = await renderCommitFile({ disabled });
    await using _ = _screen;
    const file = page.getByRole("button", { name: "Open src/index.ts in editor" });
    page.getByRole("button", { name: "Before" }).element().focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(file).toHaveFocus();
    await expect.element(file).toHaveAccessibleDescription(/3 additions, 1 deletions/);
    await userEvent.keyboard("{Tab}");
    await expect.element(copyButton).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith("/repo/src/index.ts"));

    await userEvent.keyboard("{Escape}");
    await expect.element(file).toHaveFocus();
    expect(onClick).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(disabled ? 0 : 1);
  },
);

it.each([{ by: "touch" }, { by: "keyboard" }])(
  "offers Copy path in the $by menu inside the dialog",
  async ({ by }) => {
    using writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const { screen: _screen, onClick, onOpenChange } = await renderCommitFile({ disabled: true });
    await using _ = _screen;
    const file = page.getByRole("button", { name: "Open src/index.ts in editor" });
    const menuItem = page.getByRole("menuitem", { name: "Copy path" });
    // The dialog moves the focus into itself once it is open, which would close the menu.
    await vi.waitFor(() =>
      expect(page.getByRole("dialog").element().contains(document.activeElement)).toBe(true),
    );
    if (by === "touch") {
      const touch = { bubbles: true, cancelable: true, pointerType: "touch" };
      page
        .getByText("src/index.ts", { exact: true })
        .element()
        .dispatchEvent(new PointerEvent("contextmenu", touch));
      await menuItem.click();
    } else {
      file.element().focus();
      await userEvent.keyboard("{Shift>}{F10}{/Shift}");
      await expect.element(menuItem).toBeVisible();
      await userEvent.keyboard("{ArrowDown}{Enter}");
    }
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith("/repo/src/index.ts"));
    await expect.element(menuItem).not.toBeInTheDocument();
    expect(onClick).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  },
);
