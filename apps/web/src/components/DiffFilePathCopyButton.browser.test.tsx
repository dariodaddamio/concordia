import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../test/render";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { DiffFilePathCopyButton } from "./DiffFilePathCopyButton";

function CopyButton(props: { onCopy: () => void; onError?: () => void }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({ timeout: 2_345, ...props });
  return <button onClick={() => copyToClipboard("text")}>{isCopied ? "Copied" : "Copy"}</button>;
}

describe("DiffFilePathCopyButton", () => {
  it("names the button Copied while the checkmark shows", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await using screen = await render(
      <DiffFilePathCopyButton filePath="src/index.ts" workspaceRoot={undefined} />,
      { router: false },
    );

    await userEvent.click(screen.getByRole("button", { name: "Copy file path" }));
    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledOnce();
    writeText.mockRestore();
  });

  it("starts no reset timer when the copy finishes after the button is gone", async () => {
    const write = Promise.withResolvers<void>();
    const copied = Promise.withResolvers<void>();
    using writeText = vi.spyOn(navigator.clipboard, "writeText").mockReturnValue(write.promise);
    await using screen = await render(<CopyButton onCopy={copied.resolve} />, { router: false });
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledOnce();
    await screen.unmount();

    using timers = vi.spyOn(globalThis, "setTimeout");
    write.resolve();
    await copied.promise;
    await Promise.resolve();
    expect(timers.mock.calls.filter(([, delay]) => delay === 2_345)).toEqual([]);
  });

  it("does not say Copied for an earlier copy that finishes after a later one failed", async () => {
    const first = Promise.withResolvers<void>();
    const copied = Promise.withResolvers<void>();
    const failed = Promise.withResolvers<void>();
    using _logged = vi.spyOn(console, "error").mockImplementation(() => {});
    using _exec = vi.spyOn(document, "execCommand").mockReturnValue(false);
    using _writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    await using screen = await render(
      <CopyButton onCopy={copied.resolve} onError={failed.resolve} />,
      { router: false },
    );
    const button = screen.getByRole("button", { name: "Copy" });
    await userEvent.click(button);
    await userEvent.click(button);
    await failed.promise;
    await act(async () => {
      first.resolve();
      await copied.promise;
    });
    expect(button.query()?.textContent).toBe("Copy");
  });
});
