// The kinds of work a task can be (catalog). A task's `units` says how many pieces it counts for in capacity.
export const WORK_TYPES = ['REEL', 'STATIC', 'CAROUSEL', 'SHOPIFY_STORE', 'LANDING_PAGE', 'PAGE_EDIT', 'CONTENT_PLAN', 'FREE_AUDIT'] as const;
export type WorkType = (typeof WORK_TYPES)[number];
