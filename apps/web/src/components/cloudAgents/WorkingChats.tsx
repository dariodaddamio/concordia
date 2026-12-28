import { useAtomValue } from "@effect/atom-react";
import { isThreadWorking } from "@concordia/client-runtime/state/thread-inbox";
import type { EnvironmentId, ProjectId, ThreadId } from "@concordia/contracts";
import { Link } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";

import { textDirection } from "~/textDirection";

import { useProjects } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { RelativeTime } from "../RelativeTime";
import { Spinner } from "../ui/spinner";

interface WorkingChat {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly since: string;
}

const keyOf = (chat: WorkingChat) => JSON.stringify(Object.values(chat));

// A chat's row changes with every word its agent writes; this list only with what it shows.
const workingChatsAtom = Atom.make((get): ReadonlyArray<WorkingChat> =>
  get(environmentThreadShells.visibleThreadShellsAtom)
    .filter(
      (thread) =>
        // A helper's work belongs to the chat that asked for it.
        thread.lineage.parentThreadId === null &&
        thread.archivedAt === null &&
        isThreadWorking(thread),
    )
    .map((thread) => ({
      environmentId: thread.environmentId,
      projectId: thread.projectId,
      threadId: thread.id,
      title: thread.title,
      since: thread.latestUserMessageAt ?? thread.createdAt,
    }))
    .sort((a, b) => b.since.localeCompare(a.since)),
).pipe(
  Atom.withEquality(
    (a: ReadonlyArray<WorkingChat>, b: ReadonlyArray<WorkingChat>) =>
      a.length === b.length && a.every((chat, index) => keyOf(chat) === keyOf(b[index]!)),
  ),
);

/** The chats whose agents work on a computer of the user's own, beside those in the cloud. */
export function WorkingChats() {
  const gt = useGT();
  const chats = useAtomValue(workingChatsAtom);
  const projects = useProjects();
  if (chats.length === 0) return null;
  return (
    <section className="flex flex-col gap-0.5">
      <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">
        <T>Chats that work now</T>
      </h2>
      <ul className="flex flex-col gap-0.5">
        {chats.map(({ environmentId, projectId, threadId, title, since }) => (
          <li key={threadId}>
            <Link
              to="/$environmentId/$threadId"
              params={{ environmentId, threadId }}
              className="flex flex-col gap-0.5 rounded-md px-3 py-2.5 outline-hidden hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span className="flex items-start gap-2.5">
                <span className="flex h-5 items-center text-primary">
                  <Spinner aria-label={gt`Working`} size="md" />
                </span>
                <span
                  className="line-clamp-2 min-w-0 text-sm wrap-anywhere"
                  dir={textDirection(title)}
                >
                  {title}
                </span>
              </span>
              <span className="flex min-w-0 justify-between gap-1.5 pl-6.5 text-2xs text-muted-foreground">
                <span className="truncate">
                  {
                    projects.find(
                      (project) =>
                        project.id === projectId && project.environmentId === environmentId,
                    )?.title
                  }
                </span>
                <span className="shrink-0 whitespace-nowrap tabular-nums">
                  <RelativeTime timestamp={since} />
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
