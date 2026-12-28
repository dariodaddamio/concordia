import type { ServerProvider, ServerSettings } from "@concordia/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** `home` is the agent's own folder and applies to every project; the others are in the project. */
export interface AgentFileLocation {
  readonly scope: "home" | "project";
  readonly path: string;
}

interface AgentFiles {
  readonly home: string;
  readonly hooks: ReadonlyArray<AgentFileLocation>;
  readonly memory: ReadonlyArray<AgentFileLocation>;
}

const home = (path: string): AgentFileLocation => ({ scope: "home", path });
const project = (path: string): AgentFileLocation => ({ scope: "project", path });

const AGENT_FILES: Partial<Record<string, AgentFiles>> = {
  claudeAgent: {
    home: "~/.claude",
    hooks: [
      home("settings.json"),
      project(".claude/settings.json"),
      project(".claude/settings.local.json"),
    ],
    memory: [
      home("CLAUDE.md"),
      project("CLAUDE.md"),
      project(".claude/CLAUDE.md"),
      project("CLAUDE.local.md"),
    ],
  },
  codex: {
    home: "~/.codex",
    hooks: [home("hooks.json"), home("config.toml"), project(".codex/hooks.json")],
    memory: [home("AGENTS.md"), project("AGENTS.md")],
  },
  cursor: {
    home: "~/.cursor",
    hooks: [home("hooks.json"), project(".cursor/hooks.json")],
    memory: [project(".cursor/rules"), project("AGENTS.md")],
  },
};

function joinPath(folder: string, path: string) {
  const separator = folder.includes("\\") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${separator}${path.replaceAll("/", separator)}`;
}

/**
 * Where the agent looks for its hooks or instructions, or null when that is not known here.
 * These are the documented places; nothing is read, so a file may not exist.
 */
export function agentFileLocations(
  kind: "hooks" | "memory",
  driver: ServerProvider["driver"],
  folders: { readonly home: string | null; readonly project: string | null },
): ReadonlyArray<AgentFileLocation> | null {
  const files = AGENT_FILES[driver];
  if (files === undefined) return null;
  return files[kind].flatMap(({ scope, path }) => {
    const folder = scope === "home" ? folders.home || files.home : folders.project;
    return folder === null ? [] : [{ scope, path: joinPath(folder, path) }];
  });
}

const ProviderHomeConfig = Schema.Struct({ homePath: Schema.String });
const decodeProviderHome = Schema.decodeUnknownOption(ProviderHomeConfig);

/** The folder an agent's instance was given for its own files, when it is not the default one. */
export function resolveProviderHome(
  provider: ServerProvider | null,
  settings: Pick<ServerSettings, "providerInstances"> | undefined,
): string | null {
  if (provider === null) return null;
  if (provider.runtimePaths) return provider.runtimePaths.homePath;
  const configured = Option.getOrUndefined(
    decodeProviderHome(settings?.providerInstances[provider.instanceId]?.config),
  );
  return configured?.homePath.trim() || null;
}
