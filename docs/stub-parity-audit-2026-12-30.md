# Stub / placeholder / Android-web parity audit — 2026-12-30

Scope: TODO/FIXME/XXX/HACK, placeholders, stubs, no-ops, fake success, dead
routes, unreachable screens, `.web`/`.native` splits, `Platform.OS`, and
web-only/native-only imports. Audited at `931b655` (main).

## Fixed in this PR

- **Web `Alert.alert` was a silent no-op.** react-native-web ships
  `class Alert { static alert() {} }`, and the app has ~279 `Alert.alert`
  call sites. On web/PWA every error/success message was swallowed and every
  confirmation button (sign out, delete account, leave crew, remove member,
  moderation reject, session resume, ...) never fired, so those actions were
  dead on web while working on Android. `lib/webAlert.ts` installs a real
  web implementation (alert / confirm / numbered prompt for 3+ choices) from
  `app/_layout.tsx`; native is untouched. Covered by
  `__tests__/lib/webAlert.test.ts`.
- **Shadowed, divergent screen fallbacks.** `screens/SkateTVScreen.tsx`
  pointed at `SkateTVSceneScreen` → `SkateTVLiveScreen` while
  `.native`/`.web` render `SkateTVVerifiedScreen`, so tests/typecheck
  exercised a screen no user sees. `screens/SpotOfTheDayScreen.tsx` held a
  full 522-line older implementation shadowed on both platforms by
  `.native`/`.web` → `SpotOfTheDayScreen.current`. Both base files now
  re-export the screen users actually get (same pattern as DailyQuests).
- **Unhandled share/clipboard failures.** Spot-of-the-day share, referral
  code copy, and XP reward code copy had no rejection path; on browsers
  without `navigator.share`/clipboard permission they failed silently. They
  now show a real error with a manual fallback.
- **Dead, platform-asymmetric export.** `exchangeGoogleAuthCallback` in
  `lib/googleAuth.native.ts` had no caller (native callback is owned by
  `components/auth/NativeAuthCallback.tsx` + `lib/nativeOAuthCompletion.ts`)
  and no web/base counterpart. Removed on main by #498 during this audit.

## Verified clean (no action)

- No `TODO`/`FIXME`/`XXX`/`HACK`, "coming soon", "not implemented", mock or
  fake data in app code.
- All 69 Expo Router routes resolve; every `navigation.navigate('Name')`
  target is in `SCREEN_MAP` (`lib/useNavigation.ts`) and every router href
  is a real route. No dead routes found.
- No pressable without a handler (except the intentional modal backdrop and
  a long-press crew row), no empty `onPress`, no success alert after an
  unchecked Supabase write found by static scan.
- `.web`/`.native` pairs (BetaNotice, PwaInstallGuide, SpotMiniMap,
  authStorage, mapboxSetup, AddSpot, Map, DailyQuests, SkateTV,
  SpotOfTheDay) export matching surfaces; base+`.web` pairs (mediaUpload,
  verifiedLocation, CheckIn, GoProImport, SkateForecast) match too.
  GoPro import on web is an honest blocked screen that routes to real
  upload, not a fake importer.
- Native-only imports (`@rnmapbox/maps`) are confined to `.native` files
  and components only imported by them; web globals (`window`/`document`)
  in shared files are guarded. `Share`/`Vibration` have real web
  implementations in react-native-web; `BackHandler`/`ToastAndroid` are
  unused.

## Blocked / needs a product decision (documented, not faked)

- **Push notifications are not wired.** `lib/notifications.ts`
  (`registerForPushNotifications`, token save to `profiles.push_token`) has
  no caller, and there is no server-side sender. In-app notifications work
  via `lib/notificationsService.ts`; no UI promises push. Wiring only the
  registration half would look done while delivering nothing, so it stays
  unwired until there is a sender (Expo push service + credentials) and a
  decision on when to prompt for permission.
- **Dead modules (unreferenced, not deleted here to keep this PR small):**
  `components/{ActivityFeed,ConfettiWrapper,ConversationItem,CustomTabBar,
DebugScreen,HotStreakBadge,MessageBubble,NotificationBell,Onboarding,
PortalDimensionLogo,QRGeocacheScanner,RedeemModal,ReportButton,
SceneMarker,SeasonalProgressBar,SpotClaimCard,SpotConditionsWidget,
SpotMarker,WeatherWidget}`, `components/ui/{Dialog,Input,index}`,
  `hooks/index`, `lib/{aiAnalyzer,apiClient,mediaService,otaUpdates,
qrCodeService,security,spotifyService,trickSpotMatcher,validation}`,
  `screens/{CallOutsScreen,HideQRCodeScreen,OnboardingScreen,
QRCodeScannerScreen,SplashScreen,SpotConquerScreen,TrickTrackerScreen}`
  (superseded by `*Verified`/route equivalents; `SkateTVLiveScreen` and
  `SkateTVSceneScreen` join this list after this PR), `stores/{index,
useMessagingStore}`, `types/index`. Several are covered by tests
  (e.g. `otaUpdates`, whose header documents that Expo checks on load via
  `updates.checkAutomatically: 'ON_LOAD'`). Delete in a dedicated cleanup
  PR after confirming none is a planned feature.
- `lib/useNavigation.ts` `setOptions`/`addListener`/`emit` are intentional
  legacy-compat no-ops (Expo Router owns screen options); documented in
  the file.
