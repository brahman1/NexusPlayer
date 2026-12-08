#!/usr/bin/env node
// Fixes a native memory leak in uniffi-bindgen-react-native 0.31.0-8 (run by `postinstall`, safe to run again).
//
// Its C++ copies each JavaScript string sent to Rust (an SQL statement, a page of parameters) into `new uint8_t[]`
// and hands it to an ArrayBuffer through `CMutableBuffer`, which never frees its bytes: a first import leaked about
// 1.4 GB on the TV emulator. The same happens to the copy of an error. Both sites now use a buffer that frees its
// bytes when Hermes collects the ArrayBuffer. `CMutableBuffer` stays non-owning where it views Rust memory freed
// separately.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'node_modules', 'uniffi-bindgen-react-native');
const OWNED = 'OwnedMutableBuffer';

const patches = [
  {
    file: 'cpp/includes/Bridging.h',
    find: `  uint8_t *_data;
  size_t len;
};
`,
    replace: `  uint8_t *_data;
  size_t len;
};

// Owns bytes allocated with \`new uint8_t[]\`: they are freed when the JS ArrayBuffer is collected.
class ${OWNED} : public jsi::MutableBuffer {
public:
  ${OWNED}(uint8_t *data, size_t len) : _data(data), len(len) {}
  ~${OWNED}() override { delete[] _data; }
  ${OWNED}(const ${OWNED} &) = delete;
  ${OWNED} &operator=(const ${OWNED} &) = delete;
  size_t size() const override { return len; }
  uint8_t *data() override { return _data; }

private:
  uint8_t *_data;
  size_t len;
};
`,
  },
  {
    file: 'cpp/includes/UniffiString.h',
    find: 'std::make_shared<CMutableBuffer>(CMutableBuffer(bytes, len));',
    replace: `std::make_shared<${OWNED}>(bytes, len);`,
  },
  {
    file: 'crates/ubrn_bindgen/src/bindings/gen_cpp/templates/RustCallStatusHelper.cpp',
    find: 'std::make_shared<uniffi_jsi::CMutableBuffer>(bytes, len);',
    replace: `std::make_shared<uniffi_jsi::${OWNED}>(bytes, len);`,
  },
];

if (!fs.existsSync(root)) process.exit(0);
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
for (const { file, find, replace } of patches) {
  const target = path.join(root, file);
  const text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
  if (text.includes(replace)) continue;
  if (!text.includes(find)) {
    console.error(`patch-ubrn: ${file} of uniffi-bindgen-react-native ${version} has changed; check whether the leak is fixed upstream.`);
    process.exit(1);
  }
  fs.writeFileSync(target, text.replace(find, replace));
  console.log(`patch-ubrn: ${file} patched`);
}
