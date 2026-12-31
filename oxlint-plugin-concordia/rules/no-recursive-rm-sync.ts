import { defineRule } from "@oxlint/plugins";
import * as Option from "effect/Option";

import { getPropertyName, unwrapExpression } from "../utils.ts";

const message =
  "Electron's rmSync follows Windows junctions with `recursive` and empties the folder they point to. Use FileSystem.remove or fs.promises.rm, which only unlink them.";

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Keep recursive rmSync out of server runtime code.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (Option.isNone(callee)) return;
        const name = getPropertyName(
          callee.value.type === "MemberExpression" ? callee.value.property : callee.value,
        );
        if (Option.isNone(name) || name.value !== "rmSync") return;
        const options = unwrapExpression(node.arguments[1]);
        if (Option.isNone(options) || options.value.type !== "ObjectExpression") return;
        const recursive = options.value.properties.some(
          (property) =>
            property.type === "Property" &&
            Option.getOrUndefined(getPropertyName(property.key)) === "recursive" &&
            !(property.value.type === "Literal" && property.value.value === false),
        );
        if (recursive) context.report({ node, message });
      },
    };
  },
});
