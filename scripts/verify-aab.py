"""Inspect native ELF alignment INSIDE an AAB; no extraction or execution.

This is not APK zipalign, Play acceptance, signing validation or device testing.
Python standard library only; all archive contents are treated as untrusted.
"""
import hashlib
import json
import struct
import sys
import zipfile
from pathlib import Path


def inspect_elf(data):
    if len(data) < 64 or data[:4] != b'\x7fELF' or data[4:6] != b'\x02\x01':
        raise ValueError('Expected a 64-bit little-endian ELF')
    offset = struct.unpack_from('<Q', data, 32)[0]
    size, count = struct.unpack_from('<HH', data, 54)
    if size < 56 or count > 1024 or offset + size * count > len(data):
        raise ValueError('Invalid ELF program headers')
    loads = []
    writable = []
    relro_ends = []
    for index in range(count):
        header = offset + size * index
        segment_type, flags = struct.unpack_from('<II', data, header)
        file_offset, address = struct.unpack_from('<QQ', data, header + 8)
        memory_size = struct.unpack_from('<Q', data, header + 40)[0]
        if segment_type == 0x6474e552:
            relro_ends.append(address + memory_size)
        if segment_type != 1:
            continue
        alignment = struct.unpack_from('<Q', data, header + 48)[0]
        loads.append(alignment >= 16384 and file_offset % 16384 == address % 16384)
        if flags & 2:
            writable.append((address, address + memory_size))
    # An unaligned RELRO end is safe if its rounded-up tail contains no writable
    # LOAD data (e.g. RELRO is isolated in its own LOAD segment).
    relro_safe = all(end % 16384 == 0 or not any(start < ((end + 16383) // 16384) * 16384 and stop > end
                                              for start, stop in writable) for end in relro_ends)
    return {'loadSegments16KiB': bool(loads) and all(loads), 'relro16KiB': relro_safe}


def main():
    bundle = Path(sys.argv[1]).resolve()
    checks = []
    with zipfile.ZipFile(bundle) as archive:
        libraries = [entry for entry in archive.infolist()
                     if entry.filename.endswith('.so') and
                     any('/lib/' + abi + '/' in '/' + entry.filename
                         for abi in ('arm64-v8a', 'x86_64'))]
        if not libraries or len(libraries) > 1024:
            raise ValueError('Missing or excessive 64-bit native libraries')
        for entry in libraries:
            if entry.file_size > 128 * 1024 * 1024:
                raise ValueError('Oversized native library')
            checks.append({'library': entry.filename, **inspect_elf(archive.read(entry))})
        arm64 = any('/arm64-v8a/' in check['library'] for check in checks)
        signatures = [entry.filename for entry in archive.infolist()
                      if entry.filename.startswith('META-INF/') and
                      entry.filename.upper().endswith(('.RSA', '.EC', '.DSA'))]
    with bundle.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    report = {'file': bundle.name, 'sha256': digest, 'arm64Present': arm64,
              'jarSignatureBlocks': len(signatures), 'libraries': checks,
              'scope': 'ELF only; signature blocks are not cryptographic verification; final APK alignment still required'}
    print(json.dumps(report, indent=2))
    if not arm64 or not signatures or not all(check['loadSegments16KiB'] and check['relro16KiB'] for check in checks):
        sys.exit(1)


if __name__ == '__main__':
    main()
