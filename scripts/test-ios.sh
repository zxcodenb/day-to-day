#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

# The test runner launches the actual MyGo build, including the embedded widget.
app="$PWD/build/mobile/ios-simulator/Day to Day.app"
id=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
version=$(plutil -extract CFBundleVersion raw "$app/Info.plist")
widget_version=$(plutil -extract CFBundleVersion raw "$app/PlugIns/DayToDayWidgets.appex/Info.plist")
if [[ $version != "$widget_version" ]]; then
    echo "Widget build $widget_version does not match app build $version" >&2
    exit 1
fi
echo "App and widget build: $version"
mkdir -p build/ios-test
work=$(mktemp -d "$PWD/build/ios-test/run.XXXXXXXX")
sdk=$(xcrun --sdk iphonesimulator --show-sdk-version)
phone=$(xcrun simctl create DayToDayTests com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro "com.apple.CoreSimulator.SimRuntime.iOS-${sdk//./-}")
trap 'xcrun simctl delete "$phone"' EXIT
xcrun simctl bootstatus "$phone" -b

# MyGo builds the app outside Xcode. Set it as XCTest's target so StoreKitTest
# configures the app being exercised, not just the separate UI test runner.
destination="platform=iOS Simulator,id=$phone"
xcodebuild -project ios/DayToDayWidgets.xcodeproj -scheme DayToDayUITests \
    -destination "$destination" -derivedDataPath "$work/DerivedData" build-for-testing
plans=("$work"/DerivedData/Build/Products/*.xctestrun)
plan=${plans[0]}
target=DayToDayUITests
if plutil -type TestConfigurations "$plan" >/dev/null 2>&1; then
    target=TestConfigurations.0.TestTargets.0
fi
# Xcode sets this flag on UI suites without a TEST_TARGET_NAME. Leaving it
# enabled makes XCTest ignore UITargetAppPath when it installs and launches.
plutil -replace "$target.UseUITargetAppProvidedByTests" -bool NO "$plan"
plutil -replace "$target.UITargetAppPath" -string "$app" "$plan"
plutil -replace "$target.UITargetAppBundleIdentifier" -string "$id" "$plan"
plutil -insert "$target.DependentProductPaths" -string "$app" -append "$plan"

# Capture the first stalled accessibility query per test, even if XCTest
# itself can't take a snapshot. Only sample this run's simulator process.
record_stalls() {
    local line pid sampled=0
    while IFS= read -r line; do
        printf '%s\n' "$line"
        if [[ $line == 'Test Case '*started.* ]]; then sampled=0; fi
        if [[ $sampled == 0 && $line == *'(retry 1)'* ]]; then
            sampled=1
            xcrun simctl io "$phone" screenshot "$work/stall-$SECONDS.png" || continue
            pid=$(pgrep -f "/$phone/.*/Day to Day.app/Day to Day" | head -1) || continue
            if sample "$pid" 1 -file "$work/stall-$pid.txt"; then
                awk '/^Call graph:/ {left=43} left > 0 {print; left--}' "$work/stall-$pid.txt"
            fi
        fi
    done
}

result="$work/Acceptance.xcresult"
status=0
xcodebuild test-without-building -xctestrun "$plan" -destination "$destination" \
    -parallel-testing-enabled NO -test-timeouts-enabled YES -default-test-execution-time-allowance 240 \
    -resultBundlePath "$result" 2>&1 | record_stalls || status=$?
if [[ -d "$result" ]]; then
    xcrun xcresulttool export attachments --path "$result" --output-path "$work/attachments"
fi
if (( status )); then
    # XCTest reports only a launch denial if the app exits during bootstrap.
    xcrun simctl launch --stdout="$work/app.out" --stderr="$work/app.err" "$phone" "$id" || echo 'Standalone launch failed'
    xcrun simctl spawn "$phone" log show --last 8m --style compact --predicate \
        '(process == "Day to Day" AND (messageType == error OR messageType == fault OR subsystem == "com.local.daytoday")) OR (eventMessage CONTAINS "com.local.daytoday" AND (process == "storekitd" OR eventMessage CONTAINS[c] "exited" OR eventMessage CONTAINS[c] "termination"))' | tail -65
    for output in "$work/app.out" "$work/app.err"; do
        if [[ -s $output ]]; then head -80 "$output"; fi
    done
    for report in "$HOME/Library/Logs/DiagnosticReports/Day to Day"*.ips; do
        [[ -f $report ]] || continue
        jq 'select(.exception) | {exception, termination, asi, stack: .threads[.faultingThread].frames[:20], lastExceptionBacktrace: .lastExceptionBacktrace[:16]}' "$report"
    done
fi

# Check each saved file independently, outside the staging directory.
data=$(xcrun simctl get_app_container "$phone" "$id" data)
groups="$HOME/Library/Developer/CoreSimulator/Devices/$phone/data/Containers/Shared/AppGroup"
journal=$(find "$groups" "$data/Documents" -type f -name 'day-to-day-*.json' -print -quit)
if [[ -n $journal ]] && jq -e '.days["2026-12-09"].items | any(.text == "牙医" and .time == "15:00" and .reminder) and any(.text == "做完幻灯片" and .done)' "$journal"; then
    echo 'Verified Files JSON export'
else
    echo 'Missing or invalid Files JSON export' >&2
    status=1
fi
poster=$(find "$data/Documents" -name 'day-to-day-sky-*.png' -print -quit)
if [[ -n $poster ]] && size=$(sips -g pixelWidth -g pixelHeight "$poster") &&
    [[ $size == *'pixelWidth: 2100'* && $size == *'pixelHeight: 2800'* ]]; then
    echo 'Verified 2100 × 2800 PNG export'
else
    echo 'Missing or invalid PNG export' >&2
    status=1
fi
exit "$status"
