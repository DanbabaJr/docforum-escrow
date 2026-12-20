#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXCLUDED_DIRS = ['changelog.d/', 'docs.d/', 'contract-changes.d/', '.changeset/'];

export function slugifyHeading(heading) {
  return heading
    .replace(/<[^>]*>/g, '')
    .replace(/\`([^\`]*)\`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\-\s]/gu, '')
    .replace(/\s/g, '-');
}

export function headingAnchors(markdown) {
  const anchors = new Set();
  const counts = new Map();
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let fenced = false;
  let fenceChar = '';
  let fenceLength = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fence = line.match(/^\s{0,3}(\`{3,}|~{3,})/);
    if (fence) {
      const marker = fence[1];
      if (!fenced) {
        fenced = true;
        fenceChar = marker[0];
        fenceLength = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLength) {
        fenced = false;
      }
      continue;
    }
    if (fenced) continue;

    const atx = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    let heading = atx?.[1];
    if (!heading && index + 1 < lines.length && /^ {0,3}(?:=+|-+)\s*$/.test(lines[index + 1])) {
      heading = line.trim();
      index += 1;
    }
    if (!heading) continue;

    const base = slugifyHeading(heading);
    if (!base) continue;
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    anchors.add(count === 0 ? base : base + '-' + count);
  }

  for (const match of markdown.matchAll(/<a\s+(?:[^>]*\s)?(?:id|name)=["']([^"']+)["'][^>]*>/gi)) {
    anchors.add(match[1]);
  }
  return anchors;
}

export function markdownLinks(markdown) {
  const source = markdown
    .replace(/^\s{0,3}(\`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s{0,3}\1\s*$/gm, '')
    .replace(/\`+[^ \`]*\`+/g, '');
  const links = [];
  const definitions = new Map();
  for (const match of source.matchAll(/^\s{0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))/gm)) {
    definitions.set(match[1].trim().toLowerCase(), match[2] ?? match[3]);
  }
  const inlinePattern = /!?\[[^\]]*\]\(\s*(?:<([^>]+)>|((?:\\.|[^\s)])+))(?:\s+[^)]*)?\s*\)/g;
  for (const match of source.matchAll(inlinePattern)) {
    links.push((match[1] ?? match[2]).replace(/\\([()])/g, '$1'));
  }
  for (const match of source.matchAll(/!?\[([^\]]+)\](?:\[([^\]]*)\])?/g)) {
    const reference = (match[2] || match[1]).trim().toLowerCase();
    if (definitions.has(reference)) links.push(definitions.get(reference));
  }
  return links;
}

function resolveMarkdownTarget(sourceFile, href, trackedFiles, root) {
  let decoded;
  try {
    decoded = decodeURIComponent(href);
  } catch {
    return { error: 'invalid percent-encoding in ' + href };
  }
  const hashIndex = decoded.indexOf('#');
  const pathname = (hashIndex < 0 ? decoded : decoded.slice(0, hashIndex)).split('?')[0];
  const fragment = hashIndex < 0 ? '' : decoded.slice(hashIndex + 1);
  if (!pathname && !fragment) return null;

  const base = pathname ? resolve(root, dirname(sourceFile), pathname) : resolve(root, sourceFile);
  const candidates = pathname
    ? [base, base + '.md', join(base, 'README.md'), join(base, 'index.md')]
    : [base];
  const target = candidates.find((candidate) => {
    const relative = normalize(candidate.slice(root.length + 1)).replaceAll('\\', '/');
    return trackedFiles.has(relative) && existsSync(candidate);
  });
  if (!target) return { error: 'missing file target: ' + (pathname || sourceFile) };
  if (!fragment || /^L\d+(?:-L\d+)?$/.test(fragment)) return null;
  const relativeTarget = normalize(target.slice(root.length + 1)).replaceAll('\\', '/');
  if (!relativeTarget.toLowerCase().endsWith('.md')) return null;
  const anchors = headingAnchors(readFileSync(target, 'utf8'));
  if (!anchors.has(fragment)) return { error: 'missing anchor #' + fragment + ' in ' + relativeTarget };
  return null;
}

export function checkMarkdownLinks(root = ROOT, trackedFiles = null) {
  const listed = trackedFiles ?? execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const allFiles = new Set(listed);
  const markdownFiles = [...allFiles].filter((file) => file.endsWith('.md') && !EXCLUDED_DIRS.some((prefix) => file.startsWith(prefix)));
  const errors = [];
  for (const sourceFile of markdownFiles.sort()) {
    const absolute = join(root, sourceFile);
    if (!existsSync(absolute)) continue;
    const markdown = readFileSync(absolute, 'utf8');
    for (const href of markdownLinks(markdown)) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) continue;
      const issue = resolveMarkdownTarget(sourceFile, href, allFiles, root);
      if (issue) errors.push(sourceFile + ': ' + href + ': ' + issue.error);
    }
  }
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkMarkdownLinks();
  if (errors.length) {
    for (const error of errors) console.error('::error::' + error);
    process.exitCode = 1;
  } else {
    console.log('All tracked Markdown links resolve to tracked files and valid heading anchors.');
  }
}
