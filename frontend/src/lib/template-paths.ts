/** A value that a step can use, e.g. { path: "trigger.body.name", preview: "Aysel" }. */
export interface DataPath {
  path: string;
  preview: string;
}

const MAX = 80;

/** Every single value inside sample data, as the path the workflow engine resolves ({{path}}). */
export function dataPaths(root: string, value: unknown): DataPath[] {
  const out: DataPath[] = [];
  const walk = (path: string, v: unknown, depth: number) => {
    if (out.length >= MAX) return;
    if (v !== null && typeof v === "object" && depth < 6) {
      // Lists: the first item shows the structure.
      if (Array.isArray(v)) {
        out.push({ path, preview: `[${v.length}]` });
        if (v.length) walk(`${path}[0]`, v[0], depth + 1);
        return;
      }
      // Keys with other characters (spaces, dots) cannot be written in a path.
      for (const [k, x] of Object.entries(v)) if (/^[\w-]+$/.test(k)) walk(`${path}.${k}`, x, depth + 1);
      return;
    }
    const text = v === null || v === undefined ? "" : typeof v === "object" ? "{…}" : String(v);
    out.push({ path, preview: text.length > 32 ? `${text.slice(0, 32)}…` : text });
  };
  walk(root, value, 0);
  return out;
}
