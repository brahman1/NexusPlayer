"""Small adversarial fixtures for the ELF checker; no native code is executed."""
import struct
import unittest
import importlib.util
from pathlib import Path
spec = importlib.util.spec_from_file_location('verify_aab', Path(__file__).with_name('verify-aab.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
inspect_elf = module.inspect_elf


def elf(alignment=16384, load_size=32768, relro_size=16384):
    data = bytearray(176)
    data[:6] = b'\x7fELF\x02\x01'
    struct.pack_into('<Q', data, 32, 64)
    struct.pack_into('<HH', data, 54, 56, 2)
    struct.pack_into('<IIQQQQQQ', data, 64, 1, 6, 0, 0, 0, 0, load_size, alignment)
    struct.pack_into('<IIQQQQQQ', data, 120, 0x6474e552, 4, 0, 0, 0, 0, relro_size, 1)
    return data


class ElfChecks(unittest.TestCase):
    def test_aligned_load_and_relro(self):
        self.assertEqual(inspect_elf(elf()), {'loadSegments16KiB': True, 'relro16KiB': True})

    def test_four_kilobyte_load_is_rejected(self):
        self.assertFalse(inspect_elf(elf(alignment=4096))['loadSegments16KiB'])

    def test_relro_tail_covering_writable_data_is_rejected(self):
        self.assertFalse(inspect_elf(elf(relro_size=4096))['relro16KiB'])

    def test_relro_isolated_in_own_load_is_safe(self):
        self.assertTrue(inspect_elf(elf(load_size=4096, relro_size=4096))['relro16KiB'])

    def test_invalid_headers_are_rejected_without_unbounded_reads(self):
        for data in [b'', b'not an ELF', elf()[:60]]:
            with self.assertRaises(ValueError):
                inspect_elf(data)
        data = elf()
        struct.pack_into('<Q', data, 32, 2**64 - 1)
        with self.assertRaises(ValueError):
            inspect_elf(data)


if __name__ == '__main__':
    unittest.main()
