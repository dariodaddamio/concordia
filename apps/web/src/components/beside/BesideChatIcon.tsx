import type { BesideChatItem, BesideChatShow } from "@concordia/contracts";
import {
  AppWindowIcon,
  FileTextIcon,
  FilmIcon,
  GalleryHorizontalEndIcon,
  Globe2Icon,
  ImageIcon,
  LayoutGridIcon,
  type LucideProps,
  NetworkIcon,
} from "lucide-react";

export function BesideItemIcon({
  item,
  ...props
}: LucideProps & { readonly item: Pick<BesideChatItem, "kind"> }) {
  switch (item.kind) {
    case "page":
      return <AppWindowIcon {...props} />;
    case "image":
      return <ImageIcon {...props} />;
    case "video":
      return <FilmIcon {...props} />;
    case "diagram":
      return <NetworkIcon {...props} />;
    case "note":
      return <FileTextIcon {...props} />;
    case "web":
      return <Globe2Icon {...props} />;
  }
}

export function BesideShowIcon({
  show,
  ...props
}: LucideProps & { readonly show: BesideChatShow }) {
  const [item, ...others] = show.items;
  if (item && others.length === 0) return <BesideItemIcon item={item} {...props} />;
  return show.layout === "grid" ? (
    <LayoutGridIcon {...props} />
  ) : (
    <GalleryHorizontalEndIcon {...props} />
  );
}
