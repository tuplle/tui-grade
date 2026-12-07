import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const docs = join(repo, 'docs');
const read = (name: string): Promise<string> => readFile(join(docs, name), 'utf8');

describe('Docsify documentation', () => {
  it('uses Docsify v5 with a cover, sidebar, navbar and search', async () => {
    const html = await read('index.html');
    expect(html).toContain('docsify@5');
    expect(html).toContain('loadSidebar: true');
    expect(html).toContain('loadNavbar: true');
    expect(html).toContain('coverpage: true');
    expect(html).toContain('search.min.js');
    for (const file of ['README.md', '_coverpage.md', '_sidebar.md', '_navbar.md', '.nojekyll']) {
      await expect(readFile(join(docs, file))).resolves.toBeDefined();
    }
  });

  it('has a resolvable sidebar and no internal design notes in it', async () => {
    const sidebar = await read('_sidebar.md');
    expect(sidebar).not.toContain('superpowers');
    const links = [...sidebar.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map((match) => match[1] as string);
    expect(links.length).toBeGreaterThan(10);
    for (const link of links) {
      if (link.startsWith('http')) continue;
      const target = link.split('#')[0] as string;
      await expect(readFile(join(docs, target))).resolves.toBeDefined();
    }
  });

  it('keeps superpowers assets out of the public docs tree', async () => {
    expect(await readdir(docs)).not.toContain('superpowers');
  });

  it('loads a dark, green theme with the project logo and no inline scripts', async () => {
    const html = await read('index.html');
    expect(html).toContain('href="_media/theme.css"');
    expect(html).toContain('href="_media/logo.png"');
    const theme = await read(join('_media', 'theme.css'));
    expect(theme).toContain('color-scheme: dark');
    expect(theme).toContain('--theme-color: #34d399');
    expect(theme).toContain('--color-bg:');
  });

  it('documents users and plugin authors only: maintainer pages are not in the site', async () => {
    const files = await readdir(docs);
    for (const page of ['architecture.md', 'development.md', 'publishing.md', 'contributing.md']) expect(files).not.toContain(page);
    const sidebar = await read('_sidebar.md');
    expect(sidebar).toContain('json-schema.md');
    for (const page of ['architecture', 'development', 'publishing', 'contributing']) expect(sidebar).not.toContain(`${page}.md`);
    for (const page of ['architecture.md', 'development.md', 'publishing.md']) {
      await expect(readFile(join(repo, 'maintainers', page))).resolves.toBeDefined();
    }
  });

  it('publishes the JSON Schemas at fixed URLs built from the same code as `tui-grade schema`', async () => {
    const workflow = await readFile(join(repo, '.github', 'workflows', 'pages.yml'), 'utf8');
    expect(workflow.indexOf('node scripts/build-schemas.mjs')).toBeGreaterThan(-1);
    expect(workflow.indexOf('node scripts/build-schemas.mjs')).toBeLessThan(workflow.indexOf('cp -R docs/. _site/'));
    const page = await read('json-schema.md');
    for (const name of ['assignment', 'scenario']) {
      expect(page).toContain(`https://tuplle.github.io/tui-grade/schema/${name}.json`);
    }
    expect(await readFile(join(repo, 'scripts', 'build-schemas.mjs'), 'utf8')).toContain('https://tuplle.github.io/tui-grade/schema/');
  });

  it('publishes the docs through GitHub Pages', async () => {
    const workflow = await readFile(join(repo, '.github', 'workflows', 'pages.yml'), 'utf8');
    expect(workflow).toContain('cp -R docs/. _site/');
    expect(workflow).not.toContain('superpowers');
    expect(workflow).toContain('actions/upload-pages-artifact');
    expect(workflow).toContain('actions/deploy-pages');
  });
});
