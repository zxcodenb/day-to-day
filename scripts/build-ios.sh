#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root=$PWD
mode=${1:-simulator}
case "$mode" in
    simulator) sdk=iphonesimulator; destination='generic/platform=iOS Simulator'; platform=ios/simulator ;;
    device|unsigned) sdk=iphoneos; destination='generic/platform=iOS'; platform=ios ;;
    *) printf '%s\n' '用法：sh scripts/build-ios.sh [simulator|device|unsigned]' >&2; exit 2 ;;
esac
if [ "$(uname -s)" != Darwin ] || ! xcrun --sdk "$sdk" --show-sdk-path >/dev/null 2>&1; then
    printf '%s\n' 'iOS 构建需要 macOS 上的 Xcode 和 iOS SDK。构建出的模拟器 .app 可在 x86Sim 安装。' >&2
    exit 1
fi
version=$(plutil -extract version raw -o - mygo.json)
if ! build_number=$(plutil -extract ios.buildNumber raw -o - mygo.json 2>/dev/null) || [ -z "$build_number" ]; then
    build_number=$version
fi
identifier=$(plutil -extract identifier raw -o - mygo.json)
xcodebuild -project ios/DayToDayWidgets.xcodeproj -scheme DayToDayWidgets \
    -configuration Release -sdk "$sdk" -destination "$destination" \
    -derivedDataPath "$root/build/widget-$sdk" \
    "CONFIGURATION_BUILD_DIR=$root/build/ios-widget" \
    "MARKETING_VERSION=$version" "CURRENT_PROJECT_VERSION=$build_number" \
    "PRODUCT_BUNDLE_IDENTIFIER=$identifier.widgets" \
    CODE_SIGNING_ALLOWED=NO build
catalog="$root/build/widget-$sdk/Stickers.xcassets"
node scripts/widget-stickers.mjs "$catalog"
xcrun --sdk "$sdk" actool "$catalog" --compile "$root/build/ios-widget/DayToDayWidgets.appex" \
    --platform "$sdk" --target-device iphone --target-device ipad --minimum-deployment-target 17.0
if [ "$mode" != unsigned ]; then
    exec go tool mygo build -platform "$platform" -o build/mobile
fi

# MyGo beta.9 requires profiles for every device build. Compile a temporary
# CLI for unsigned distribution without changing the module cache or signed builds.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
module=$(go list -f '{{.Module.Dir}}' github.com/egoist/mygo/cmd/mygo)
cp -R "$module" "$tmp/src"
chmod -R u+w "$tmp/src"
patch -f -F 0 "$tmp/src/cmd/mygo/ios.go" < scripts/ios-unsigned.patch
go build -C "$tmp/src" -o "$tmp/mygo" ./cmd/mygo
DAYTODAY_UNSIGNED_IPA=1 "$tmp/mygo" build -platform "$platform" -o build/unsigned
