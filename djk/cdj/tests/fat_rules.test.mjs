// File system decision (spec 4.7): a pure function over (type, cluster count, read-only flag), one case per row of the table
import test from 'node:test';
import assert from 'node:assert/strict';
import { dateisystem } from '../fat_rules.ts';
import { textVon } from '../reasons.ts';

const GIB = 1024 ** 3;
const e = (typ, bloecke, nurLesen = false) => ({ typ, bloecke, nurLesen });

test('vfat with fewer than 4085 clusters is FAT12 and refused', () => {
  assert.deepEqual(dateisystem(e('vfat', 4084)), { grund: 'stick_dateisystem' });
  assert.deepEqual(dateisystem(e('vfat', 1)), { grund: 'stick_dateisystem' });
});

test('vfat from 4085 to 65524 clusters is FAT16 with a 2 GiB file limit', () => {
  assert.deepEqual(dateisystem(e('vfat', 4085)), { art: 'fat16', grenze_bytes: 2 * GIB - 1, schreibbar: true });
  assert.deepEqual(dateisystem(e('vfat', 65524)), { art: 'fat16', grenze_bytes: 2 * GIB - 1, schreibbar: true });
});

test('vfat from 65525 clusters is FAT32 with the limit 4 GiB - 1', () => {
  assert.deepEqual(dateisystem(e('vfat', 65525)), { art: 'fat32', grenze_bytes: 4 * GIB - 1, schreibbar: true });
  assert.deepEqual(dateisystem(e('vfat', 7_000_000)), { art: 'fat32', grenze_bytes: 4 * GIB - 1, schreibbar: true });
});

test('hfsplus read-write is supported, read-only is stick_nur_lesen', () => {
  const r = dateisystem(e('hfsplus', 0));
  assert.equal(r.art, 'hfsplus');
  assert.equal(r.schreibbar, true);
  assert.ok(r.grenze_bytes > 4 * GIB);
  assert.deepEqual(dateisystem(e('hfsplus', 0, true)), { grund: 'stick_nur_lesen' });
});

test('a read-only FAT stick is stick_nur_lesen as well', () => {
  assert.deepEqual(dateisystem(e('vfat', 65525, true)), { grund: 'stick_nur_lesen' });
  assert.deepEqual(dateisystem(e('vfat', 5000, true)), { grund: 'stick_nur_lesen' });
});

test('exfat, ntfs3, ntfs, fuseblk and unknown types are stick_dateisystem, read-only or not', () => {
  for (const typ of ['exfat', 'ntfs3', 'ntfs', 'fuseblk', 'ext4', 'btrfs', 'msdos', 'hfs', 'iso9660', '', 'weird']) {
    assert.deepEqual(dateisystem(e(typ, 100000)), { grund: 'stick_dateisystem' }, typ);
    assert.deepEqual(dateisystem(e(typ, 100000, true)), { grund: 'stick_dateisystem' }, `${typ} read-only`);
  }
});

test('unreadable mount data is refused, never guessed', () => {
  for (const bloecke of [0, -1, NaN, Infinity, undefined, null, '65525']) {
    assert.deepEqual(dateisystem(e('vfat', bloecke)), { grund: 'stick_dateisystem' }, String(bloecke));
  }
  assert.deepEqual(dateisystem(null), { grund: 'stick_dateisystem' });
  assert.deepEqual(dateisystem({}), { grund: 'stick_dateisystem' });
});

test('the type is compared case-insensitively and trimmed', () => {
  assert.equal(dateisystem(e('VFAT', 65525)).art, 'fat32');
  assert.equal(dateisystem(e(' hfsplus ', 0)).art, 'hfsplus');
});

test('the refusal codes have English texts', () => {
  assert.match(textVon('stick_dateisystem'), /file system/);
  assert.match(textVon('stick_nur_lesen'), /read-only/);
});
