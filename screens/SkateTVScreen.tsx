// TypeScript/Jest fallback. Metro selects SkateTVScreen.web.tsx or
// SkateTVScreen.native.tsx first; keep this pointing at the same screen so
// tests and typechecking exercise what users actually get.
export { default } from './SkateTVVerifiedScreen';
