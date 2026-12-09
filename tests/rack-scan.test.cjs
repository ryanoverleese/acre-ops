const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./supabase/harness.cjs');
const scan = f.load('app/installer/rackScan.ts');

test('probe QR is V plus digits and nothing else', () => {
  assert.equal(scan.serialFromProbeQr('V410397'), '410397');
  assert.equal(scan.serialFromProbeQr('v410397'), '410397');
  assert.equal(scan.serialFromProbeQr('  V410397\n'), '410397');
  assert.equal(scan.serialFromProbeQr('410397'), null);
  assert.equal(scan.serialFromProbeQr('https://example.com/V410397'), null);
  assert.equal(scan.serialFromProbeQr('VV410397'), null);
  assert.equal(scan.serialFromProbeQr('V'), null);
});

test('rack sides sort numerically then by letter', () => {
  const order = ['10A', '1B', '17A', '1A', '8A', '4B'].sort(scan.compareRacks);
  assert.deepEqual(order, ['1A', '1B', '4B', '8A', '10A', '17A']);
});

test('diff matches this side, flags RMA and Retired, and keeps them out of the stock count', () => {
  const catalog = scan.catalogFromIndex([
    { serialNumber: '111', rack: '8A', rackSlot: '1', statusId: 1 },
    { serialNumber: '222', rack: '8A', rackSlot: '2', statusId: scan.STATUS_RMA },
    { serialNumber: '333', rack: '8A', rackSlot: '6', statusId: scan.STATUS_RETIRED },
    { serialNumber: '444', rack: '9B', rackSlot: '4', statusId: 1 },
    { serialNumber: '555', rack: '—', rackSlot: '—', statusId: 1 },
    { serialNumber: '666', rack: '8A', rackSlot: '3', statusId: 1 },
  ]);
  const diff = scan.diffRack('8A', ['111', '666', '444', '555', '999', '222'], catalog);

  assert.equal(diff.matched[0].place, '8A slot 1');
  assert.equal(diff.matched[0].also, undefined);
  assert.equal(diff.matched[1].place, '8A slot 2');
  assert.equal(diff.matched[1].also, 'listed 8A slot 3');
  assert.equal(diff.matched[2].flag, 'RMA');
  assert.equal(scan.countInStock(diff.matched), 2);

  assert.deepEqual(diff.missing.map(row => row.serial), ['333']);
  assert.equal(diff.missing[0].place, '8A slot 6');
  assert.equal(diff.missing[0].flag, 'Retired');
  assert.equal(scan.countInStock(diff.missing), 0);

  assert.equal(diff.extra.find(row => row.serial === '444').place, '9B slot 4');
  assert.equal(diff.extra.find(row => row.serial === '444').also, 'scanned 8A slot 3');
  assert.equal(diff.extra.find(row => row.serial === '555').place, 'Not on a rack');
  assert.equal(diff.extra.find(row => row.serial === '999').place, 'Not in Acre Ops');
  assert.equal(scan.countInStock(diff.extra), 3);
});

test('missing probes are this side only, in slot order', () => {
  const diff = scan.diffRack('8A', [], scan.catalogFromIndex([
    { serialNumber: 'b', rack: '8A', rackSlot: '12', statusId: 1 },
    { serialNumber: 'a', rack: '8A', rackSlot: '2', statusId: 1 },
    { serialNumber: 'c', rack: '8B', rackSlot: '1', statusId: 1 },
  ]));
  assert.deepEqual(diff.missing.map(row => row.place), ['8A slot 2', '8A slot 12']);
  assert.equal(diff.extra.length, 0);
});
