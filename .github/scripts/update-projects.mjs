import fs from 'node:fs';
import path from 'node:path';

const FULL_REPO = process.env.GITHUB_REPOSITORY || 'Ganesh-Seshagiri/Ganesh-Seshagiri';
const OWNER = FULL_REPO.split('/')[0];
const TOKEN = process.env.GITHUB_TOKEN || '';
const README_PATH = path.resolve(process.cwd(), 'README.md');
const START_MARKER = '<!-- PROJECTS:START -->';
const END_MARKER = '<!-- PROJECTS:END -->';
const MAX_PROJECTS = 8;

const DEP_LABELS = [
  ['express', 'Express'],
  ['pg', 'PostgreSQL'],
  ['postgres', 'PostgreSQL'],
  ['mongoose', 'MongoDB'],
  ['mongodb', 'MongoDB'],
  ['jsonwebtoken', 'JWT'],
  ['zod', 'Zod'],
  ['typescript', 'TypeScript'],
];

function buildHeaders() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `${OWNER}-profile-updater`,
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }
  return headers;
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text, maxLen = 110) {
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().slice(0, 10);
}

function stripMarkdown(line) {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSummaryFromReadme(markdown) {
  const lines = markdown.split(/\r?\n/);
  let inCodeBlock = false;
  const collected = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;
    if (!line) {
      if (collected.length > 0) break;
      continue;
    }
    if (
      line.startsWith('#') ||
      line.startsWith('---') ||
      line.startsWith('===') ||
      line.startsWith('<') ||
      line.startsWith('![') ||
      line.startsWith('[![') ||
      line.startsWith('|')
    ) {
      if (collected.length > 0) break;
      continue;
    }

    const cleaned = stripMarkdown(line);
    if (cleaned) {
      collected.push(cleaned);
    }
    if (collected.join(' ').length >= 100) break;
  }

  return collected.join(' ').trim();
}

async function fetchJson(url, headers) {
  const res = await fetch(url, { headers });
  if (res.status === 404) return null;
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status} (${url}): ${body}`);
  }
  return res.json();
}

async function fetchRepoReadmeSummary(owner, repoName, headers) {
  const data = await fetchJson(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/readme`,
    headers
  );
  if (!data || !data.content) return '';
  const decoded = Buffer.from(data.content, 'base64').toString('utf8');
  return extractSummaryFromReadme(decoded);
}

async function fetchRepoStack(owner, repo, headers) {
  const tags = new Set();
  const pkgData = await fetchJson(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo.name)}/contents/package.json`,
    headers
  );

  if (pkgData?.content) {
    try {
      const pkg = JSON.parse(Buffer.from(pkgData.content, 'base64').toString('utf8'));
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (Object.keys(allDeps).length > 0) {
        tags.add('Node.js');
      }
      for (const [dep, label] of DEP_LABELS) {
        if (allDeps[dep]) {
          tags.add(label);
        }
      }
    } catch {
      // Ignore malformed package.json
    }
  }

  if (repo.language && tags.size < 3) {
    tags.add(repo.language);
  }
  if (tags.size === 0) {
    tags.add('Code');
  }

  return Array.from(tags).slice(0, 3);
}

async function fetchPublicRepos(owner, headers) {
  const url = `https://api.github.com/users/${encodeURIComponent(owner)}/repos?type=owner&sort=pushed&per_page=100`;
  const repos = await fetchJson(url, headers);
  if (!Array.isArray(repos)) return [];

  return repos
    .filter((r) => !r.private && !r.archived && !r.fork)
    .filter((r) => r.name.toLowerCase() !== owner.toLowerCase() && r.name !== '.github')
    .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))
    .slice(0, MAX_PROJECTS);
}

async function enrichRepos(owner, repos, headers) {
  return Promise.all(
    repos.map(async (repo) => {
      let summary = (repo.description || '').trim();
      if (!summary) {
        summary = await fetchRepoReadmeSummary(owner, repo.name, headers);
      }
      if (!summary) {
        summary = 'Public repository on GitHub.';
      }
      const stack = await fetchRepoStack(owner, repo, headers);
      return {
        name: repo.name,
        url: repo.html_url,
        summary: truncate(escapeCell(summary), 110),
        stack,
        updated: formatDate(repo.pushed_at),
      };
    })
  );
}

function renderProjectsBlock(projects) {
  if (projects.length === 0) {
    return [
      START_MARKER,
      '',
      `> Public repositories pushed to \`@${OWNER}\` appear here automatically.`,
      '',
      END_MARKER,
    ].join('\n');
  }

  const rows = projects.map((p) => {
    const stackBadges = p.stack.map((s) => `\`${escapeCell(s)}\``).join(' ');
    return `| **[${escapeCell(p.name)}](${p.url})** | ${p.summary} | ${stackBadges} | \`${p.updated}\` |`;
  });

  return [
    START_MARKER,
    '| Repository | Summary | Stack | Updated |',
    '| :--- | :--- | :--- | :--- |',
    ...rows,
    END_MARKER,
  ].join('\n');
}

async function main() {
  const headers = buildHeaders();
  const readme = fs.readFileSync(README_PATH, 'utf8');
  const startIdx = readme.indexOf(START_MARKER);
  const endIdx = readme.indexOf(END_MARKER);

  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing ${START_MARKER} / ${END_MARKER} markers in README.md`);
  }

  const repos = await fetchPublicRepos(OWNER, headers);
  const projects = await enrichRepos(OWNER, repos, headers);
  const nextBlock = renderProjectsBlock(projects);
  const before = readme.slice(0, startIdx);
  const after = readme.slice(endIdx + END_MARKER.length);
  const updatedReadme = `${before}${nextBlock}${after}`;

  if (updatedReadme === readme) {
    console.log(`Projects section already up to date (${projects.length} repo(s)).`);
    return;
  }

  fs.writeFileSync(README_PATH, updatedReadme, 'utf8');
  console.log(`Updated README.md with ${projects.length} project(s).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
