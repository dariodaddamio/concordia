import type { EnvironmentId } from "@concordia/contracts";
import { create } from "zustand";

/** The computer whose question is open, for the one dialog at the root. */
export const useOpenAtLimitQuestion = create<{ readonly environmentId: EnvironmentId | null }>(
  () => ({ environmentId: null }),
);

export const openAtLimitQuestion = (environmentId: EnvironmentId) =>
  useOpenAtLimitQuestion.setState({ environmentId });

export const closeOpenAtLimitQuestion = () =>
  useOpenAtLimitQuestion.setState({ environmentId: null });
