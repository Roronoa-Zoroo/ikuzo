// Build one APK per CPU architecture instead of one APK that carries the native
// libraries of every architecture it was compiled for. A phone needs arm64-v8a
// only, and each architecture adds about 25 MB, so the combined APK is nearly
// twice the size a phone downloads now.
//
// The splits follow the architectures React Native compiles for: building with
// -PreactNativeArchitectures=arm64-v8a,x86_64 gives app-arm64-v8a-release.apk
// for phones and app-x86_64-release.apk for the emulator. `expo run:android`
// installs the one that matches the device.
import { withAppBuildGradle } from "expo/config-plugins";
import type { ConfigPlugin } from "expo/config-plugins";

const MARKER = "// One APK per architecture: plugins/with-abi-splits.ts";

const SPLITS = `    ${MARKER}
    splits {
        abi {
            enable true
            reset()
            include(*(findProperty("reactNativeArchitectures") ?: "arm64-v8a").split(",").collect { it.trim() })
            universalApk false
        }
    }
`;

export const withAbiSplits: ConfigPlugin = (config) =>
  withAppBuildGradle(config, (modConfig) => {
    const gradle = modConfig.modResults;
    if (gradle.contents.includes(MARKER)) {
      return modConfig;
    }
    if (gradle.language !== "groovy" || !/^android \{$/mu.test(gradle.contents)) {
      throw new Error("with-abi-splits: expected a Groovy app/build.gradle with an `android {` block");
    }
    gradle.contents = gradle.contents.replace(/^android \{\n/mu, (block) => block + SPLITS);
    return modConfig;
  });
