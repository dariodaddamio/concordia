import type {
  ModelSelection,
  ProviderDriverKind,
  ServerProvider,
  ServerProviderModel,
} from "@concordia/contracts";

import { getModelSelectionStringOptionValue, getProviderOptionCurrentValue } from "./model.ts";

/**
 * How strong a model family is, strongest first. Providers name no strength on the wire, but they
 * keep a family's name across releases, so this lists families and never versions. A family the
 * table lacks counts as `UNKNOWN_STRENGTH`. `ModelManifest.test.ts` holds it against the order of
 * `currentModels` in the manifest, so a provider's new line-up shows up there.
 */
const FAMILIES_BY_STRENGTH = [
  ["fable", "astra"],
  ["opus", "sol"],
  ["sonnet", "terra"],
  ["haiku", "luna", "mini", "nano", "spark"],
] as const;

/** The middle: neither the strongest model for a small job nor the smallest for a hard one. */
const UNKNOWN_STRENGTH = 2;

/** The row of the table a model belongs to, 0 for the strongest, or undefined for a new family. */
export function modelStrength(slug: string): number | undefined {
  const words = slug.toLowerCase().split(/[^a-z]+/);
  const row = FAMILIES_BY_STRENGTH.findIndex((families) =>
    families.some((family) => words.includes(family)),
  );
  return row === -1 ? undefined : row;
}

/**
 * The model that stands in on an account of another provider: equally strong, else the nearest,
 * the smaller one first. Only a model of a known family is chosen without a person, and one its
 * provider still lists as current before a retired one.
 */
export function defaultStandIn(
  model: string,
  target: Pick<ServerProvider, "models">,
): ServerProviderModel | undefined {
  const wanted = modelStrength(model) ?? UNKNOWN_STRENGTH;
  const candidates = target.models.flatMap((candidate) => {
    const strength = candidate.isCustom ? undefined : modelStrength(candidate.slug);
    return strength === undefined
      ? []
      : [
          {
            candidate,
            retired: candidate.isLegacy === true ? 1 : 0,
            distance: Math.abs(strength - wanted) - (strength > wanted ? 0.5 : 0),
          },
        ];
  });
  return candidates.toSorted(
    (left, right) => left.retired - right.retired || left.distance - right.distance,
  )[0]?.candidate;
}

const EFFORT_OPTIONS = ["effort", "reasoningEffort"];
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

const effortDescriptor = (model: ServerProviderModel | undefined) =>
  model?.capabilities?.optionDescriptors?.find(
    (descriptor) => descriptor.type === "select" && EFFORT_OPTIONS.includes(descriptor.id),
  );

/** `to` with the effort nearest to the one `from` runs at, the lower of two equally near ones. */
export function withNearestEffort(
  from: ModelSelection,
  fromModel: ServerProviderModel | undefined,
  to: ModelSelection,
  toModel: ServerProviderModel | undefined,
): ModelSelection {
  const chosen = EFFORT_OPTIONS.map((id) => getModelSelectionStringOptionValue(from, id)).find(
    (value) => value !== undefined,
  );
  const effort = chosen ?? getProviderOptionCurrentValue(effortDescriptor(fromModel));
  const rank = typeof effort === "string" ? EFFORTS.indexOf(effort) : -1;
  const target = effortDescriptor(toModel);
  if (rank === -1 || target?.type !== "select") return to;
  const nearest = target.options
    .map(({ id }) => ({ id, rank: EFFORTS.indexOf(id) }))
    .filter((option) => option.rank !== -1)
    .toSorted(
      (left, right) =>
        Math.abs(left.rank - rank) - Math.abs(right.rank - rank) || left.rank - right.rank,
    )[0];
  return nearest === undefined ? to : { ...to, options: [{ id: target.id, value: nearest.id }] };
}

/** What any account of `driver` says about a model, for a chat whose own account is gone. */
export const modelOf = (
  providers: ReadonlyArray<Pick<ServerProvider, "driver" | "models">>,
  driver: ProviderDriverKind | undefined,
  slug: string,
): ServerProviderModel | undefined =>
  providers
    .filter((provider) => provider.driver === driver)
    .flatMap((provider) => provider.models)
    .find((model) => model.slug === slug || model.aliases?.includes(slug) === true);
