// OpenWorld Core: from a YAML folder to an .owf world (SPEC.md §14.3).
// The caller reads and parses the files: give it [{ path, data }], path relative to the folder
// with "/" separators, data the parsed YAML document.

/** -> { world, problems }: world is null when the folder has no world.yaml at its root */
export function liftFolder(files) {
  const problems = [];
  const sorted = [...files].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
  const metas = sorted.filter((f) => f.path === "world.yaml");
  if (metas.length !== 1) problems.push(metas.length ? "several world.yaml" : "no world.yaml at the root of the folder");
  const objects = [];
  const lift = (o, parent) => {
    if (!o || typeof o !== "object") return;
    const { contents, $schema, ...rest } = o;
    objects.push(parent ? { ...rest, parent } : rest);
    (Array.isArray(contents) ? contents : []).forEach((c) => lift(c, o.id));
  };
  for (const f of sorted) if (f.path !== "world.yaml") lift(f.data, null);
  const m = metas[0]?.data;
  return { world: m ? { format: m.format, version: m.version, world: m.world, objects } : null, problems };
}
