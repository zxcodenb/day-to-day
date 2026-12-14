#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

# The test runner launches the actual MyGo build, including the embedded widget.
app='build/mobile/ios-simulator/Day to Day.app'
id=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
mkdir -p build/ios-test
work=$(mktemp -d "$PWD/build/ios-test/run.XXXXXXXX")
sdk=$(xcrun --sdk iphonesimulator --show-sdk-version)
phone=$(xcrun simctl create DayToDayTests com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro "com.apple.CoreSimulator.SimRuntime.iOS-${sdk//./-}")
trap 'xcrun simctl delete "$phone"' EXIT
xcrun simctl bootstatus "$phone" -b
xcrun simctl install "$phone" "$app"

result="$work/Acceptance.xcresult"
status=0
xcodebuild -project ios/DayToDayWidgets.xcodeproj -scheme DayToDayUITests \
    -destination "platform=iOS Simulator,id=$phone" -parallel-testing-enabled NO \
    -resultBundlePath "$result" -derivedDataPath "$work/DerivedData" test || status=$?
if [[ -d "$result" ]]; then
    xcrun xcresulttool export attachments --path "$result" --output-path "$work/attachments"
fi
if (( status )); then
    # XCTest reports only a launch denial if the app exits during bootstrap.
    xcrun simctl launch --stdout="$work/app.out" --stderr="$work/app.err" "$phone" "$id" || echo 'Standalone launch failed'
    xcrun simctl spawn "$phone" log show --last 8m --style compact --predicate \
        '(process == "Day to Day" AND (messageType == error OR messageType == fault OR subsystem == "com.local.daytoday")) OR (eventMessage CONTAINS "com.local.daytoday" AND (eventMessage CONTAINS[c] "exited" OR eventMessage CONTAINS[c] "termination"))' | tail -65
    for output in "$work/app.out" "$work/app.err"; do
        if [[ -s $output ]]; then head -80 "$output"; fi
    done
    for report in "$HOME/Library/Logs/DiagnosticReports/Day to Day"*.ips; do
        [[ -f $report ]] || continue
        jq 'select(.exception) | {exception, termination, asi, stack: .threads[.faultingThread].frames[:20], lastExceptionBacktrace: .lastExceptionBacktrace[:16]}' "$report"
    done
    exit "$status"
fi

# Do not accept a success toast unless the copy made it out of the staging directory.
data=$(xcrun simctl get_app_container "$phone" "$id" data)
groups="$HOME/Library/Developer/CoreSimulator/Devices/$phone/data/Containers/Shared/AppGroup"
journal=$(find "$groups" "$data/Documents" -type f -name 'day-to-day-*.json' -print -quit)
jq -e '.days["2026-12-09"].items | any(.text == "牙医" and .time == "15:00" and .reminder) and any(.text == "做完幻灯片" and .done)' "$journal"
poster=$(find "$data/Documents" -name 'day-to-day-sky-*.png' -print -quit)
size=$(sips -g pixelWidth -g pixelHeight "$poster")
[[ $size == *'pixelWidth: 2100'* && $size == *'pixelHeight: 2800'* ]]
echo "Verified Files JSON and 2100 × 2800 PNG exports"
