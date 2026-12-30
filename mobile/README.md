# Aura Fitness Mobile (Expo Go)

React Native MVP for the existing FastAPI backend.

## Run with Expo Go

1. The local `.env.local` is set to `https://my-fitness-agent.fastapicloud.dev`. If setting up a fresh checkout, copy `.env.example` to `.env.local`. For local backend testing, use your Mac's LAN IP (for example `http://192.168.1.20:8000`), not `localhost`.
2. From this directory, run `npm start`.
3. Scan the QR code using the Expo Go app on your iPhone.

The API base URL is embedded in the JavaScript bundle, so only use a public URL for the server; do not put credentials or API keys here. Firebase ID tokens are stored with Expo SecureStore. For this MVP, Firebase ID tokens are long-lived and do not yet auto-refresh; a friend may need to sign in again after token expiry.

Native Expo Go requests are not subject to browser CORS. If also testing with Expo web, set `MOBILE_CORS_ORIGINS` on the FastAPI deployment to the exact browser origin(s), comma-separated; do not use `*` with authenticated endpoints.

## Deploy as a website (Vercel)

This Expo app can also run as a mobile-friendly website/PWA-style experience, so friends can open its URL in Safari and add it to their Home Screen without Expo Go or your Mac running.

1. In Vercel, import this repository and set the project **Root Directory** to `mobile`.
2. Set `EXPO_PUBLIC_API_URL` in Vercel's project environment variables to `https://my-fitness-agent.fastapicloud.dev` for Preview and Production.
3. Deploy. The included `vercel.json` runs `npm run build:web` and publishes Expo's static `dist` output.
4. Add the final Vercel domain (for example `https://aura-fitness.vercel.app`) to the backend's `MOBILE_CORS_ORIGINS` setting, alongside any existing origins, then redeploy FastAPI. Browser sign-in and authenticated API requests will be blocked until CORS allows the deployed site's exact origin.
5. On iPhone, open the Vercel URL in Safari and choose **Share → Add to Home Screen**.

Use the Vercel project URL as `MOBILE_CORS_ORIGINS`; do not include a trailing slash and do not use `*`. Do not add Firebase credentials or service-account files to Vercel's mobile project. Only `EXPO_PUBLIC_API_URL` is needed by the client.

## MVP screens and APIs

- Firebase email/password sign-in and registration
- First-run profile onboarding and calorie-plan creation
- Today dashboard and daily check-in
- AI-estimated meal logging
- Authenticated API requests using Firebase ID tokens

The existing FastAPI deployment must be redeployed after adding the `/api/mobile` endpoints. The Expo Web preview also requires the deployed API to allow the localhost origin through CORS. Fitness chat and password reset are not included in this first MVP pass.
