import type { Screen } from "e2e";

/**
 * Searches the open file picker and opens the file. The picker opens no row of an earlier search,
 * so this waits until README.md, which every project has, has come and gone.
 */
export async function pickFile(screen: Screen, name: string) {
  const readme = screen.getByRole("option", "README.md", { exact: false }).first();
  await readme.waitFor();
  await screen.getByPlaceholder("Search files…").fill(name);
  await readme.waitFor({ state: "hidden" });
  await screen.getByRole("option", name, { exact: false }).tap();
}
