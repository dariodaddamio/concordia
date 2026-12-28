import { makeSecretProviderDefinitionRegistry } from "@concordia/secret-provider-core/shared/definition";
import * as OnePassword from "@concordia/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
