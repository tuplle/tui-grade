// Writes the JSON Schemas of assignment.yaml and of scenario files into docs/schema/, where GitHub Pages serves them
// at a fixed URL. They describe the built-in plugins; an assignment with plugins of its own uses `tui-grade schema <dir>`.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGrader } from '../src/grader.ts';

const BASE_URL = 'https://tuplle.github.io/tui-grade/schema/';
const out = join(fileURLToPath(new URL('..', import.meta.url)), 'docs', 'schema');

const schemas = await createGrader({}).schemas();
await mkdir(out, { recursive: true });
for (const [name, schema] of Object.entries(schemas)) {
  const file = `${name}.json`;
  await writeFile(join(out, file), `${JSON.stringify({ $id: BASE_URL + file, ...schema }, null, 2)}\n`);
  console.log(`${BASE_URL}${file}`);
}
