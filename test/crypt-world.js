// The Ogre's Crypt (OWF 0.19, the spec's example) as a game for the tests of conditions and of the runner. Not a test file.
import { readFileSync } from "node:fs";
import { replay } from "../src/play.js";

export const CRYPT = JSON.parse(readFileSync(new URL("./fixtures/crypt.owf", import.meta.url)));
const ZERO = "0".repeat(64);
export const CREW = [{ id: "ada", name: "Ada" }, { id: "bo", name: "Bo" }];
/** a game of the crypt: the log is what happened before; by default the party stands in the hall */
export const crypt = (log = [{ do: "form", party: "crew", characters: ["ada", "bo"], place: "hall" }], world = CRYPT) => {
  const g = replay(world, { format: "openworld-play", play: "0.4", world: { title: world.world.title, version: world.version, sha256: ZERO }, characters: CREW, log });
  if (g.error) throw new Error(`${g.error.where}: ${g.error.reason}`);
  return g;
};
export const stateOf = (g, id) => g.world.objects.find((o) => o.id === id);
