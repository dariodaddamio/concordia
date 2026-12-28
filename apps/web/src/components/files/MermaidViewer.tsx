import { mermaidSourceLoadsResources } from "@concordia/shared/besideChat";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { MermaidDiagram } from "../chat/MermaidDiagram";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";

export default function MermaidViewer(props: {
  readonly text: string;
  readonly zoom?: number | undefined;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState<string | null>(null);
  if (mermaidSourceLoadsResources(props.text))
    return (
      <div role="alert" className="p-6 text-xs text-muted-foreground">
        <T>
          This diagram contains resource URLs, markup, node metadata, or custom configuration. Show
          Mermaid source to inspect it safely.
        </T>
      </div>
    );
  const zoom = props.zoom ?? 1;
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto p-6 [&_*]:animate-none!">
      {/* The diagram lays out for the width it has at 100%, so zooming never rearranges it. */}
      <div
        className={cn("mx-auto", props.zoom !== undefined && "flex flex-col justify-center")}
        style={{
          zoom,
          width: `${zoom * 100}%`,
          ...(props.zoom !== undefined && { minHeight: `${Math.max(1, zoom) * 100}%` }),
        }}
      >
        <MermaidDiagram source={props.text} onExpand={setExpanded} />
      </div>
      {expanded ? (
        <ExpandedImageDialog
          preview={{ images: [{ src: expanded, name: gt`Mermaid diagram` }], index: 0 }}
          onClose={() => setExpanded(null)}
        />
      ) : null}
    </div>
  );
}
