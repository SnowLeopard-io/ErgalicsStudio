// Canonical upstream links. UI surfaces import from here so a fork/rename
// only needs one edit. (core/citation.ts keeps a literal repoUrl because
// scripts/check-citation.mjs parses that object as text in CI.)
export const GITHUB_REPO = 'https://github.com/SnowLeopard-io/ErgalicsStudio';
export const GITEE_REPO = 'https://gitee.com/cnt-code/ergalics-studio';
export const RELEASES_PAGE = `${GITHUB_REPO}/releases`;
export const RELEASES_API = 'https://api.github.com/repos/SnowLeopard-io/ErgalicsStudio/releases/latest';

/**
 * Most recently *published* release tag. Deliberately lags the app version:
 * these direct links are the offline fallback and must point at assets that
 * actually exist. Update only after a tagged release has uploaded its assets.
 */
export const LAST_PUBLISHED_TAG = 'v2.4.0';
export const RELEASE_DOWNLOAD = `${RELEASES_PAGE}/download/${LAST_PUBLISHED_TAG}`;
