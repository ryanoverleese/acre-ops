const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('grower home screen launches the grower app and staff keeps its own', () => {
  const staff = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest.json'), 'utf8'));
  const grower = JSON.parse(fs.readFileSync(path.join(root, 'public/grower-manifest.json'), 'utf8'));
  const layout = fs.readFileSync(path.join(root, 'app/grower/layout.tsx'), 'utf8');
  const rootLayout = fs.readFileSync(path.join(root, 'app/layout.tsx'), 'utf8');
  const middleware = fs.readFileSync(path.join(root, 'middleware.ts'), 'utf8');

  assert.equal(staff.start_url, '/');
  assert.equal(staff.short_name, 'Acre Ops');
  assert.equal(grower.id, '/grower');
  assert.equal(grower.start_url, '/grower');
  assert.equal(grower.scope, '/grower');
  assert.equal(grower.name, 'Acre Insights');
  assert.equal(grower.short_name, 'Acre Insights');
  assert.ok(grower.icons.some((icon) => icon.src === '/apple-touch-icon.png'));

  assert.match(layout, /manifest:\s*'\/grower-manifest\.json'/);
  assert.match(layout, /title:\s*'Acre Insights'/);
  assert.match(rootLayout, /manifest:\s*'\/manifest\.json'/);
  assert.ok(middleware.includes('grower-manifest'));
  assert.ok(middleware.includes('manifest\\\\.json'));
});
