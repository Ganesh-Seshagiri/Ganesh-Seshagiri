import fs from 'node:fs';
import path from 'node:path';

const FULL_REPO = process.env.GITHUB_REPOSITORY || 'Ganesh-Seshagiri/Ganesh-Seshagiri';
const OWNER = FULL_REPO.split('/')[0];
const TOKEN = process.env.GITHUB_TOKEN || '';
const README_PATH = path.resolve(process.cwd(), 'README.md');
const START_MARKER = '<!-- PROJECTS:START -->';
const END_MARKER = '<!-- PROJECTS:END -->';
const MAX_PROJECTS = 12;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().slice(0, 10);
}

async function fetchPublicRepos(owner) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `${owner}-profile-updater`,
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }

  const url = `https://api.github.com/users/${encodeURIComponent(owner)}/repos?type=owner&sort=pushed&per_page=100`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status}: ${body}`);
  }

  const repos = await res.json();
  return repos
    .filter((r) => !r.private && !r.archived && !r.fork)
    .filter((r) => r.name.toLowerCase() !== owner.toLowerCase() && r.name !== '.github')
    .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))
    .slice(0, MAX_PROJECTS);
}

function renderProjectsBlock(repos) {
  if (repos.length === 0) {
    return [
      START_MARKER,
      '',
      '> **Auto-synced Projects:** New public repositories pushed to `@' + OWNER + '` will automatically appear here.',
      '',
      END_MARKER,
    ].join('\n');
  }

  const cards = repos.map((repo) => {
    const name = escapeHtml(repo.name);
    const url = escapeHtml(repo.html_url);
    const desc = escapeHtml(repo.description || 'Backend engineering project.');
    const lang = repo.language ? `<code>${escapeHtml(repo.language)}</code>` : '<code>Code</code>';
    const stars = Number(repo.stargazers_count || 0);
    const updated = formatDate(repo.pushed_at);

    return [
      `<td width="50%" valign="top">`,
      `  <a href="${url}"><strong>${name}</strong></a><br/>`,
      `  <sub>${desc}</sub><br/><br/>`,
      `  ${lang} · ★ ${stars} · <sub>Updated ${updated}</sub>`,
      `</td>`,
    ].join('\n');
  });

  const rows = [];
  for (let i = 0; i < cards.length; i += 2) {
    const left = cards[i];
    const right = cards[i + 1] || '<td width="50%"></td>';
    rows.push(`<tr>\n${left}\n${right}\n</tr>`);
  }

  return [
    START_MARKER,
    '<table width="100%">',
    ...rows,
    '</table>',
    END_MARKER,
  ].join('\n');
}

async function main() {
  const readme = fs.readFileSync(README_PATH, 'utf8');
  const startIdx = readme.indexOf(START_MARKER);
  const endIdx = readme.indexOf(END_MARKER);

  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing ${START_MARKER} / ${END_MARKER} markers in README.md`);
  }

  const repos = await fetchPublicRepos(OWNER);
  const nextBlock = renderProjectsBlock(repos);
  const before = readme.slice(0, startIdx);
  const after = readme.slice(endIdx + END_MARKER.length);
  const updatedReadme = `${before}${nextBlock}${after}`;

  if (updatedReadme === readme) {
    console.log(`Projects section already up to date (${repos.length} repo(s)).`);
    return;
  }

  fs.writeFileSync(README_PATH, updatedReadme, 'utf8');
  console.log(`Updated README.md with ${repos.length} project(s).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
