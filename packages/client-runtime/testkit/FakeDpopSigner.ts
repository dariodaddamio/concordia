import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as DpopProof from "../src/authorization/dpopProof.ts";

export interface RecordedDpopProof {
  readonly method: string;
  readonly url: string;
  readonly accessToken: string | undefined;
}

export interface FakeDpopSigner {
  readonly thumbprint: string;
  readonly proofs: Array<RecordedDpopProof>;
  readonly layer: Layer.Layer<DpopProof.DpopSigner>;
}

export const makeFakeDpopSigner = (thumbprint = "thumbprint-1"): FakeDpopSigner => {
  const proofs: Array<RecordedDpopProof> = [];
  let counter = 0;
  const service = DpopProof.DpopSigner.of({
    thumbprint: Effect.succeed(thumbprint),
    createProof: (input) =>
      Effect.sync(() => {
        proofs.push({
          method: input.method,
          url: input.url,
          accessToken: input.accessToken,
        });
        return `dpop-proof-${++counter}:${input.method}:${new URL(input.url).pathname}`;
      }),
  });
  return {
    thumbprint,
    proofs,
    layer: Layer.succeed(DpopProof.DpopSigner, service),
  };
};
