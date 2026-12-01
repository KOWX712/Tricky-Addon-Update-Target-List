###########################################
## This file is NOT a part of Tricky Store
###########################################

MODPATH="/data/adb/modules/.TA_utl"
ORG_PATH="$PATH"
TMP_DIR="$MODPATH/common/tmp"
APK_PATH="$TMP_DIR/base.apk"
WX_CACHE="$MODPATH/wx_cache"
WX_CLS='[A-Za-z0-9._]+/(com\.dergoogler\.mmrl\.wx)?\.ui\.webui\.activity\.(Existing|New)ProcessWebUIActivity'
REPO="KOWX712/KsuWebUIStandalone"

MOD_ID="TA_utl"
TS_ID="tricky_store"
OMK_ID="oh_my_keymint"
TEES_ID="teesim"

if [ -d "/data/adb/modules/$TS_ID" ] && [ ! -e "/data/adb/modules/$TS_ID/remove" ]; then
    ID=$TS_ID
elif [ -d "/data/adb/modules/$OMK_ID" ] && [ ! -e "/data/adb/modules/$OMK_ID/remove" ]; then
    ID=$OMK_ID
elif [ -d "/data/adb/modules/$TEES_ID" ] && [ ! -e "/data/adb/modules/$TEES_ID/remove" ]; then
    ID=$MOD_ID
else
    echo "! Tricky Store not found"
    exit 1
fi

installed() {
    pm path "$1" >/dev/null 2>&1
}

launch() {
    echo "- Launching WebUI in $2..."
    out=$(am start -n "$1" \
        -e id "$ID" \
        -e MOD_ID "$ID" \
        -e MODULE_ID "$ID" \
        -e moduleId "$ID" \
        -e name "${3:-$ID}" 2>&1)
    echo "$out"
    case "$out" in
        *Error*|*Exception*) return 1 ;;
    esac
    return 0
}

find_wx() {
    wx=$(cat "$WX_CACHE" 2>/dev/null)
    [ -n "$wx" ] && installed "${wx%%/*}" && return
    wx=$(dumpsys package r activity 2>/dev/null | grep -oEm1 "$WX_CLS")
    [ -n "$wx" ] || return 1
    echo "$wx" > "$WX_CACHE" 2>/dev/null
}

manual_download() {
    echo "$1"
    sleep 3
    am start -a android.intent.action.VIEW -d "https://github.com/$REPO/releases"
    exit 1
}

download() {
    PATH=/data/adb/magisk:/data/data/com.termux/files/usr/bin:$PATH
    if curl --version >/dev/null 2>&1; then
        curl --connect-timeout 10 -Ls "$1"
    else
        busybox wget -T 10 --no-check-certificate -qO- "$1"
    fi
    PATH="$ORG_PATH"
}

get_webui() {
    echo "- Downloading KSU WebUI Standalone..."
    API="https://api.github.com/repos/$REPO/releases/latest"
    ping -c 1 -w 5 raw.githubusercontent.com &>/dev/null || manual_download "! Error: Unable to connect to raw.githubusercontent.com, please download manually."
    URL=$(download "$API" | grep -o '"browser_download_url": "[^"]*"' | cut -d '"' -f 4) || manual_download "! Error: Unable to get latest version, please download manually."
    download "$URL" > "$APK_PATH" || manual_download "! Error: APK download failed, please download manually."

    echo "- Installing..."
    pm install -r "$APK_PATH" || {
        rm -f "$APK_PATH"
        manual_download "! Error: APK installation failed, please download manually.."
    }

    echo "- Done."
    rm -f "$APK_PATH"

    launch io.github.a13e300.ksuwebui/.WebUIActivity "KSUWebUIStandalone" || exit 1
}

if [ -n "$STINGERLAB" ] && [ -n "$STINGERLAB_WEBUI" ]; then
    launch "$STINGERLAB_WEBUI" "STingerLab-SN" "$ID" || exit 1
elif installed scorpion.stingerlab.sn; then
    launch scorpion.stingerlab.sn/scorpion.stingerlab.sn.WebUIActivity "STingerLab-SN" "$ID" || exit 1
elif installed scorpion.ksuwebui.sn; then
    launch scorpion.ksuwebui.sn/.WebUIActivity "KsuWebUI-SN" || exit 1
elif installed io.github.a13e300.ksuwebui; then
    launch io.github.a13e300.ksuwebui/.WebUIActivity "KSUWebUIStandalone" || exit 1
elif find_wx; then
    launch "$wx" "WebUI X" || exit 1
elif installed com.dergoogler.mmrl.wx; then
    launch com.dergoogler.mmrl.wx/.ui.webui.activity.ExistingProcessWebUIActivity "WebUI X" || exit 1
else
    echo "! No WebUI app found"
    get_webui
fi

echo "- WebUI launched successfully."
