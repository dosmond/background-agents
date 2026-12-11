// Extends app.json with the one setting that cannot be static: where the Firebase config for
// Android push notifications comes from. It is never committed (see README, "Push notifications").
//
// GOOGLE_SERVICES_JSON names the file. An EAS build gets it from the file environment variable of
// that name, which EAS sets to the uploaded file's path; for a local build, set it yourself
// (GOOGLE_SERVICES_JSON=./google-services.json). Without it the app builds as before but cannot
// receive push notifications on Android.
import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => {
  const expo = config as ExpoConfig;
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  return googleServicesFile ? { ...expo, android: { ...expo.android, googleServicesFile } } : expo;
};
