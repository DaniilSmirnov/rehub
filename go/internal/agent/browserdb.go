// Code generated from @devicefarmer/stf-browser-db. DO NOT EDIT.

package agent

type browserInfo struct{ id, name string }

// Android browsers by package
var browserDB = map[string]browserInfo{
	"com.amazon.cloud9":                 {"amazon-silk", "Silk"},
	"com.android.browser":               {"android-browser", "Browser"},
	"com.asus.browser":                  {"asus-browser", "Browser"},
	"com.baidu.browser.inter":           {"baidu", "Baidu"},
	"com.android.chrome":                {"chrome", "Chrome"},
	"com.chrome.beta":                   {"chrome-beta", "Chrome Beta"},
	"com.chrome.canary":                 {"chrome-canary", "Chrome Canary"},
	"com.chrome.dev":                    {"chrome-dev", "Chrome Dev"},
	"com.explore.web.browser":           {"explore", "Explore"},
	"org.mozilla.firefox":               {"firefox", "Firefox"},
	"org.mozilla.firefox_beta":          {"firefox-beta", "Firefox Beta"},
	"com.fujitsu.mobile_phone.fbrowser": {"fujitsu-fbrowser", "Simplified Browser"},
	"com.google.android.browser":        {"google-android-browser", "Browser"},
	"com.htc.sense.browser":             {"htc-sense-browser", "Browser"},
	"com.lenovo.browser":                {"lenovo-browser", "Browser"},
	"com.mx.browser":                    {"maxthon", "Maxthon"},
	"jp.netstar.familysmile":            {"netstar-familysmile", "Family Smile"},
	"com.tencent.ibibo.mtt":             {"one", "ONE"},
	"com.opera.browser":                 {"opera", "Opera"},
	"com.opera.browser.beta":            {"opera-beta", "Opera Beta"},
	"com.opera.mini.android":            {"opera-mini", "Opera Mini"},
	"com.opera.mini.native":             {"opera-mini-native", "Opera Mini"},
	"com.baidu.searchbox_oppo":          {"oppo-baidu-searchbox", "Baidu"},
	"com.cloudmosa.puffinFree":          {"puffin-free", "Puffin Web Browser Free"},
	"com.sec.webbrowserminiapp":         {"samsung-popupbrowser", "Popup Browser"},
	"com.sec.android.app.sbrowser":      {"samsung-sbrowser", "Browser"},
	"jp.softbank.mb.parentalcontrols":   {"softbank-parentalcontrols", "Parental Controls"},
	"com.UCMobile.intl":                 {"uc", "UC"},
	"com.uc.browser.en":                 {"uc-mini", "UC Browser Mini"},
	"jp.co.yahoo.android.ybrowser":      {"yahoo-ybrowser", "Yahoo! Browser"},
	"jp.co.yahoo.android.yjtop":         {"yahoo-yjtop", "Yahoo! JAPAN"},
}
