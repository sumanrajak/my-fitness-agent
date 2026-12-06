# Aura Fitness Mobile (Expo Go)

React Native MVP for the existing FastAPI backend.

## Run with Expo Go

1. The local `.env.local` is set to `https://my-fitness-agent.fastapicloud.dev`. If setting up a fresh checkout, copy `.env.example` to `.env.local`. For local backend testing, use your Mac's LAN IP (for example `http://192.168.1.20:8000`), not `localhost`.
2. From this directory, run `npm start`.
3. Scan the QR code using the Expo Go app on your iPhone.

The API base URL is embedded in the JavaScript bundle, so only use a public URL for the server; do not put credentials or API keys here. Firebase ID tokens are stored with Expo SecureStore. For this MVP, Firebase ID tokens are long-lived and do not yet auto-refresh; a friend may need to sign in again after token expiry.

Native Expo Go requests are not subject to browser CORS. If also testing with Expo web, set `MOBILE_CORS_ORIGINS` on the FastAPI deployment to the exact browser origin(s), comma-separated; do not use `*` with authenticated endpoints.

## MVP screens and APIs

- Firebase email/password sign-in and registration
- First-run profile onboarding and calorie-plan creation
- Today dashboard and daily check-in
- AI-estimated meal logging
- Authenticated API requests using Firebase ID tokens

The existing FastAPI deployment must be redeployed after adding the `/api/mobile` endpoints. The Expo Web preview also requires the deployed API to allow the localhost origin through CORS. Fitness chat and password reset are not included in this first MVP pass.
