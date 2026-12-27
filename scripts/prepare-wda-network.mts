import {readFileSync, writeFileSync} from 'node:fs'

// WDA's HTTP server respects USE_IP, but before WDA 17 its MJPEG listener
// bound all interfaces. Make sure MJPEG follows the same setting before Xcode
// builds the runner. An unset USE_IP preserves the ordinary device's binding.
const wdaLib = new URL('../node_modules/appium-webdriveragent/WebDriverAgentLib/', import.meta.url)
const webServer = readFileSync(new URL('Routing/FBWebServer.m', wdaLib), 'utf8')
const upstreamBinding = 'self.screenshotsBroadcaster.interface = FBConfiguration.sharedInstance.bindingIPAddress;'

if (!webServer.includes(upstreamBinding)) {
    // Older WDA: patch FBTCPSocket to accept only on the binding interface.
    const path = new URL('Routing/FBTCPSocket.m', wdaLib)
    const source = readFileSync(path, 'utf8')
    const oldCall = '[self.listeningSocket acceptOnPort:self.port error:error]'
    const newCall = '[self.listeningSocket acceptOnInterface:FBConfiguration.bindingIPAddress port:self.port error:error]'

    if (!source.includes(newCall)) {
        if (!source.includes(oldCall) || !source.includes('#import "FBTCPSocket.h"')) {
            throw new Error('WDA MJPEG implementation changed; review loopback binding before building silent iOS workers')
        }

        writeFileSync(
            path,
            source
                .replace('#import "FBTCPSocket.h"', '#import "FBTCPSocket.h"\n#import "FBConfiguration.h"')
                .replace(oldCall, newCall)
        )
    }
}
