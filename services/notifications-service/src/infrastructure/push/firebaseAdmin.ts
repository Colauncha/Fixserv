import { cert, initializeApp, type App } from "firebase-admin/app";

let firebaseApp: App | null = null;

export function getFirebaseApp(): App {
  if (firebaseApp) return firebaseApp;

  const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (!serviceAccount) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_BASE64 env var is not set");
  }

  const parsed = JSON.parse(
    Buffer.from(serviceAccount, "base64").toString("utf8"),
  );

  firebaseApp = initializeApp({
    credential: cert(parsed),
  });

  console.log("✅ Firebase Admin SDK initialised");
  return firebaseApp;
}
