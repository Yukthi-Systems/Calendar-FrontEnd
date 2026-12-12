import { getEnv } from './env';

// White-label name shown in the UI (login, rail, tab title) — set per deployment
// with BRAND_NAME; never hardcode a company name anywhere else.
export const BRAND_NAME = getEnv('BRAND_NAME') || 'Mail Service 25';
export const APP_TITLE = `Calendar – ${BRAND_NAME}`;
