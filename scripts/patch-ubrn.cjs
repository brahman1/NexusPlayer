#!/usr/bin/env node
// Patches uniffi-bindgen-react-native 0.31.0-8 (run by `postinstall`, safe to run again).
//
// 1. A native memory leak. Its C++ copies each JavaScript string sent to Rust (an SQL statement, a page of parameters) into `new uint8_t[]`
// and hands it to an ArrayBuffer through `CMutableBuffer`, which never frees its bytes: a first import leaked about
// 1.4 GB on the TV emulator. The same happens to the copy of an error. Both sites now use a buffer that frees its
// bytes when Hermes collects the ArrayBuffer. `CMutableBuffer` stays non-owning where it views Rust memory freed
// separately.
//
// 2. tvOS. Its pod and the module podspec it generates (`modules/nexus-core/NexusCore.podspec`) only declare iOS,
// so `pod install` refuses them in the Apple TV build. Both now declare tvOS too, with the same minimum.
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
  {
    file: 'uniffi-bindgen-react-native.podspec',
    find: "  s.platform         = :ios, '13.0'\n",
    replace: "  s.platforms        = { :ios => '13.0', :tvos => '13.0' }\n",
    why: 'check that its pod still builds for tvOS',
  },
  {
    file: 'crates/ubrn_cli/templates/jsi/ios/module-template.podspec',
    find: '  s.platforms    = { :ios => min_ios_version_supported }\n',
    replace: '  s.platforms    = { :ios => min_ios_version_supported, :tvos => min_ios_version_supported }\n',
    why: 'check that the generated NexusCore.podspec still declares tvOS',
  },
];

if (!fs.existsSync(root)) process.exit(0);
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
for (const { file, find, replace, why = 'check whether the leak is fixed upstream' } of patches) {
  const target = path.join(root, file);
  const text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
  if (text.includes(replace)) continue;
  if (!text.includes(find)) {
    console.error(`patch-ubrn: ${file} of uniffi-bindgen-react-native ${version} has changed; ${why}.`);
    process.exit(1);
  }
  fs.writeFileSync(target, text.replace(find, replace));
  console.log(`patch-ubrn: ${file} patched`);
}
