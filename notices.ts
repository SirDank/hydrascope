import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface Package {
  name: string;
  version: string;
  license?: string;
  dependencies?: Record<string, string>;
}

const read = (dir: string) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Package;

/** Where `name` is installed for the package in `from`. */
function locate(name: string, from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const found = join(dir, 'node_modules', name);
    if (existsSync(join(found, 'package.json'))) return found;
    if (dir === dirname(dir)) throw new Error(`Licence notices: ${name} is not installed.`);
  }
}

/** The licence texts of everything the extension ships. Fails when one is missing, so a release never goes out without it. */
export function thirdPartyNotices(root: string): string {
  const texts = new Map<string, string>();
  const add = (dir: string) => {
    const { name, version, license, dependencies = {} } = read(dir);
    const title = `${name} ${version} (${license})`;
    if (texts.has(title)) return;
    const files = readdirSync(dir).filter((file) => /^(licen[cs]e|copying|notice)/i.test(file)).sort();
    if (!files.length) throw new Error(`Licence notices: ${name} has no licence file.`);
    texts.set(title, files.map((file) => readFileSync(join(dir, file), 'utf8').trim()).join('\n\n'));
    follow(dependencies, dir);
  };
  // Types are not in the build.
  const follow = (names: Record<string, string>, from: string) =>
    Object.keys(names).filter((name) => !name.startsWith('@types/') && name !== 'csstype').forEach((name) => add(locate(name, from)));
  follow(read(root).dependencies ?? {}, root);
  texts.set('WXT (MIT)', readFileSync(join(root, 'licenses/wxt.txt'), 'utf8').trim());
  texts.set('Site logos from lobehub/lobe-icons (MIT)', readFileSync(join(root, 'licenses/lobe-icons.txt'), 'utf8').trim());
  const line = '='.repeat(80);
  return `Hydrascope includes the work below. Its own licence is in LICENSE.txt.\n\n${[...texts].map(([title, text]) => `${line}\n${title}\n${line}\n\n${text}\n`).join('\n')}`;
}
