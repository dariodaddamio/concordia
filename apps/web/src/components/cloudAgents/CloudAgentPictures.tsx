import { T, useGT } from "gt-react";
import { useState } from "react";

import { cloudAgentEnvironment, type CloudAgentEntry } from "../../state/cloudAgents";
import { useEnvironmentQuery } from "../../state/query";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";

/** The newest pictures an agent took or opened. They are read while this is on screen. */
export function CloudAgentPictures({ agent }: { agent: CloudAgentEntry }) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    cloudAgentEnvironment.pictures({
      environmentId: agent.environmentId,
      input: { instanceId: agent.instanceId, agentId: agent.id },
    }),
  );
  const [open, setOpen] = useState<number | null>(null);
  if (query.data === null) {
    return query.error && !query.isPending ? (
      <div className="flex flex-col items-start gap-2 text-sm">
        <p>{query.error}</p>
        <Button size="sm" variant="outline" onClick={query.refresh}>
          <T>Try again</T>
        </Button>
      </div>
    ) : (
      <div role="status" aria-label={gt`Loading its pictures`} className="flex gap-2">
        <Skeleton className="h-24 w-36" />
        <Skeleton className="h-24 w-36" />
      </div>
    );
  }
  const images = query.data.pictures.map(({ mediaType, base64 }, index) => ({
    src: `data:${mediaType};base64,${base64}`,
    name: gt`Picture ${{ number: index + 1 }}`,
    mimeType: mediaType,
  }));
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-2">
        {images.map(({ src, name }, index) => (
          <li key={query.data!.pictures[index]!.id}>
            <button
              type="button"
              aria-label={gt`Open ${{ name }}`}
              className="block cursor-pointer overflow-hidden rounded-md border outline-hidden focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => setOpen(index)}
            >
              <img src={src} alt="" className="h-24 w-36 object-cover object-top" />
            </button>
          </li>
        ))}
      </ul>
      {query.data.truncated ? (
        <p className="text-xs text-muted-foreground">
          <T>Only the newest are here. All of them are on claude.ai.</T>
        </p>
      ) : null}
      {open === null ? null : (
        <ExpandedImageDialog preview={{ images, index: open }} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}
