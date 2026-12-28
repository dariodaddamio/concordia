import { CopyTooltip } from "./CopyTooltip";
import { PreviewCardPopup } from "./ui/preview-card";

/** The card of a link whose details could not be read: its address, which can still be copied. */
export function PreviewCardUrl({ url }: { url: string }) {
  return (
    <PreviewCardPopup align="center" className="max-w-80">
      <div className="px-2 py-1 text-xs leading-snug wrap-anywhere">
        <CopyTooltip value={url} />
      </div>
    </PreviewCardPopup>
  );
}
