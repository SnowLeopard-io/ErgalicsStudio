// Canonical upstream links. UI surfaces import from here so a fork/rename
// only needs one edit. (core/citation.ts keeps a literal repoUrl because
// scripts/check-citation.mjs parses that object as text in CI.)
export const GITHUB_REPO = 'https://github.com/SnowLeopard-io/ErgalicsStudio';
export const GITEE_REPO = 'https://gitee.com/cnt-code/ergalics-studio';
export const RELEASES_PAGE = `${GITHUB_REPO}/releases`;
export const RELEASES_API = 'https://api.github.com/repos/SnowLeopard-io/ErgalicsStudio/releases/latest';
