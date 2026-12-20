import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkMarkdownLinks, headingAnchors, markdownLinks, slugifyHeading } from './check-markdown-links.mjs';

test('GitHub heading slugs preserve Unicode and disambiguate duplicates', () => {
  const anchors = headingAnchors('# Hello, World!\n## Hello, World!\n## Über Café\n## `SDK` API');
  assert.deepEqual([...anchors], ['hello-world', 'hello-world-1', 'über-café', 'sdk-api']);
  assert.equal(slugifyHeading('A [linked heading](https://example.com)'), 'a-linked-heading');
});

test('extracts inline and image links, including angle-bracket destinations', () => {
  assert.deepEqual(markdownLinks('[read](guide.md) ![diagram](<images/diagram.svg>) [anchor](#setup)'), ['guide.md', 'images/diagram.svg', '#setup']);
});

test('reports missing files and anchors while ignoring external URLs', () => {
  const root = mkdtempSync(join(tmpdir(), 'markdown-links-'));
  try {
    mkdirSync(join(root, 'docs'));
    writeFileSync(join(root, 'README.md'), '[good](docs/guide.md#install) [bad](missing.md) [bad anchor](docs/guide.md#nope) [external](https://example.com)');
    writeFileSync(join(root, 'docs/guide.md'), '# Install\n');
    const errors = checkMarkdownLinks(root, ['README.md', 'docs/guide.md']);
    assert.equal(errors.length, 2);
    assert.match(errors[0], /missing file target/);
    assert.match(errors[1], /missing anchor #nope/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('ignores generated fragment directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'markdown-links-'));
  try {
    mkdirSync(join(root, 'changelog.d'));
    writeFileSync(join(root, 'changelog.d/581-action.md'), '[missing](not-here.md)');
    assert.deepEqual(checkMarkdownLinks(root, ['changelog.d/581-action.md']), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
