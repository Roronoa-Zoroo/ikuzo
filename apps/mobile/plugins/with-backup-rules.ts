// What Android's own backup (Google One, or moving to a new phone) takes along: everything, except
// - sign-ins (expo-secure-store): they are encrypted with a key that never leaves the phone, so a
//   restored copy cannot be read.
// - pages saved for offline use, in the cloud backup: above 25 MB Android stops backing up the app
//   altogether, list included. They download again when needed.
//
// expo-secure-store has a config plugin for the first point, but its rules only include
// preferences. That would leave out the databases, and with them the list.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { AndroidConfig, withAndroidManifest, withDangerousMod } from "expo/config-plugins";
import type { ConfigPlugin } from "expo/config-plugins";

/** For Android 12 and later. */
const RULES = "ikuzo_data_extraction_rules";
/** For Android 11 and earlier. */
const OLD_RULES = "ikuzo_backup_rules";

const SIGN_INS = '<exclude domain="sharedpref" path="SecureStore" />';
/** The database of lib/pages.ts, with the files SQLite keeps beside it. Wildcards are not supported. */
const PAGES = ["", "-wal", "-shm", "-journal"].map(
  (suffix) => `<exclude domain="file" path="SQLite/ikuzo-pages.db${suffix}" />`
);

const HEADER = '<?xml version="1.0" encoding="utf-8"?>';

const FILES = {
  [OLD_RULES]: `${HEADER}
<full-backup-content>
  ${[SIGN_INS, ...PAGES].join("\n  ")}
</full-backup-content>
`,
  [RULES]: `${HEADER}
<data-extraction-rules>
  <cloud-backup>
    ${[SIGN_INS, ...PAGES].join("\n    ")}
  </cloud-backup>
  <device-transfer>
    ${SIGN_INS}
  </device-transfer>
</data-extraction-rules>
`,
};

const withRuleFiles: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "android",
    (modConfig) => {
      const dir = path.join(modConfig.modRequest.platformProjectRoot, "app/src/main/res/xml");
      mkdirSync(dir, { recursive: true });
      for (const [name, xml] of Object.entries(FILES)) {
        writeFileSync(path.join(dir, `${name}.xml`), xml);
      }
      return modConfig;
    },
  ]);

export const withBackupRules: ConfigPlugin = (config) =>
  withAndroidManifest(withRuleFiles(config), (modConfig) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    application.$["android:fullBackupContent"] = `@xml/${OLD_RULES}`;
    // Newer than the attributes Expo's types know.
    Object.assign(application.$, { "android:dataExtractionRules": `@xml/${RULES}` });
    return modConfig;
  });
