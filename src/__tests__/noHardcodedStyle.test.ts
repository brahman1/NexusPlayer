// The app is typed without Node's types: declare the little of `fs` and `path` this test reads with.
declare const require: (id: string) => unknown;
declare const __dirname: string;
const { readdirSync, readFileSync, statSync } = require('fs') as { readdirSync(dir: string): string[]; readFileSync(file: string, encoding: 'utf8'): string; statSync(path: string): { isDirectory(): boolean } };
const { join, relative } = require('path') as { join(...parts: string[]): string; relative(from: string, to: string): string };

// « Salle obscure » rule: colours and corner radii come from src/theme/tokens.ts only, so the whole app
// changes look in one place and no screen drifts back to its own greys.
const roots = ['components', 'screens', 'app'].map((dir) => join(__dirname, '..', dir));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = roots.flatMap(sources);

function linesMatching(pattern: RegExp): string[] {
  return files.flatMap((file) => readFileSync(file, 'utf8').split(/\r?\n/)
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => pattern.test(line))
    .map(({ index }) => `${relative(join(__dirname, '..'), file)}:${index + 1}`));
}

it('finds the source files it checks', () => {
  expect(files.length).toBeGreaterThan(50);
});

it('writes no colour outside the tokens', () => {
  expect(linesMatching(/rgba?\(|['"`]#[0-9A-Fa-f]{3,8}['"`]/)).toEqual([]);
});

it('writes no corner radius as a bare number', () => {
  expect(linesMatching(/borderRadius: \d/)).toEqual([]);
});

// No uppercase kickers: titles are in sentence case, set apart by size and weight, not by spaced capitals.
it('spaces no capital letters out', () => {
  expect(linesMatching(/letterSpacing: [1-9]/)).toEqual([]);
  // The TV's on-screen keyboard shows its keys in capitals, like a remote's.
  expect(linesMatching(/textTransform: 'uppercase'/).filter((line) => !line.includes('SearchScreen'))).toEqual([]);
});

it('writes no French label in capitals', () => {
  expect(linesMatching(/tx\('[A-ZÀÂÉÈÊÎÔÛÇ][A-ZÀÂÉÈÊÎÔÛÇ’' ·]{3,}'/)).toEqual([]);
});
