//go:build darwin && cgo

package desktopshell

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework AppKit -framework CoreGraphics
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#include <libproc.h>
#include <stdint.h>
#include <unistd.h>

static uint64_t ownProcessIdentity(int pid) {
	struct proc_bsdinfo info;
	if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info) ||
	    info.pbi_uid != getuid()) {
		return 0;
	}
	return (uint64_t)info.pbi_start_tvsec * 1000000 + (uint64_t)info.pbi_start_tvusec;
}

static int ordinaryWindowState(int pid) {
	CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionAll | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
	if (!windows) return 0;
	int result = 1;
	for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
		CFDictionaryRef w = CFArrayGetValueAtIndex(windows, i);
		CFNumberRef owner = CFDictionaryGetValue(w, kCGWindowOwnerPID);
		CFNumberRef layer = CFDictionaryGetValue(w, kCGWindowLayer);
		int ownerPID = 0, windowLayer = -1;
		if (owner && layer &&
		    CFNumberGetValue(owner, kCFNumberIntType, &ownerPID) && ownerPID == pid &&
		    CFNumberGetValue(layer, kCFNumberIntType, &windowLayer) && windowLayer == 0) {
			result = 2;
			break;
		}
	}
	CFRelease(windows);
	return result;
}

static int activateOwnedProcess(int pid, uint64_t identity) {
	@autoreleasepool {
		if (!identity || ownProcessIdentity(pid) != identity) return 0;
		NSRunningApplication *application = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
		if (!application || application.terminated) return 0;
		if (application.hidden) [application unhide];
		return [application activateWithOptions:NSApplicationActivateAllWindows] ? 1 : 0;
	}
}
*/
import "C"

func processIdentity(pid int) uint64    { return uint64(C.ownProcessIdentity(C.int(pid))) }
func processWindow(pid int) windowState { return windowState(C.ordinaryWindowState(C.int(pid))) }
func activateProcess(pid int, identity uint64) bool {
	return C.activateOwnedProcess(C.int(pid), C.uint64_t(identity)) != 0
}
