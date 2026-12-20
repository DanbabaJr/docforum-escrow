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
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\-\s]/gu, '')
    .replace(/\s/g, '-');
}

export function headingAnchors(markdown) {
  const anchors = new Set();
  const counts = new Map();
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (!match) continue;
    const base = slugifyHeading(match[1]);
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  for (const match of markdown.matchAll(/<a\s+(?:[^>]*\s)?(?:id|name)=["']([^"']+)["'][^>]*>/gi)) {
    anchors.add(match[1]);
  }
  return anchors;
}

export function markdownLinks(markdown) {
  const links = [];
  const pattern = /!?\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+[^)]*)?\s*\)/g;
  for (const match of markdown.matchAll(pattern)) {
    links.push(match[1] ?? match[2]);
  }
  return links;
}

function resolveMarkdownTarget(sourceFile, href, trackedFiles, root) {
  let decoded;
  try {
    decoded = decodeURIComponent(href);
  } catch {
    return { error: `invalid percent-encoding in ${href}` };
  }
  const hashIndex = decoded.indexOf('#');
  const pathname = (hashIndex < 0 ? decoded : decoded.slice(0, hashIndex)).split('?')[0];
  const fragment = hashIndex < 0 ? '' : decoded.slice(hashIndex + 1);
  if (!pathname && !fragment) return null;

  const base = pathname ? resolve(root, dirname(sourceFile), pathname) : resolve(root, sourceFile);
  const candidates = pathname
    ? [base, `${base}.md`, join(base, 'README.md'), join(base, 'index.md')]
    : [base];
  const target = candidates.find((candidate) => {
    const relative = normalize(candidate.slice(root.length + 1)).replaceAll('\\\\', '/');
    return trackedFiles.has(relative) && existsSync(candidate);
  });
  if (!target) return { error: `missing file target: ${pathname || sourceFile}` };
  if (!fragment) return null;
  const relativeTarget = normalize(target.slice(root.length + 1)).replaceAll('\\\\', '/');
  if (!relativeTarget.toLowerCase().endsWith('.md')) return null;
  const anchors = headingAnchors(readFileSync(target, 'utf8'));
  if (!anchors.has(fragment)) return { error: `missing anchor #${fragment} in ${relativeTarget}` };
  return null;
}

export function checkMarkdownLinks(root = ROOT, trackedFiles = null) {
  const listed = trackedFiles ?? execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\\0').filter(Boolean);
  const allFiles = new Set(listed);
  const markdownFiles = [...allFiles].filter((file) => file.endsWith('.md') && !EXCLUDED_DIRS.some((prefix) => file.startsWith(prefix)));
  const errors = [];
  for (const sourceFile of markdownFiles.sort()) {
    const absolute = join(root, sourceFile);
    if (!existsSync(absolute)) continue;
    const markdown = readFileSync(absolute, 'utf8');
    for (const href of markdownLinks(markdown)) {
      if (/^(?:[a-z][a-z\\d+.-]*:|\\/\\/)/i.test(href)) continue;
      const issue = resolveMarkdownTarget(sourceFile, href, allFiles, root);
      if (issue) errors.push(`${sourceFile}: ${href}: ${issue.error}`);
    }
  }
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkMarkdownLinks();
  if (errors.length) {
    for (const error of errors) console.error(`::error::${error}`);
    process.exitCode = 1;
  } else {
    console.log('All tracked Markdown links resolve to tracked files and valid heading anchors.');
  }
}
