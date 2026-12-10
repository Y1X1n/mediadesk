package collectors

import "regexp"

var channelHistoryRe = regexp.MustCompile(`(\d{4})\/(\d{1,2})\/(\d{1,2}) \| (-?[\d,]+) \| ([\d,]+) \| ([\d,]+) \| ([\d,]+)`)

func mustRegexp(pattern string) *regexp.Regexp {
	return regexp.MustCompile(pattern)
}
