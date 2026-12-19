// =====================================================================================
// fetch.mjs: reads your public GitHub data and saves it to profile/data/github.json.
// render.mjs then draws the stats, languages and streak cards from that file.
//
// Run it with:  GITHUB_TOKEN=xxx node profile/fetch.mjs
// In the workflow, GitHub gives it a token automatically. With no token it just says so and stops
// (no error), and render.mjs falls back to clearly labelled sample data.
// =====================================================================================
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN set, so nothing was fetched. The cards will use sample data.');
  process.exit(0);
}

// Your username comes from config.json
const config = JSON.parse(await readFile(new URL('./config.json', import.meta.url), 'utf8'));

// Sends one GraphQL query to GitHub and returns its data, or stops with GitHub's error message.
async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GitHub GraphQL error: ${JSON.stringify(json.errors ?? json)}`);
  return json.data;
}

// The repository part of the query: your own public repos (no forks), 100 per page,
// with their stars and language sizes in bytes.
const REPOS = `repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
  totalCount
  pageInfo { hasNextPage endCursor }
  nodes { stargazerCount languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name } } } }
}`;

// First request: followers, all-time PRs and issues, the past year's contributions, and page 1 of repos.
const first = await gql(`query($login: String!, $after: String) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount contributionLevel } } }
    }
    ${REPOS}
  }
}`, { login: config.username, after: null });

const user = first.user;
if (!user) throw new Error(`No GitHub user called ${config.username}`);

// More than 100 repos? Keep asking for the next page until there are none left.
const repoNodes = [...user.repositories.nodes];
let page = user.repositories.pageInfo;
while (page.hasNextPage) {
  const next = await gql(`query($login: String!, $after: String) { user(login: $login) { ${REPOS} } }`,
    { login: config.username, after: page.endCursor });
  repoNodes.push(...next.user.repositories.nodes);
  page = next.user.repositories.pageInfo;
}

// Add up bytes of code per language across all repos (used for the languages card).
const sizes = {};
for (const repo of repoNodes) for (const e of repo.languages.edges) sizes[e.node.name] = (sizes[e.node.name] ?? 0) + e.size;

// GitHub's shade of each calendar day, as 0 (none) to 4 (most).
const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const cal = user.contributionsCollection.contributionCalendar;

// Everything render.mjs needs, in one object. commits = past year; prs, issues, stars and repos = all time.
const data = {
  fetchedAt: new Date().toISOString(),
  login: config.username,
  followers: user.followers.totalCount,
  commits: user.contributionsCollection.totalCommitContributions,
  prs: user.pullRequests.totalCount,
  issues: user.issues.totalCount,
  stars: repoNodes.reduce((n, r) => n + r.stargazerCount, 0),
  repos: user.repositories.totalCount,
  calendar: {
    total: cal.totalContributions,
    days: cal.weeks.flatMap(w => w.contributionDays).map(d => ({ date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0 })),
  },
  languages: Object.entries(sizes).map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size),
};

await mkdir(new URL('./data/', import.meta.url), { recursive: true });
await writeFile(new URL('./data/github.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
console.log(`Saved data for ${config.username}: ${data.calendar.total} contributions, ${data.repos} repos, ${data.languages.length} languages.`);
