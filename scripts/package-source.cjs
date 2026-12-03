// Reproducible source handoff from the CURRENT working tree, including new files.
// No git reset/checkout, secrets, databases, native outputs or node_modules.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const output = path.resolve(root, process.argv[2] || 'release/NexusPlayer-source');
assert.ok(['release', '.tmp-tests'].some((folder) => output.startsWith(path.join(root, folder) + path.sep)), 'Output must be a dedicated release or test subdirectory');
assert.ok(!fs.existsSync(output), 'Refusing to overwrite an existing handoff');
fs.mkdirSync(output, { recursive: true });
const allowed = ['src', 'assets', 'plugins', 'vendor', 'scripts', 'docs', '.github', 'app.json', 'app.config.js', 'eas.json', 'credentials.json.example', 'package.json', 'package-lock.json', 'tsconfig.json', 'metro.config.js', 'eslint.config.js', 'jest.config.js', '.gitignore', '.easignore', '.env.example', 'README.md', 'LICENSE', 'AGENTS.md'];
const files = [];
function copy(relative) {
  const source = path.join(root, relative);
  const item = fs.lstatSync(source);
  assert.ok(!item.isSymbolicLink(), `Unexpected symlink: ${relative}`);
  if (item.isDirectory()) {
    fs.mkdirSync(path.join(output, relative), { recursive: true });
    for (const name of fs.readdirSync(source).sort()) {
      if (name !== 'node_modules' && name !== '__pycache__') copy(path.join(relative, name));
    }
    return;
  }
  assert.ok(!/\.(db(?:-shm|-wal)?|jks|p8|p12|key|pem|mobileprovision|apk|aab|ipa)$/i.test(relative), `Private/generated file: ${relative}`);
  assert.ok(!path.basename(relative).startsWith('.env') || relative === '.env.example', `Environment secret: ${relative}`);
  const bytes = fs.readFileSync(source);
  fs.writeFileSync(path.join(output, relative), bytes, { flag: 'wx' });
  files.push({ path: relative.replace(/\\/g, '/'), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
}
for (const entry of allowed) copy(entry);
fs.writeFileSync(path.join(output, 'SOURCE_MANIFEST.json'), JSON.stringify({ version: require('../package.json').version, edition: 'local', artifactType: 'source-not-an-installer', files }, null, 2), { flag: 'wx' });
console.log(`Source handoff: ${output} (${files.length} files). No signing keys, local media databases or generated native projects.`);
