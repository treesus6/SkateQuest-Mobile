// TypeScript/Jest fallback. Metro selects SpotOfTheDayScreen.web.tsx or
// SpotOfTheDayScreen.native.tsx first, and both re-export
// SpotOfTheDayScreen.current. This file previously held a full older
// implementation that no platform ever rendered; keep it aligned instead.
export { default } from './SpotOfTheDayScreen.current';
